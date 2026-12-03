import assert from 'node:assert/strict'
import test from 'node:test'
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
import { getProfile } from '../src/controllers/userController.js'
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

test('authenticate rejects unauthenticated request to /api/admin/users with 401', async () => {
  const req = { headers: {} }
  const res = createMockResponse()
  let nextCalled = false

  await authenticate(req, res, () => {
    nextCalled = true
  })

  assert.equal(nextCalled, false)
  assert.equal(res.statusCode, 401)
  assert.equal(res.body.success, false)
})

test('requireAdmin rejects student user with 403', async (t) => {
  const studentId = new mongoose.Types.ObjectId().toString()
  t.mock.method(User, 'findById', () => createQuery({ _id: studentId, role: 'student' }))

  const req = { user: { userId: studentId } }
  const res = createMockResponse()
  let nextCalled = false

  await requireAdmin(req, res, () => {
    nextCalled = true
  })

  assert.equal(nextCalled, false)
  assert.equal(res.statusCode, 403)
  assert.equal(res.body.message, 'Admin access required')
})

test('requireAdmin allows admin and getAllUsers returns users with 200', async (t) => {
  const adminId = new mongoose.Types.ObjectId().toString()
  t.mock.method(User, 'findById', () => createQuery({ _id: adminId, role: 'admin' }))
  t.mock.method(User, 'find', () => createQuery([
    { _id: adminId, name: 'Admin', email: 'admin@university.edu', role: 'admin' },
  ]))
  t.mock.method(User, 'countDocuments', async () => 1)

  const req = { user: { userId: adminId }, query: {} }
  const res = createMockResponse()
  let nextCalled = false

  await requireAdmin(req, res, () => {
    nextCalled = true
  })
  assert.equal(nextCalled, true)

  await getAllUsers(req, res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.success, true)
  assert.equal(res.body.data.users.length, 1)
  assert.equal(res.body.data.pagination.total, 1)
})

test('createUser creates a student and returns 201', async (t) => {
  t.mock.method(User, 'findOne', async () => null)
  t.mock.method(User, 'create', async (doc) => ({
    _id: new mongoose.Types.ObjectId(),
    ...doc,
  }))

  const req = {
    body: {
      name: 'Riya Sharma',
      email: 'riya@university.edu',
      password: 'password123',
      department: 'CSE',
      semester: 5,
    },
  }
  const res = createMockResponse()

  await createUser(req, res)

  assert.equal(res.statusCode, 201)
  assert.equal(res.body.success, true)
  assert.equal(res.body.data.user.role, 'student')
  assert.equal(res.body.data.user.email, 'riya@university.edu')
})

test('createUser returns 409 on duplicate email', async (t) => {
  t.mock.method(User, 'findOne', async () => ({ _id: new mongoose.Types.ObjectId() }))

  const req = {
    body: {
      name: 'Riya',
      email: 'riya@university.edu',
      password: 'password123',
    },
  }
  const res = createMockResponse()

  await createUser(req, res)

  assert.equal(res.statusCode, 409)
  assert.equal(res.body.success, false)
})

test('updateUser updates user details and returns 200', async (t) => {
  const adminId = new mongoose.Types.ObjectId().toString()
  const targetId = new mongoose.Types.ObjectId().toString()

  t.mock.method(User, 'findByIdAndUpdate', (_id, update) => createQuery({
    _id: targetId,
    name: update.$set.name,
    email: 'riya@university.edu',
    role: 'student',
    department: update.$set.department,
  }))

  const req = {
    params: { id: targetId },
    admin: { _id: adminId },
    body: { name: 'Riya S.', department: 'ECE' },
  }
  const res = createMockResponse()

  await updateUser(req, res)

  assert.equal(res.statusCode, 200)
  assert.equal(res.body.success, true)
  assert.equal(res.body.data.user.name, 'Riya S.')
  assert.equal(res.body.data.user.department, 'ECE')
})

