import File from "../models/file.js";
import Folder from "../models/folder.js";
import Membership from "../models/Membership.js";
import AuditLog from "../models/AuditLog.js";
import storageService from "../services/storageService.js";
import validateFile from "../services/fileValidationService.js";
import generateStorageKey from "../services/storageKeyService.js";
import {
  isEditableTextFile,
  isValidYjsState,
  mergeDocumentState,
  withDocumentLock,
} from "../services/collaborativeDocumentService.js";
import { createNotification } from "../services/notificationService.js";
import {
  DocumentExtractionError,
  extractTextFromStoredFile,
} from "../services/documentExtractionService.js";
import {
  AISummaryError,
  generateAiProseSummary,
} from "../services/aiSummaryService.js";
import {
  buildExtractiveSummary,
  EXTRACTIVE_SCHEMA_VERSION,
  toStudySummary,
} from "../services/extractiveSummaryService.js";
import {
  acquireSummaryJob,
  finishSummaryJob,
  getJobSourceText,
  getSummaryJob,
  setJobSourceText,
  updateSummaryJobProgress,
} from "../services/summaryJobService.js";
import {
  getSummaryProgress,
  setSummaryProgress,
} from "../services/summaryProgressService.js";
import FileChunkSummary from "../models/FileChunkSummary.js";
import { createChunkSummaryCache } from "../services/summaryChunkCacheService.js";

const invalidateCachedSummaries = async (fileId, currentVersion) => {
  try {
    await FileChunkSummary.deleteMany({
      fileId,
      documentVersion: { $lt: currentVersion },
    });
  } catch {
    // Cache cleanup failure must never fail document updates.
  }
};

const getAuthorizedGroupId = (request) => request.authorizedGroupId;
const MAX_EDITABLE_DOCUMENT_SIZE = 1024 * 1024;

const findAuthorizedFile = async (request) => {
  const file = await File.findById(request.params.id);
  return file && String(file.groupId) === getAuthorizedGroupId(request) ? file : null;
};

const canPerformFileAction = (request, file, action) => {
  const userId = request.user.userId || request.user.id;
  const isOwner = String(file.uploadedBy) === String(userId);
  const isGroupLeader = ["leader", "admin"].includes(
    request.authorizedMembership?.role,
  );
  const permissions = file.permissions || ["view", "download"];
  const sharedWith = file.sharedWith || [];
  const isSharedWithRequester = sharedWith.length === 0
    || sharedWith.some((sharedUserId) => String(sharedUserId) === String(userId));
  return isOwner || isGroupLeader || (isSharedWithRequester && permissions.includes(action));
};

const visibilityFilter = (request) => {
  const groupId = getAuthorizedGroupId(request);
  if (["leader", "admin"].includes(request.authorizedMembership?.role)) {
    return { groupId };
  }
  return {
    groupId,
    $and: [
      {
        $or: [
          { permissions: "view" },
          { permissions: { $exists: false } },
          { uploadedBy: request.user.userId || request.user.id },
        ],
      },
      {
        $or: [
          { sharedWith: { $exists: false } },
          { sharedWith: { $size: 0 } },
          { sharedWith: request.user.userId || request.user.id },
          { uploadedBy: request.user.userId || request.user.id },
        ],
      },
    ],
  };
};

const recordAudit = (request, action, targetType, targetId, groupId, details) =>
  AuditLog.create({
    userId: request.user.userId,
    userEmail: request.user.email || "",
    action,
    targetType,
    targetId,
    groupId,
    details,
  });

const notifyGroup = async (
  groupId,
  senderId,
  title,
  message,
  metadata = {},
  type = "general",
) => {
  const memberships = await Membership.find({ groupId, status: "active" })
    .select("userId")
    .lean();

  await Promise.all(
    memberships.map(({ userId }) =>
      createNotification({
        recipient: userId,
        sender: senderId,
        groupId,
        type,
        title,
        message,
        metadata,
      }),
    ),
  );
};

