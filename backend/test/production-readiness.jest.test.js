import { afterEach, describe, expect, it, jest } from '@jest/globals'
import mongoose from 'mongoose'
import AuditLog from '../src/models/AuditLog.js'
import File from '../src/models/file.js'
import Folder from '../src/models/folder.js'
import Membership from '../src/models/Membership.js'
import storageService from '../src/services/storageService.js'
import {
  createRateLimiter,
  resetRateLimitsForTests,
} from '../src/middleware/rateLimitMiddleware.js'
import authRoutes from '../src/routes/authRoutes.js'
import fileRoutes from '../src/routes/fileRoutes.js'
import {
  deleteFile,
  deleteFolder,
  uploadFile,
} from '../src/controllers/fileController.js'
import {
  getJobSourceText,
  resetSummaryJobsForTests,
  setJobSourceText,
} from '../src/services/summaryJobService.js'

const createMockResponse = () => ({
  statusCode: 200,
  body: null,
  headers: {},
  status(code) {
    this.statusCode = code
    return this
  },
  json(payload) {
    this.body = payload
    return this
  },
  set(name, value) {
    this.headers[name] = value
    return this
  },
})

const emptyMembershipFind = () =>
  jest.spyOn(Membership, 'find').mockReturnValue({
    select: () => ({ lean: async () => [] }),
  })

afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
  resetRateLimitsForTests()
  resetSummaryJobsForTests()
})

describe('rate limiting', () => {
  it('returns 429 with Retry-After once the window limit is exceeded', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2, keyFn: () => 'k' })
    const res = createMockResponse()
    const req = {}

    limiter(req, res, jest.fn())
    limiter(req, res, jest.fn())
    const next = jest.fn()
    limiter(req, res, next)

    expect(next).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(429)
    expect(res.body.success).toBe(false)
    expect(res.body.code).toBe('RATE_LIMITED')
    expect(res.headers['Retry-After']).toBeTruthy()
  })

  it('tracks keys independently and resets per key function', () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      max: 1,
      keyFn: (req) => req.key,
    })
    const resA = createMockResponse()
    const resB = createMockResponse()
    const nextA = jest.fn()
    const nextB = jest.fn()

    limiter({ key: 'a' }, resA, nextA)
    limiter({ key: 'b' }, resB, nextB)
    limiter({ key: 'a' }, createMockResponse(), jest.fn())

    expect(nextA).toHaveBeenCalledTimes(1)
    expect(nextB).toHaveBeenCalledTimes(1)
  })

  it('is wired into auth, upload, and summarize routes', () => {
    const hasLimiter = (router, method, pathFragment) => {
      const route = router.stack.find(
        (layer) => layer.route?.path === pathFragment && layer.route.methods?.[method],
      )
      return route ? route.route.stack.length : 0
    }

    // auth routes: limiter + controller = 2 handlers
    expect(hasLimiter(authRoutes, 'post', '/register')).toBe(2)
    expect(hasLimiter(authRoutes, 'post', '/login')).toBe(2)
    expect(hasLimiter(authRoutes, 'post', '/verify-otp')).toBe(2)

    // upload: authenticate + authorizeGroup + limiter + multer + controller = 5
    expect(hasLimiter(fileRoutes, 'post', '/upload')).toBe(5)
    // summarize POST: authenticate + authorizeGroup + limiter + controller = 4
    expect(hasLimiter(fileRoutes, 'post', '/:id/summarize')).toBe(4)
    // GET status polling is NOT rate limited (would break the UI poller)
    expect(hasLimiter(fileRoutes, 'get', '/:id/summarize/status')).toBe(3)
  })
})

