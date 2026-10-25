import File from "../models/File.js";
import Folder from "../models/Folder.js";
import storageService from "../services/storageService.js";
import validateFile from "../services/fileValidationService.js";
import generateStorageKey from "../services/storageKeyService.js";

// ==================== FILE UPLOAD ====================

export const uploadFile = async (req, res) => {
  try {
    const { groupId, folderId } = req.body || {};

    if (!groupId) {
      return res.status(400).json({
        success: false,
        message: "groupId is required",
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "File is required",
      });
    }

    // Validate file type
    validateFile(req.file);

    // Generate unique S3 storage key
    const storageKey = generateStorageKey(
      groupId,
      req.file.originalname
    );

    // Upload actual file to S3
    await storageService.uploadFile(
      req.file,
      storageKey
    );

    // Save file metadata in MongoDB
    const file = await File.create({
      name: req.file.originalname,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      storageKey,
      groupId,
      folderId: folderId || null,
      uploadedBy: req.user.userId || req.user.id,
    });

    return res.status(201).json({
      success: true,
      message: "File uploaded successfully",
      data: file,
    });
  } catch (error) {
    console.error("Upload file error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to upload file",
    });
  }
};


// ==================== GET GROUP FILES ====================

export const getGroupFiles = async (req, res) => {
  try {
    const { groupId } = req.params;

    if (!groupId) {
      return res.status(400).json({
        success: false,
        message: "groupId is required",
      });
    }

    const files = await File.find({ groupId })
      .populate("uploadedBy", "name email")
      .populate("folderId", "name")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      message: "Files retrieved successfully",
      data: files,
    });
  } catch (error) {
    console.error("Get group files error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve files",
    });
  }
};


// ==================== GET FILE / DOWNLOAD ====================

export const getFileById = async (req, res) => {
  try {
    const { id } = req.params;

    const file = await File.findById(id)
      .populate("uploadedBy", "name email")
      .populate("folderId", "name");

    if (!file) {
      return res.status(404).json({
        success: false,
        message: "File not found",
      });
    }

    if (!file.storageKey) {
      return res.status(404).json({
        success: false,
        message: "File storage location not found",
      });
    }

    // Get actual file from S3
    const s3Object = await storageService.getFile(
      file.storageKey
    );

    if (!s3Object || !s3Object.Body) {
      return res.status(404).json({
        success: false,
        message: "File could not be retrieved from storage",
      });
    }

    // Set response headers
    res.setHeader(
      "Content-Type",
      file.mimeType
    );

    res.setHeader(
      "Content-Length",
      file.size
    );

    res.setHeader(
      "Content-Disposition",
      `inline; filename="${encodeURIComponent(
        file.originalName
      )}"`
    );

    // Stream S3 file to client
    s3Object.Body.pipe(res);
  } catch (error) {
    console.error("Get file error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to retrieve file",
    });
  }
};


// ==================== DELETE FILE ====================

export const deleteFile = async (req, res) => {
  try {
    const { id } = req.params;

    const file = await File.findById(id);

    if (!file) {
      return res.status(404).json({
        success: false,
        message: "File not found",
      });
    }

    // Delete actual file from S3 first
    if (file.storageKey) {
      await storageService.deleteFile(
        file.storageKey
      );
    }

    // Delete metadata from MongoDB
    await File.findByIdAndDelete(id);

    return res.status(200).json({
      success: true,
      message: "File deleted successfully",
    });
  } catch (error) {
    console.error("Delete file error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to delete file",
    });
  }
};


// ==================== CREATE FOLDER ====================

export const createFolder = async (req, res) => {
  try {
    const {
      name,
      groupId,
      parentFolderId,
    } = req.body;

    if (!name || !groupId) {
      return res.status(400).json({
        success: false,
        message: "Folder name and groupId are required",
      });
    }

    const folder = await Folder.create({
      name,
      groupId,
      parentFolderId: parentFolderId || null,
      createdBy: req.user.userId || req.user.id,
    });

    return res.status(201).json({
      success: true,
      message: "Folder created successfully",
      data: folder,
    });
  } catch (error) {
    console.error("Create folder error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to create folder",
    });
  }
};


// ==================== GET GROUP FOLDERS ====================

export const getGroupFolders = async (req, res) => {
  try {
    const { groupId } = req.params;

    if (!groupId) {
      return res.status(400).json({
        success: false,
        message: "groupId is required",
      });
    }

    const folders = await Folder.find({ groupId })
      .populate("createdBy", "name email")
      .sort({ name: 1 });

    return res.status(200).json({
      success: true,
      message: "Folders retrieved successfully",
      data: folders,
    });
  } catch (error) {
    console.error("Get group folders error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve folders",
    });
  }
};


// ==================== DELETE FOLDER ====================

export const deleteFolder = async (req, res) => {
  try {
    const { id } = req.params;

    const folder = await Folder.findById(id);

    if (!folder) {
      return res.status(404).json({
        success: false,
        message: "Folder not found",
      });
    }

    // Delete folder metadata
    await Folder.findByIdAndDelete(id);

    // Optional: detach files from this folder
    await File.updateMany(
      { folderId: id },
      { $set: { folderId: null } }
    );

    return res.status(200).json({
      success: true,
      message: "Folder deleted successfully",
    });
  } catch (error) {
    console.error("Delete folder error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to delete folder",
    });
  }
};
// Update file version
export const updateFileVersion = async (request, response) => {
  try {
    const { fileId } = request.params
    const { comment } = request.body || {}

    const file = await File.findById(fileId)
    if (!file) {
      return response.status(404).json({
        success: false,
        message: "File not found",
      })
    }
    // Validate requestor is in the same group
    const membership = await Membership.findOne({
      userId: request.user.userId,
      groupId: file.groupId,
      status: "active",
    })
    if (!membership) {
      return response.status(403).json({
        success: false,
        message: "User is not a member of the file's group"
      })
    }
    // Create new version
    const newVersion = file.version + 1
    file.versionHistory.push({
      version: newVersion,
      uploadedBy: request.user.userId,
      changeType: "update",
      comment: comment || "File updated",
    })
    file.version = newVersion
    await file.save()
    return response.status(200).json({
      success: true,
      message: "File version updated",
      data: {
        version: newVersion,
        versionHistory: file.versionHistory,
      }
    })
  } catch (error) {
    console.error("Update file version error:", error)
    return response.status(500).json({
      success: false,
      message: error.message || "Failed to update file version"
    })
  }
}