export const uploadFile = async (request, response) => {
  try {
    const groupId = getAuthorizedGroupId(request);
    const { groupId: requestedGroupId, folderId } = request.body || {};

    if (!groupId) {
      return response.status(400).json({ success: false, message: "Authorized group ID is required" });
    }
    if (requestedGroupId && String(requestedGroupId).toLowerCase() !== groupId.toLowerCase()) {
      return response.status(400).json({
        success: false,
        message: "Upload group ID does not match the authorized group",
      });
    }
    if (!request.file) {
      return response.status(400).json({ success: false, message: "File is required" });
    }
    if (folderId && !(await Folder.exists({ _id: folderId, groupId }))) {
      return response.status(400).json({
        success: false,
        message: "Folder does not belong to the authorized group",
      });
    }

    try {
      validateFile(request.file);
    } catch (validationError) {
      return response.status(400).json({
        success: false,
        message: validationError.message || "File type not supported",
      });
    }
    const storageKey = generateStorageKey(groupId, request.file.originalname);
    await storageService.uploadFile(request.file, storageKey);

    let file;
    try {
      file = await File.create({
        name: request.file.originalname,
        originalName: request.file.originalname,
        mimeType: request.file.mimetype,
        size: request.file.size,
        storageKey,
        groupId,
        folderId: folderId || null,
        uploadedBy: request.user.userId || request.user.id,
      });
    } catch (dbError) {
      // The S3 object exists but has no DB record — remove it so storage does
      // not accumulate orphaned uploads.
      try {
        await storageService.deleteFile(storageKey);
      } catch (cleanupError) {
        console.warn(
          `[files] orphaned S3 object after failed upload storageKey=${storageKey}: ${cleanupError.message}`,
        );
      }
      throw dbError;
    }

    await recordAudit(
      request,
      "file_upload",
      "file",
      file._id,
      groupId,
      `File uploaded: ${file.originalName}`,
    );
    await notifyGroup(
      groupId,
      request.user.userId,
      "Resource uploaded",
      `${request.user.name || request.user.email || "A group member"} uploaded ${file.originalName}`,
      { targetType: "file", targetId: String(file._id) },
      "upload",
    );

    return response.status(201).json({
      success: true,
      message: "File uploaded successfully",
      data: file,
    });
  } catch (error) {
    console.error("Upload file error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to upload file",
    });
  }
};

export const getGroupFiles = async (request, response) => {
  try {
    const files = await File.find(visibilityFilter(request))
      .populate("uploadedBy", "name email")
      .populate("folderId", "name")
      .sort({ createdAt: -1 });

    return response.status(200).json({
      success: true,
      message: "Files retrieved successfully",
      data: files,
    });
  } catch (error) {
    console.error("Get group files error:", error);
    return response.status(500).json({ success: false, message: "Failed to retrieve files" });
  }
};

export const getFileById = async (request, response) => {
  try {
    const file = await findAuthorizedFile(request);
    const action = request.query.download === "true" ? "download" : "view";
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, action)) {
      return response.status(403).json({
        success: false,
        message: `You do not have permission to ${action} this resource`,
      });
    }
    if (!file.storageKey) {
      return response.status(404).json({
        success: false,
        message: "File storage location not found",
      });
    }

    const storedFile = await storageService.getFile(file.storageKey);
    if (!storedFile?.Body) {
      return response.status(404).json({
        success: false,
        message: "File could not be retrieved from storage",
      });
    }

    await recordAudit(
      request,
      "file_download",
      "file",
      file._id,
      file.groupId,
      `File downloaded: ${file.originalName}`,
    );
    await notifyGroup(
      file.groupId,
      request.user.userId,
      "Resource downloaded",
      `${request.user.name || request.user.email || "A group member"} downloaded ${file.originalName}`,
      { targetType: "file", targetId: String(file._id) },
    );
    response.setHeader("Content-Type", file.mimeType);
    response.setHeader("Content-Length", file.size);
    response.setHeader(
      "Content-Disposition",
      `${action === "download" ? "attachment" : "inline"}; filename="${encodeURIComponent(file.originalName)}"`,
    );
    return storedFile.Body.pipe(response);
  } catch (error) {
    console.error("Get file error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to retrieve file",
    });
  }
};