describe('uploadFile reliability', () => {
  const baseRequest = (overrides = {}) => ({
    authorizedGroupId: new mongoose.Types.ObjectId().toString(),
    user: { userId: new mongoose.Types.ObjectId().toString(), email: 'u@test.edu', name: 'User' },
    body: {},
    params: {},
    file: {
      originalname: 'notes.txt',
      mimetype: 'text/plain',
      size: 100,
      buffer: Buffer.from('hello'),
    },
    ...overrides,
  })

  it('returns 400 (not 500) for unsupported file types and never touches storage', async () => {
    const uploadSpy = jest.spyOn(storageService, 'uploadFile')
    const req = baseRequest({
      file: { originalname: 'evil.exe', mimetype: 'application/x-msdownload', size: 10, buffer: Buffer.alloc(10) },
    })
    const res = createMockResponse()

    await uploadFile(req, res)

    expect(res.statusCode).toBe(400)
    expect(res.body.success).toBe(false)
    expect(uploadSpy).not.toHaveBeenCalled()
  })

  it('removes the S3 object when database record creation fails', async () => {
    const groupId = new mongoose.Types.ObjectId().toString()
    const req = baseRequest({ authorizedGroupId: groupId })
    const res = createMockResponse()

    const uploadSpy = jest.spyOn(storageService, 'uploadFile').mockResolvedValue({})
    const deleteSpy = jest.spyOn(storageService, 'deleteFile').mockResolvedValue({})
    jest.spyOn(File, 'create').mockRejectedValue(new Error('mongo write failed'))

    await uploadFile(req, res)

    expect(res.statusCode).toBe(500)
    expect(res.body.message).not.toContain('mongo write failed')
    expect(uploadSpy).toHaveBeenCalledTimes(1)
    const storageKey = uploadSpy.mock.calls[0][1]
    expect(deleteSpy).toHaveBeenCalledTimes(1)
    expect(deleteSpy).toHaveBeenCalledWith(storageKey)
  })
})

describe('deleteFile ordering', () => {
  const buildFile = (overrides = {}) => ({
    _id: new mongoose.Types.ObjectId(),
    name: 'doc.txt',
    originalName: 'doc.txt',
    mimeType: 'text/plain',
    storageKey: 'groups/g/files/doc.txt',
    groupId: new mongoose.Types.ObjectId().toString(),
    uploadedBy: new mongoose.Types.ObjectId().toString(),
    sharedWith: [],
    permissions: ['view', 'download', 'delete'],
    ...overrides,
  })

  const buildRequest = (file) => ({
    params: { id: String(file._id) },
    authorizedGroupId: String(file.groupId),
    user: { userId: String(file.uploadedBy), email: 'owner@test.edu' },
    authorizedMembership: { role: 'student' },
  })

  it('deletes the DB record before the S3 object', async () => {
    const file = buildFile()
    const req = buildRequest(file)
    const res = createMockResponse()

    jest.spyOn(File, 'findById').mockResolvedValue(file)
    const dbDeleteSpy = jest.spyOn(File, 'findByIdAndDelete').mockResolvedValue(file)
    const s3DeleteSpy = jest.spyOn(storageService, 'deleteFile').mockResolvedValue({})
    jest.spyOn(AuditLog, 'create').mockResolvedValue({})
    emptyMembershipFind()

    await deleteFile(req, res)

    expect(res.statusCode).toBe(200)
    expect(dbDeleteSpy).toHaveBeenCalledWith(file._id)
    expect(s3DeleteSpy).toHaveBeenCalledWith(file.storageKey)
    expect(dbDeleteSpy.mock.invocationCallOrder[0])
      .toBeLessThan(s3DeleteSpy.mock.invocationCallOrder[0])
  })

  it('still succeeds when the S3 delete fails (orphaned object is recoverable)', async () => {
    const file = buildFile()
    const req = buildRequest(file)
    const res = createMockResponse()

    jest.spyOn(File, 'findById').mockResolvedValue(file)
    jest.spyOn(File, 'findByIdAndDelete').mockResolvedValue(file)
    jest.spyOn(storageService, 'deleteFile').mockRejectedValue(new Error('S3 unavailable'))
    jest.spyOn(AuditLog, 'create').mockResolvedValue({})
    emptyMembershipFind()

    await deleteFile(req, res)

    expect(res.statusCode).toBe(200)
    expect(res.body.success).toBe(true)
  })
})