test('deleteUser deletes non-admin user and returns 200', async (t) => {
  const adminId = new mongoose.Types.ObjectId().toString()
  const targetId = new mongoose.Types.ObjectId().toString()

  t.mock.method(User, 'findById', () => createQuery({ _id: targetId, role: 'student' }))
  t.mock.method(User, 'findByIdAndDelete', async () => ({ _id: targetId }))

  const req = {
    params: { id: targetId },
    admin: { _id: adminId },
  }
  const res = createMockResponse()

  await deleteUser(req, res)

  assert.equal(res.statusCode, 200)
  assert.equal(res.body.success, true)
})

test('admin endpoints return 400 for invalid user ID', async () => {
  const adminId = new mongoose.Types.ObjectId().toString()

  const getRes = createMockResponse()
  await getUserById({ params: { id: 'not-an-object-id' } }, getRes)
  assert.equal(getRes.statusCode, 400)

  const putRes = createMockResponse()
  await updateUser({ params: { id: 'bad-id' }, admin: { _id: adminId }, body: { name: 'Test' } }, putRes)
  assert.equal(putRes.statusCode, 400)

  const delRes = createMockResponse()
  await deleteUser({ params: { id: 'bad-id' }, admin: { _id: adminId } }, delRes)
  assert.equal(delRes.statusCode, 400)
})

test('registerUser ignores submitted role: "admin" and creates student account', async (t) => {
  const prevJwt = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-jwt-secret'
  setEmailTransporter({ async sendMail() { return { messageId: 'ok' } } })

  let createdPayload = null
  t.mock.method(User, 'findOne', async () => null)
  t.mock.method(User, 'create', async (doc) => {
    createdPayload = doc
    return {
      _id: new mongoose.Types.ObjectId(),
      ...doc,
      role: 'student',
    }
  })

  try {
    const req = {
      body: {
        name: 'Sneaky Student',
        email: 'sneaky@university.edu',
        password: 'password123',
        role: 'admin',
      },
    }
    const res = createMockResponse()

    await registerUser(req, res)

    assert.equal(res.statusCode, 201)
    assert.equal(createdPayload.role, undefined)
    assert.equal(res.body.data.user.role, 'student')
  } finally {
    resetEmailTransporter()
    if (prevJwt === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = prevJwt
  }
})

test('deleteUser blocks deleting the last administrator with 400', async (t) => {
  const actingAdminId = new mongoose.Types.ObjectId().toString()
  const lastAdminId = new mongoose.Types.ObjectId().toString()

  t.mock.method(User, 'findById', () => createQuery({ _id: lastAdminId, role: 'admin' }))
  t.mock.method(User, 'countDocuments', async () => 1)
  const deleteMock = t.mock.method(User, 'findByIdAndDelete', async () => {
    throw new Error('Should not delete last admin')
  })

  const req = {
    params: { id: lastAdminId },
    admin: { _id: actingAdminId },
  }
  const res = createMockResponse()

  await deleteUser(req, res)

  assert.equal(res.statusCode, 400)
  assert.equal(res.body.message, 'You cannot delete the last administrator')
  assert.equal(deleteMock.mock.callCount(), 0)
})

test('updateUser blocks demoting the last administrator with 400', async (t) => {
  const actingAdminId = new mongoose.Types.ObjectId().toString()
  const lastAdminId = new mongoose.Types.ObjectId().toString()

  t.mock.method(User, 'findById', () => createQuery({ _id: lastAdminId, role: 'admin' }))
  t.mock.method(User, 'countDocuments', async () => 1)
  const updateMock = t.mock.method(User, 'findByIdAndUpdate', () => {
    throw new Error('Should not demote last admin')
  })

  const req = {
    params: { id: lastAdminId },
    admin: { _id: actingAdminId },
    body: { role: 'student' },
  }
  const res = createMockResponse()

  await updateUser(req, res)

  assert.equal(res.statusCode, 400)
  assert.equal(res.body.message, 'You cannot demote the last administrator')
  assert.equal(updateMock.mock.callCount(), 0)
})

test('getProfile returns user role defaulting to student when unset', async (t) => {
  const userId = new mongoose.Types.ObjectId().toString()
  t.mock.method(User, 'findById', () => createQuery({
    _id: userId,
    name: 'Anika',
    email: 'anika@university.edu',
  }))

  const req = { user: { userId } }
  const res = createMockResponse()

  await getProfile(req, res)

  assert.equal(res.statusCode, 200)
  assert.equal(res.body.data.role, 'student')
})