const getCollaborativeDocumentOperation = async (request, response) => {
  try {
    const file = await findAuthorizedFile(request);
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, "view")) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to edit this resource",
      });
    }
    if (!isEditableTextFile(file)) {
      return response.status(415).json({
        success: false,
        message: "Only plain-text and Markdown resources can be edited",
      });
    }
    if (file.size > MAX_EDITABLE_DOCUMENT_SIZE) {
      return response.status(413).json({
        success: false,
        message: "This resource is too large to edit in the browser",
      });
    }

    let content
    if (file.editorFormatVersion >= 2) {
      if (!file.storageKey) {
        return response.status(404).json({
          success: false,
          message: "File storage location not found",
        });
      }
      const storedFile = await storageService.getFile(file.storageKey);
      if (!storedFile?.Body) {
        return response.status(404).json({
          success: false,
          message: "File could not be retrieved from storage",
        });
      }
      content = await storedFile.Body.transformToString();
    } else if (file.yjsState?.length) {
      content = mergeDocumentState(file.yjsState).content;
    } else {
      if (!file.storageKey) {
        return response.status(404).json({
          success: false,
          message: "File storage location not found",
        });
      }
      const storedFile = await storageService.getFile(file.storageKey);
      if (!storedFile?.Body) {
        return response.status(404).json({
          success: false,
          message: "File could not be retrieved from storage",
        });
      }
      content = await storedFile.Body.transformToString();
    }

    if (Buffer.byteLength(content, "utf8") > MAX_EDITABLE_DOCUMENT_SIZE) {
      return response.status(413).json({
        success: false,
        message: "This resource is too large to edit in the browser",
      });
    }

    if (!file.yjsState?.length) {
      const initialized = mergeDocumentState(null, null, content);
      file.yjsState = initialized.state;
      await file.save();
    }

    return response.status(200).json({
      success: true,
      data: {
        content,
        yjsState: file.yjsState.toString("base64"),
        editorFormatVersion: file.editorFormatVersion,
      },
    });
  } catch (error) {
    console.error("Get collaborative document error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to retrieve editable document",
    });
  }
};

export const getCollaborativeDocument = (request, response) =>
  withDocumentLock(`file:${request.params.id}`, () =>
    getCollaborativeDocumentOperation(request, response)
  );

const updateCollaborativeDocumentOperation = async (request, response) => {
  try {
    const file = await findAuthorizedFile(request);
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, "update")) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to edit this resource",
      });
    }
    if (!isEditableTextFile(file)) {
      return response.status(415).json({
        success: false,
        message: "Only plain-text and Markdown resources can be edited",
      });
    }

    const {
      content,
      editorFormatVersion,
      migrateEditor = false,
      yjsState,
    } = request.body || {};
    if (
      typeof yjsState !== "string" ||
      yjsState.length > MAX_EDITABLE_DOCUMENT_SIZE * 2 ||
      !isValidYjsState(yjsState)
    ) {
      return response.status(400).json({
        success: false,
        message: "A valid collaborative document state is required",
      });
    }

    if (migrateEditor === true && editorFormatVersion === 2) {
      if (file.editorFormatVersion >= 2) {
        return response.status(200).json({
          success: true,
          data: {
            content: "",
            yjsState: file.yjsState?.toString("base64") || "",
            editorFormatVersion: file.editorFormatVersion,
            version: file.version,
          },
        });
      }
      if (typeof content !== "string") {
        return response.status(400).json({
          success: false,
          message: "Markdown content is required to initialize the rich-text editor",
        });
      }

      const contents = Buffer.from(content, "utf8");
      if (contents.length > MAX_EDITABLE_DOCUMENT_SIZE) {
        return response.status(413).json({
          success: false,
          message: "This resource exceeds the maximum editable size",
        });
      }
      if (!file.storageKey) {
        return response.status(404).json({
          success: false,
          message: "File storage location not found",
        });
      }

      await storageService.uploadFile(
        { buffer: contents, mimetype: file.mimeType, size: contents.length },
        file.storageKey,
      );
      file.size = contents.length;
      file.yjsState = Buffer.from(yjsState, "base64");
      file.editorFormatVersion = 2;
      file.version += 1;
      file.aiSummary = null;
      file.aiSummaryVersion = null;
      file.aiSummaryGeneratedAt = null;
      file.versionHistory.push({
        version: file.version,
        uploadedBy: request.user.userId || request.user.id,
        changeType: "update",
        comment: "Initialized collaborative rich-text editing",
      });
      await file.save();
      await invalidateCachedSummaries(file._id, file.version);

      return response.status(200).json({
        success: true,
        data: {
          content,
          yjsState: file.yjsState.toString("base64"),
          editorFormatVersion: file.editorFormatVersion,
          version: file.version,
        },
      });
    }

    const merged = mergeDocumentState(file.yjsState, yjsState);
    const documentContent = file.editorFormatVersion >= 2
      ? content
      : merged.content;
    if (file.editorFormatVersion >= 2 && typeof documentContent !== "string") {
      return response.status(400).json({
        success: false,
        message: "Markdown content is required to save this rich-text document",
      });
    }
    const contents = Buffer.from(documentContent, "utf8");
    if (contents.length > MAX_EDITABLE_DOCUMENT_SIZE) {
      return response.status(413).json({
        success: false,
        message: "This resource exceeds the maximum editable size",
      });
    }
    if (!file.storageKey) {
      return response.status(404).json({
        success: false,
        message: "File storage location not found",
      });
    }

    let storedContents
    if (file.editorFormatVersion >= 2 || !file.yjsState?.length) {
      const storedFile = await storageService.getFile(file.storageKey)
      if (!storedFile?.Body) {
        return response.status(404).json({
          success: false,
          message: "File could not be retrieved from storage",
        });
      }
      storedContents = await storedFile.Body.transformToString()
    } else {
      storedContents = mergeDocumentState(file.yjsState).content
    }
    const contentChanged = storedContents !== documentContent;

    if (contentChanged) {
      await storageService.uploadFile(
        { buffer: contents, mimetype: file.mimeType, size: contents.length },
        file.storageKey,
      );
      file.size = contents.length;
      file.version += 1;
      file.aiSummary = null;
      file.aiSummaryVersion = null;
      file.aiSummaryGeneratedAt = null;
      file.versionHistory.push({
        version: file.version,
        uploadedBy: request.user.userId || request.user.id,
        changeType: "update",
        comment: "Collaborative document edit",
      });
    }

    file.yjsState = merged.state;
    await file.save();
    if (contentChanged) {
      await invalidateCachedSummaries(file._id, file.version);
      await recordAudit(
        request,
        "file_update",
        "file",
        file._id,
        file.groupId,
        `Collaborative edit saved: ${file.originalName}`,
      );
    }

    return response.status(200).json({
      success: true,
      data: {
        content: documentContent,
        yjsState: merged.state.toString("base64"),
        editorFormatVersion: file.editorFormatVersion,
        version: file.version,
      },
    });
  } catch (error) {
    console.error("Update collaborative document error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to save collaborative document",
    });
  }
};

