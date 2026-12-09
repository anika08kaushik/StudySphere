import { afterEach, describe, expect, it, jest } from '@jest/globals'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import User from '../src/models/User.js'
import authenticate from '../src/middleware/authMiddleware.js'
import requireAdmin from '../src/middleware/adminMiddleware.js'
import {
  createUser,
  deleteUser,
  getAllUsers,
  getUserById,
  updateUser,
} from '../src/controllers/adminController.js'
import { registerUser } from '../src/controllers/authController.js'
import { resetEmailTransporter, setEmailTransporter } from '../src/services/emailService.js'

const createMockResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code
    return this
  },
  json(payload) {
    this.body = payload
    return this
  },
})

const createQuery = (value) => ({
  select() {
    return this
  },
  sort() {
    return this
  },
  skip() {
    return this
  },
  limit() {
    return this
  },
  lean() {
    return Promise.resolve(value)
  },
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject)
  },
})

describe('Admin authentication, authorization, and user management', () => {
  afterEach(() => {
    jest.restoreAllMocks()
    resetEmailTransporter()
  })

  it('rejects unauthenticated requests to admin endpoints with 401', async () => {
    const req = { headers: {} }
    const res = createMockResponse()
    const next = jest.fn()

    await authenticate(req, res, next)

    expect(next).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(401)
    expect(res.body.success).toBe(false)
  })

  it('rejects student accounts in requireAdmin with 403', async () => {
    const studentId = new mongoose.Types.ObjectId().toString()
    jest.spyOn(User, 'findById').mockReturnValue(createQuery({ _id: studentId, role: 'student' }))

    const req = { user: { userId: studentId } }
    const res = createMockResponse()
    const next = jest.fn()

    await requireAdmin(req, res, next)

    expect(next).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(403)
    expect(res.body.message).toBe('Admin access required')
  })

  it('allows an admin to retrieve the user list with pagination', async () => {
    const adminId = new mongoose.Types.ObjectId().toString()
    jest.spyOn(User, 'findById').mockReturnValue(createQuery({ _id: adminId, role: 'admin' }))
    jest.spyOn(User, 'find').mockReturnValue(createQuery([
      { _id: adminId, name: 'Admin User', email: 'admin@university.edu', role: 'admin' },
    ]))
    jest.spyOn(User, 'countDocuments').mockResolvedValue(1)

    const req = { user: { userId: adminId }, query: { page: '1', limit: '10' } }
    const res = createMockResponse()
    const next = jest.fn()

    await requireAdmin(req, res, next)
    expect(next).toHaveBeenCalledTimes(1)
    expect(req.admin).toEqual({ _id: adminId, role: 'admin' })

    await getAllUsers(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.data.users).toHaveLength(1)
    expect(res.body.data.pagination.total).toBe(1)
  })

  it('creates a user with a bcrypt-hashed password', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(null)
    let storedDoc = null
    jest.spyOn(User, 'create').mockImplementation(async (doc) => {
      storedDoc = doc
      return {
        _id: new mongoose.Types.ObjectId(),
        ...doc,
      }
    })

    const req = {
      body: {
        name: 'Kabir Mehta',
        email: 'KABIR@University.EDU',
        password: 'plainPassword123',
        department: 'CSE',
        semester: 6,
      },
    }
    const res = createMockResponse()

    await createUser(req, res)

    expect(res.statusCode).toBe(201)
    expect(res.body.success).toBe(true)
    expect(res.body.data.user.email).toBe('kabir@university.edu')
    expect(res.body.data.user.role).toBe('student')
    expect(storedDoc.password).not.toBe('plainPassword123')
    expect(await bcrypt.compare('plainPassword123', storedDoc.password)).toBe(true)
  })

  it('rejects invalid email formats and invalid roles in admin user management', async () => {
    const adminId = new mongoose.Types.ObjectId().toString()

    const badEmailCreateRes = createMockResponse()
    await createUser({
      body: {
        name: 'Bad Email',
        email: 'not-an-email',
        password: 'password123',
      },
    }, badEmailCreateRes)
    expect(badEmailCreateRes.statusCode).toBe(400)

    const badRoleCreateRes = createMockResponse()
    await createUser({
      body: {
        name: 'Bad Role',
        email: 'valid@university.edu',
        password: 'password123',
        role: 'superadmin',
      },
    }, badRoleCreateRes)
    expect(badRoleCreateRes.statusCode).toBe(400)
    expect(badRoleCreateRes.body.message).toBe('Invalid role')

    const badEmailUpdateRes = createMockResponse()
    await updateUser({
      params: { id: new mongoose.Types.ObjectId().toString() },
      admin: { _id: adminId },
      body: { email: 'invalid-email' },
    }, badEmailUpdateRes)
    expect(badEmailUpdateRes.statusCode).toBe(400)
  })

  it('prevents a student from assigning themselves the admin role via registration', async () => {
    const prevSecret = process.env.JWT_SECRET
    process.env.JWT_SECRET = 'jest-test-secret'
    setEmailTransporter({ async sendMail() { return { messageId: 'ok' } } })

    let createdDoc = null
    jest.spyOn(User, 'findOne').mockResolvedValue(null)
    jest.spyOn(User, 'create').mockImplementation(async (doc) => {
      createdDoc = doc
      return {
        _id: new mongoose.Types.ObjectId(),
        ...doc,
        role: 'student',
      }
    })

    try {
      const req = {
        body: {
          name: 'Student Attempt',
          email: 'student@university.edu',
          password: 'password123',
          role: 'admin',
        },
      }
      const res = createMockResponse()

      await registerUser(req, res)

      expect(res.statusCode).toBe(201)
      expect(createdDoc.role).toBeUndefined()
      expect(res.body.data.user.role).toBe('student')
    } finally {
      if (prevSecret === undefined) delete process.env.JWT_SECRET
      else process.env.JWT_SECRET = prevSecret
    }
  })

  it('rejects invalid user IDs and protects the last administrator from deletion or demotion', async () => {
    const actingAdminId = new mongoose.Types.ObjectId().toString()
    const targetAdminId = new mongoose.Types.ObjectId().toString()

    const invalidIdRes = createMockResponse()
    await getUserById({ params: { id: 'invalid-id' } }, invalidIdRes)
    expect(invalidIdRes.statusCode).toBe(400)

    jest.spyOn(User, 'findById').mockReturnValue(createQuery({ _id: targetAdminId, role: 'admin' }))
    jest.spyOn(User, 'countDocuments').mockResolvedValue(1)
    const deleteSpy = jest.spyOn(User, 'findByIdAndDelete').mockResolvedValue(null)
    const updateSpy = jest.spyOn(User, 'findByIdAndUpdate').mockReturnValue(createQuery(null))

    const deleteLastRes = createMockResponse()
    await deleteUser({ params: { id: targetAdminId }, admin: { _id: actingAdminId } }, deleteLastRes)
    expect(deleteLastRes.statusCode).toBe(400)
    expect(deleteLastRes.body.message).toBe('You cannot delete the last administrator')
    expect(deleteSpy).not.toHaveBeenCalled()

    const demoteLastRes = createMockResponse()
    await updateUser({
      params: { id: targetAdminId },
      admin: { _id: actingAdminId },
      body: { role: 'student' },
    }, demoteLastRes)
    expect(demoteLastRes.statusCode).toBe(400)
    expect(demoteLastRes.body.message).toBe('You cannot demote the last administrator')
    expect(updateSpy).not.toHaveBeenCalled()
  })
})
