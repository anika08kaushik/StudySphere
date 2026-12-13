import express from "express";
import {
  uploadFile,
  getGroupFiles,
  getFileById,
  getCollaborativeDocument,
  updateCollaborativeDocument,
  deleteFile,
  createFolder,
  getGroupFolders,
  deleteFolder,
  shareFile,
  updatePermissions,
  updateFileVersion,
  summarizeFile,
  getSummarizeProgress,
  getSummaryStatus,
} from "../controllers/fileController.js";
import searchService from "../services/searchService.js";
import upload from "../middleware/uploadMiddleware.js";
import authenticate from "../middleware/authMiddleware.js";
import authorizeGroup from "../middleware/authzMiddleware.js";
import {
  uploadRateLimiter,
  summarizeRateLimiter,
} from "../middleware/rateLimitMiddleware.js";

const router = express.Router();

// Files
router.post(
  "/upload",
  authenticate,
  authorizeGroup,
  uploadRateLimiter,
  upload.single("file"),
  uploadFile
);

router.get(
  "/group/:groupId",
  authenticate,
  authorizeGroup,
  getGroupFiles
);

// Search
router.get(
  '/search',
  authenticate,
  authorizeGroup,
  searchService.searchFiles,
);

router.get(
  '/search/suggestions',
  authenticate,
  authorizeGroup,
  searchService.getSuggestions,
);

// Folders
router.post(
  "/folders",
  authenticate,
  authorizeGroup,
  createFolder
);

router.get(
  "/folders/group/:groupId",
  authenticate,
  authorizeGroup,
  getGroupFolders
);

router.delete(
  "/folders/:id",
  authenticate,
  authorizeGroup,
  deleteFolder
);

// Generic file routes
router.get(
  "/:id/document",
  authenticate,
  authorizeGroup,
  getCollaborativeDocument
);

router.put(
  "/:id/document",
  authenticate,
  authorizeGroup,
  updateCollaborativeDocument
);

router.get(
  "/:id",
  authenticate,
  authorizeGroup,
  getFileById
);

router.delete(
  "/:id",
  authenticate,
  authorizeGroup,
  deleteFile
);

// Sharing and permissions
router.post(
  "/:id/share",
  authenticate,
  authorizeGroup,
  shareFile,
);

router.post(
  "/:id/permissions",
  authenticate,
  authorizeGroup,
  updatePermissions,
);

// File versioning
router.post(
  "/:id/version",
  authenticate,
  authorizeGroup,
  updateFileVersion,
);

// AI summarization
router.get(
  "/:id/summarize/status",
  authenticate,
  authorizeGroup,
  getSummaryStatus,
);

router.get(
  "/:id/summarize/progress",
  authenticate,
  authorizeGroup,
  getSummarizeProgress,
);

router.post(
  "/:id/summarize",
  authenticate,
  authorizeGroup,
  summarizeRateLimiter,
  summarizeFile,
);

export default router;