export const updateCollaborativeDocument = (request, response) =>
  withDocumentLock(`file:${request.params.id}`, () =>
    updateCollaborativeDocumentOperation(request, response)
  );

export const deleteFile = async (request, response) => {
  try {
    const file = await findAuthorizedFile(request);
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, "delete")) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to delete this resource",
      });
    }

    // Delete the DB record first: a failed S3 delete leaves a harmless orphaned
    // object (cleanable via lifecycle rules), while deleting S3 first would
    // leave a DB row pointing at a permanently missing object.
    await File.findByIdAndDelete(file._id);
    if (file.storageKey) {
      try {
        await storageService.deleteFile(file.storageKey);
      } catch (storageError) {
        console.warn(
          `[files] S3 delete failed after DB delete fileId=${file._id} storageKey=${file.storageKey}: ${storageError.message}`,
        );
      }
    }
    await recordAudit(
      request,
      "file_delete",
      "file",
      file._id,
      file.groupId,
      `File deleted: ${file.originalName}`,
    );
    await notifyGroup(
      file.groupId,
      request.user.userId,
      "Resource deleted",
      `${request.user.name || request.user.email || "A group member"} deleted ${file.originalName}`,
      { targetType: "file", targetId: String(file._id) },
    );

    return response.status(200).json({ success: true, message: "File deleted successfully" });
  } catch (error) {
    console.error("Delete file error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to delete file",
    });
  }
};

export const createFolder = async (request, response) => {
  try {
    const { name, parentFolderId } = request.body || {};
    const groupId = getAuthorizedGroupId(request);

    if (!name?.trim()) {
      return response.status(400).json({ success: false, message: "Folder name is required" });
    }
    if (parentFolderId && !(await Folder.exists({ _id: parentFolderId, groupId }))) {
      return response.status(400).json({
        success: false,
        message: "Parent folder does not belong to the authorized group",
      });
    }

    const folder = await Folder.create({
      name: name.trim(),
      groupId,
      parentFolderId: parentFolderId || null,
      createdBy: request.user.userId || request.user.id,
    });
    await recordAudit(
      request,
      "folder_create",
      "folder",
      folder._id,
      groupId,
      `Folder created: ${folder.name}`,
    );
    await notifyGroup(
      groupId,
      request.user.userId,
      "Folder created",
      `${request.user.name || request.user.email || "A group member"} created ${folder.name}`,
      { targetType: "folder", targetId: String(folder._id) },
    );

    return response.status(201).json({
      success: true,
      message: "Folder created successfully",
      data: folder,
    });
  } catch (error) {
    console.error("Create folder error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to create folder",
    });
  }
};