describe('deleteFolder security', () => {
  const groupId = new mongoose.Types.ObjectId().toString()
  const ownerId = new mongoose.Types.ObjectId().toString()
  const memberId = new mongoose.Types.ObjectId().toString()

  const buildFolder = (overrides = {}) => ({
    _id: new mongoose.Types.ObjectId(),
    name: 'Week 1',
    groupId,
    createdBy: ownerId,
    parentFolderId: null,
    ...overrides,
  })

  const buildRequest = ({ userId, role = 'student' }) => ({
    params: { id: String(buildFolderId) },
    authorizedGroupId: groupId,
    user: { userId, email: 'u@test.edu' },
    authorizedMembership: { role },
  })

  let buildFolderId

  const setupFolder = (folder, { childFolders = false } = {}) => {
    jest.spyOn(Folder, 'findOne').mockResolvedValue(folder)
    jest.spyOn(Folder, 'exists').mockResolvedValue(childFolders ? { _id: folder._id } : null)
    jest.spyOn(File, 'updateMany').mockResolvedValue({ modifiedCount: 0 })
    jest.spyOn(Folder, 'findByIdAndDelete').mockResolvedValue(folder)
    jest.spyOn(AuditLog, 'create').mockResolvedValue({})
    emptyMembershipFind()
    return folder
  }

  it('rejects a regular member who did not create the folder', async () => {
    const folder = buildFolder()
    buildFolderId = folder._id
    setupFolder(folder)
    const res = createMockResponse()

    await deleteFolder(buildRequest({ userId: memberId }), res)

    expect(res.statusCode).toBe(403)
  })

  it('returns 409 when the folder has child folders', async () => {
    const folder = buildFolder()
    buildFolderId = folder._id
    setupFolder(folder, { childFolders: true })
    const res = createMockResponse()

    await deleteFolder(buildRequest({ userId: ownerId }), res)

    expect(res.statusCode).toBe(409)
    expect(Folder.findByIdAndDelete).not.toHaveBeenCalled()
  })

  it('allows the folder creator to delete an empty-of-subfolders folder', async () => {
    const folder = buildFolder()
    buildFolderId = folder._id
    setupFolder(folder)
    const res = createMockResponse()

    await deleteFolder(buildRequest({ userId: ownerId }), res)

    expect(res.statusCode).toBe(200)
    expect(File.updateMany).toHaveBeenCalled()
    expect(Folder.findByIdAndDelete).toHaveBeenCalledWith(folder._id)
  })

  it('allows a group leader to delete a folder they did not create', async () => {
    const folder = buildFolder()
    buildFolderId = folder._id
    setupFolder(folder)
    const res = createMockResponse()

    await deleteFolder(buildRequest({ userId: memberId, role: 'leader' }), res)

    expect(res.statusCode).toBe(200)
  })
})

describe('AI source-text cache TTL', () => {
  it('evicts expired source text when new entries are inserted', () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const fileId = new mongoose.Types.ObjectId().toString()
    setJobSourceText(fileId, 1, 'large document text')
    expect(getJobSourceText(fileId, 1)).toBe('large document text')

    // Advance beyond the 2h TTL, then insert another entry to trigger the sweep.
    jest.setSystemTime(new Date('2026-01-01T03:00:00Z'))
    setJobSourceText(new mongoose.Types.ObjectId().toString(), 1, 'fresh text')

    expect(getJobSourceText(fileId, 1)).toBeNull()
  })

  it('keeps fresh entries and returns null for missing keys', () => {
    const fileId = new mongoose.Types.ObjectId().toString()
    setJobSourceText(fileId, 2, 'cached')
    expect(getJobSourceText(fileId, 2)).toBe('cached')
    expect(getJobSourceText(fileId, 3)).toBeNull()
    expect(getJobSourceText(null, 1)).toBeNull()
  })
})