export const getGroupFolders = async (request, response) => {
  try {
    const folders = await Folder.find({ groupId: getAuthorizedGroupId(request) })
      .populate("createdBy", "name email")
      .sort({ name: 1 });

    return response.status(200).json({
      success: true,
      message: "Folders retrieved successfully",
      data: folders,
    });
  } catch (error) {
    console.error("Get group folders error:", error);
    return response.status(500).json({ success: false, message: "Failed to retrieve folders" });
  }
};

export const deleteFolder = async (request, response) => {
  try {
    const folder = await Folder.findOne({
      _id: request.params.id,
      groupId: getAuthorizedGroupId(request),
    });
    if (!folder) {
      return response.status(404).json({
        success: false,
        message: "Folder not found in the authorized group",
      });
    }

    // Same ownership rules as file deletion: creator or group leader/admin.
    const isFolderOwner = String(folder.createdBy) === String(request.user.userId || request.user.id);
    const isGroupLeader = ["leader", "admin"].includes(request.authorizedMembership?.role);
    if (!isFolderOwner && !isGroupLeader) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to delete this folder",
      });
    }

    // Refuse to orphan nested subfolders — the client must delete children first.
    const hasChildFolders = await Folder.exists({
      parentFolderId: folder._id,
      groupId: folder.groupId,
    });
    if (hasChildFolders) {
      return response.status(409).json({
        success: false,
        message: "Folder contains subfolders. Delete them first.",
      });
    }

    await File.updateMany(
      { folderId: folder._id, groupId: folder.groupId },
      { $set: { folderId: null } },
    );
    await Folder.findByIdAndDelete(folder._id);
    await recordAudit(
      request,
      "folder_delete",
      "folder",
      folder._id,
      folder.groupId,
      `Folder deleted: ${folder.name}`,
    );
    await notifyGroup(
      folder.groupId,
      request.user.userId,
      "Folder deleted",
      `${request.user.name || request.user.email || "A group member"} deleted ${folder.name}`,
      { targetType: "folder", targetId: String(folder._id) },
    );

    return response.status(200).json({ success: true, message: "Folder deleted successfully" });
  } catch (error) {
    console.error("Delete folder error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to delete folder",
    });
  }
};

export const shareFile = async (request, response) => {
  try {
    const file = await findAuthorizedFile(request);
    const { userId } = request.body || {};
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, "share")) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to share this resource",
      });
    }
    if (!userId) {
      return response.status(400).json({ success: false, message: "User ID is required" });
    }

    const recipientMembership = await Membership.findOne({
      userId,
      groupId: file.groupId,
      status: "active",
    });
    if (!recipientMembership) {
      return response.status(400).json({
        success: false,
        message: "The selected user is not an active member of this group",
      });
    }

    await File.updateOne({ _id: file._id }, { $addToSet: { sharedWith: userId } });
    await recordAudit(
      request,
      "file_share",
      "file",
      file._id,
      file.groupId,
      `File shared: ${file.originalName} with user ${userId}`,
    );
    await createNotification({
      recipient: userId,
      sender: request.user.userId,
      groupId: file.groupId,
      type: "general",
      title: "Resource shared",
      message: `${request.user.name || request.user.email || "A group member"} shared ${file.originalName}`,
      metadata: { targetType: "file", targetId: String(file._id) },
    });

    return response.status(200).json({ success: true, message: "File shared successfully" });
  } catch (error) {
    console.error("Share file error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to share file",
    });
  }
};

export const updatePermissions = async (request, response) => {
  try {
    const file = await findAuthorizedFile(request);
    const { allowedActions } = request.body || {};
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, "update")) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to update this resource",
      });
    }
    if (!Array.isArray(allowedActions)) {
      return response.status(400).json({
        success: false,
        message: "allowedActions array is required",
      });
    }
    const validActions = new Set(["view", "download", "delete", "share", "update"]);
    if (allowedActions.some((action) => !validActions.has(action))) {
      return response.status(400).json({ success: false, message: "Invalid permission action" });
    }

    const membership = await Membership.findOne({
      userId: request.user.userId,
      groupId: file.groupId,
      status: "active",
    });
    if (!membership || !["leader", "admin"].includes(membership.role)) {
      return response.status(403).json({
        success: false,
        message: "Only group leaders and admins can change permissions",
      });
    }

    file.permissions = [...new Set(allowedActions)];
    await file.save();
    await invalidateCachedSummaries(file._id, file.version);
    await recordAudit(
      request,
      "file_permission_update",
      "file",
      file._id,
      file.groupId,
      `Permissions updated for: ${file.originalName}`,
    );
    await notifyGroup(
      file.groupId,
      request.user.userId,
      "Resource permissions updated",
      `${request.user.name || request.user.email || "A group member"} updated permissions for ${file.originalName}`,
      { targetType: "file", targetId: String(file._id) },
    );

    return response.status(200).json({
      success: true,
      message: "Permissions updated successfully",
      data: { permissions: file.permissions },
    });
  } catch (error) {
    console.error("Update permissions error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to update permissions",
    });
  }
};

export const updateFileVersion = async (request, response) => {
  try {
    const file = await findAuthorizedFile(request);
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, "update")) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to update this resource",
      });
    }

    const version = (file.version || 1) + 1;
    file.version = version;
    file.aiSummary = null;
    file.aiSummaryVersion = null;
    file.aiSummaryGeneratedAt = null;
    file.versionHistory.push({
      version,
      uploadedBy: request.user.userId,
      changeType: "update",
      comment: request.body?.comment || "File updated",
    });
    await file.save();
    await invalidateCachedSummaries(file._id, file.version);
    await recordAudit(
      request,
      "file_version_update",
      "file",
      file._id,
      file.groupId,
      `Version ${version} recorded for: ${file.originalName}`,
    );
    await notifyGroup(
      file.groupId,
      request.user.userId,
      "Resource version updated",
      `${request.user.name || request.user.email || "A group member"} updated ${file.originalName} to version ${version}`,
      { targetType: "file", targetId: String(file._id) },
    );

    return response.status(200).json({
      success: true,
      message: "File version updated",
      data: { version, versionHistory: file.versionHistory },
    });
  } catch (error) {
    console.error("Update file version error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to update file version",
    });
  }
};

const getRequestUserId = (request) => request.user.userId || request.user.id;

export const getSummarizeProgress = async (request, response) => {
  try {
    const file = await findAuthorizedFile(request);
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, "view")) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to summarize this resource",
      });
    }

    const progress = getSummaryProgress(getRequestUserId(request), file._id);
    return response.status(200).json({
      success: true,
      data: progress || { stage: "idle" },
    });
  } catch (error) {
    console.error("Get summarize progress error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to retrieve summary progress",
    });
  }
};

export const getSummaryStatus = async (request, response) => {
  try {
    const file = await findAuthorizedFile(request);
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, "view")) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to view this resource",
      });
    }

    const currentVersion = file.version || 1;
    const job = getSummaryJob(file._id, currentVersion);

    if (job?.status === "running") {
      return response.status(200).json({
        success: true,
        data: {
          status: "running",
          progress: job.progress || { stage: "processing-section" },
        },
      });
    }
    if (job?.status === "failed") {
      return response.status(200).json({
        success: true,
        data: {
          status: "failed",
          error: job.error || "Summary generation failed",
          progress: job.progress || null,
        },
      });
    }
    if (
      job?.status === "completed" ||
      (file.aiSummary && file.aiSummaryVersion === currentVersion)
    ) {
      return response.status(200).json({
        success: true,
        data: { status: "completed" },
      });
    }
    return response.status(200).json({
      success: true,
      data: { status: "idle" },
    });
  } catch (error) {
    console.error("Get summary status error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to retrieve summary status",
    });
  }
};

// Stage B runs detached from the HTTP request: the extractive summary has
// already been persisted and returned, so AI-summary failure can never lose
// or block the initial summary. The job lock acquired by summarizeFile stays
// held until this task finishes it.
const runAiSummaryJob = async ({ file, version, extractiveSummary }) => {
  const fileId = file._id;
  try {
    updateSummaryJobProgress(fileId, version, {
      stage: "summarizing",
      message: "Generating AI summary…",
    });

    // Reuse the extracted text cached by the initial request so a retry never
    // repeats extraction; re-extract only as a fallback (e.g. after restart).
    let sourceText = getJobSourceText(fileId, version);
    if (!sourceText) {
      const extracted = await extractTextFromStoredFile(file);
      sourceText = extracted.text;
      setJobSourceText(fileId, version, sourceText);
    }

    const result = await generateAiProseSummary({
      text: sourceText,
      fileName: file.originalName || file.name,
      onProgress: (event) => updateSummaryJobProgress(fileId, version, event),
      cacheScope: { fileId, documentVersion: version },
      chunkCache: createChunkSummaryCache({
        fileId,
        groupId: file.groupId,
        documentVersion: version,
      }),
    });

    const finalSummary = toStudySummary(
      {
        documentOverview: result.prose,
        mainTopics: extractiveSummary?.mainTopics || [],
      },
      {
        stage: "ai-summary",
        provider: result.provider,
        model: result.model,
        format: extractiveSummary?.meta?.format || "txt",
        fileName: file.originalName || file.name,
        characterCount: extractiveSummary?.meta?.characterCount ?? null,
        extractiveSchema: EXTRACTIVE_SCHEMA_VERSION,
        aiSummaryWords: result.wordCount,
        aiSummaryChunks: result.chunksProcessed,
        aiSummaryChunksCached: result.cachedChunks || 0,
        chunksProcessed: result.chunksProcessed,
        chunksCached: result.cachedChunks || 0,
        modelCalls: result.modelCalls,
        wordCount: extractiveSummary?.meta?.wordCount ?? null,
        pageCount: extractiveSummary?.meta?.pageCount ?? null,
        generatedAt: new Date().toISOString(),
        timings: result.timings || [],
      },
    );
    finalSummary.meta.version = version;

    // Only overwrite the summary if this file version is still current; a newer
    // upload or regeneration must not be clobbered by a stale AI summary.
    const fresh = await File.findById(fileId);
    if (
      fresh &&
      (fresh.version || 1) === version &&
      fresh.aiSummaryVersion === version
    ) {
      fresh.aiSummary = finalSummary;
      fresh.aiSummaryGeneratedAt = new Date();
      await fresh.save();
    }

    updateSummaryJobProgress(fileId, version, {
      stage: "done",
      message: "AI summary ready.",
    });
    finishSummaryJob(fileId, version, { status: "completed" });
  } catch (error) {
    console.warn(
      `[ai-summary] AI summary job failed fileId=${fileId} version=${version} code=${error?.code || "unknown"} message=${error?.message}`,
    );
    updateSummaryJobProgress(fileId, version, {
      stage: "error",
      message: error?.message || "AI summary failed",
    });
    finishSummaryJob(fileId, version, {
      status: "failed",
      error: error?.message || "AI summary failed",
    });
  }
};

// Cached extractive summaries get their AI summary (re)started here so a
// retry after a failed or interrupted job never repeats extraction.
const ensureAiEnhancement = (file, version) => {
  const cached = file.aiSummary;
  if (!cached || cached?.meta?.stage !== "extractive") return;
  const { acquired } = acquireSummaryJob(file._id, version);
  if (!acquired) return; // AI summary already running
  runAiSummaryJob({
    file,
    version,
    extractiveSummary: cached,
  }).catch((error) => {
    console.warn("[ai-summary] AI summary job crashed:", error?.message);
  });
};

export const summarizeFile = async (request, response) => {
  const userId = getRequestUserId(request);
  let file = null;
  let summaryJobAcquired = false;
  let jobVersion = null;
  const setProgress = (event) => {
    if (!file) return;
    try {
      setSummaryProgress(userId, file._id, event);
    } catch {
      // Progress reporting must never break summarization.
    }
    try {
      updateSummaryJobProgress(file._id, file.version || 1, event);
    } catch {
      // Job progress reporting must never break summarization.
    }
  };

  try {
    file = await findAuthorizedFile(request);
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found in the authorized group",
      });
    }
    if (!canPerformFileAction(request, file, "view")) {
      return response.status(403).json({
        success: false,
        message: "You do not have permission to summarize this resource",
      });
    }

    const currentVersion = file.version || 1;
    const forceRegenerate = Boolean(request.body?.forceRegenerate);
    console.info(
      `[ai-summary] endpoint=POST /api/files/:id/summarize fileId=${file._id} version=${currentVersion} forceRegenerate=${forceRegenerate}`,
    );
    // Only reuse a cached summary built by the current extractive pipeline;
    // older cached summaries (pre-two-stage or older schema) are rebuilt —
    // extraction + extractive analysis is fast and needs no AI call.
    const cachedSummaryUsable =
      file.aiSummary &&
      file.aiSummaryVersion === currentVersion &&
      file.aiSummary?.meta?.extractiveSchema === EXTRACTIVE_SCHEMA_VERSION;
    if (!forceRegenerate && cachedSummaryUsable) {
      ensureAiEnhancement(file, currentVersion);
      setProgress({ stage: "done", message: "Summary ready.", cached: true });
      return response.status(200).json({
        success: true,
        message: "Summary retrieved from cache",
        data: {
          ...file.aiSummary,
          cached: true,
          version: currentVersion,
        },
      });
    }

    const { acquired, job: activeJob } = acquireSummaryJob(
      file._id,
      currentVersion,
    );
    if (!acquired) {
      console.info(
        `[ai-summary] duplicate request suppressed fileId=${file._id} version=${currentVersion}`,
      );
      return response.status(202).json({
        success: true,
        code: "SUMMARY_IN_PROGRESS",
        message:
          "A summary is already being generated for this file version.",
        data: {
          status: "running",
          progress: activeJob?.progress || { stage: "processing-section" },
        },
      });
    }
    summaryJobAcquired = true;
    jobVersion = currentVersion;

    setProgress({ stage: "extracting", message: "Extracting document text…" });
    const extractionStartedAt = Date.now();
    const extracted = await extractTextFromStoredFile(file);
    const extractionMs = Date.now() - extractionStartedAt;
    // Keep the extracted text so the background AI job (and any retry) never
    // has to extract again for this file version.
    setJobSourceText(file._id, currentVersion, extracted.text);

    setProgress({ stage: "analyzing", message: "Building fast extractive summary…" });
    const extractiveStartedAt = Date.now();
    const summaryData = buildExtractiveSummary({
      text: extracted.text,
      fileName: file.originalName || file.name,
      format: extracted.format,
      pageCount: extracted.pageCount,
    });
    const extractiveMs = Date.now() - extractiveStartedAt;
    summaryData.meta = {
      ...summaryData.meta,
      wordCount: extracted.wordCount,
      pageCount: extracted.pageCount,
      version: currentVersion,
      timings: {
        ...(summaryData.meta?.timings || {}),
        extractionMs,
        extractiveMs,
        totalInitialMs: extractionMs + extractiveMs,
      },
    };

    file.aiSummary = summaryData;
    file.aiSummaryVersion = currentVersion;
    file.aiSummaryGeneratedAt = new Date();
    if (typeof file.save === "function") {
      await file.save();
    }

    setProgress({ stage: "done", message: "Summary ready." });
    // The job intentionally stays "running": the background enhancement task
    // owns the lock until it calls finishSummaryJob.

    await recordAudit(
      request,
      "file_summarize",
      "file",
      file._id,
      file.groupId,
      `AI summary generated for: ${file.originalName}`,
    ).catch((auditError) => {
      console.warn("Audit log skipped for summarizeFile:", auditError.message);
    });

    response.status(200).json({
      success: true,
      message: "Summary generated successfully",
      data: {
        ...summaryData,
        cached: false,
        version: currentVersion,
      },
    });

    runAiSummaryJob({
      file,
      version: currentVersion,
      extractiveSummary: summaryData,
    }).catch((enhancementError) => {
      console.warn(
        "[ai-summary] AI summary job crashed:",
        enhancementError?.message,
      );
    });
    return response;
  } catch (error) {
    setProgress({
      stage: "error",
      message: error?.message || "Failed to generate document summary",
    });
    if (summaryJobAcquired && file && jobVersion) {
      finishSummaryJob(file._id, jobVersion, {
        status: "failed",
        error: error?.message || "Failed to generate document summary",
      });
    }
    if (error instanceof DocumentExtractionError || error instanceof AISummaryError) {
      console.warn(
        `[ai-summary] request failed code=${error.code} status=${error.statusCode} message=${error.message}`,
      );
      return response.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      });
    }
    console.error("Summarize file error:", error);
    return response.status(500).json({
      success: false,
      message: "Failed to generate document summary",
    });
  }
};
