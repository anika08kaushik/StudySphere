import 'dotenv/config'
import assert from 'node:assert/strict'
import test from 'node:test'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import User from '../src/models/User.js'
import StudyGroup from '../src/models/StudyGroup.js'
import Membership from '../src/models/Membership.js'
import Task from '../src/models/Task.js'
import express from 'express'
import cors from 'cors'
import taskRoutes from '../src/routes/taskRoutes.js'
import { connectTestDatabase, dropTestDatabase } from './helpers/connectTestDatabase.js'

const JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret'

test('Member 3 Phase 1: Task Management Backend', async (t) => {
  let server
  let baseUrl
  let leaderUser
  let studentUser
  let outsiderUser
  let group
  let tokenLeader
  let tokenStudent
  let tokenOutsider
  let groupSubject
  let completedTaskId

  t.before(async () => {
    await connectTestDatabase('member3-phase1-tasks')

    const suffix = `${process.pid}-${Date.now()}`
    ;[leaderUser, studentUser, outsiderUser] = await User.create([
      { name: 'Task Test Leader', email: `task-leader-${suffix}@example.test`, password: 'test-password' },
      { name: 'Task Test Student', email: `task-student-${suffix}@example.test`, password: 'test-password' },
      { name: 'Task Test Outsider', email: `task-outsider-${suffix}@example.test`, password: 'test-password' },
    ])
    group = await StudyGroup.create({
      name: `Task Test Group ${suffix}`,
      subjects: ['Mathematics'],
      createdBy: leaderUser._id,
    })
    groupSubject = group.subjects[0]
    await Membership.create([
      { userId: leaderUser._id, groupId: group._id, status: 'active', role: 'leader' },
      { userId: studentUser._id, groupId: group._id, status: 'active' },
    ])

    tokenLeader = jwt.sign({ userId: leaderUser._id, name: leaderUser.name }, JWT_SECRET, { expiresIn: '1d' })
    tokenStudent = jwt.sign({ userId: studentUser._id, name: studentUser.name }, JWT_SECRET, { expiresIn: '1d' })
    tokenOutsider = jwt.sign({ userId: outsiderUser._id, name: outsiderUser.name }, JWT_SECRET, { expiresIn: '1d' })

    // Setup lightweight express app with taskRoutes
    const app = express()
    app.use(cors())
    app.use(express.json())
    app.use('/api/tasks', taskRoutes)

    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    baseUrl = `http://127.0.0.1:${port}`
  })

  t.after(async () => {
    try {
      if (server?.listening) await new Promise((resolve) => server.close(resolve))
      if (completedTaskId) {
        await Task.findByIdAndDelete(completedTaskId)
      }
    } finally {
      await dropTestDatabase()
    }
  })

  const api = async (path, options = {}, token = tokenLeader) => {
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    }
    const res = await fetch(`${baseUrl}${path}`, { ...options, headers })
    const data = await res.json().catch(() => ({}))
    return { status: res.status, data }
  }

  let createdTaskId = null

  await t.test('1. Authentication Check - Missing Token Returns 401', async () => {
    const res = await api('/api/tasks', { method: 'POST', body: JSON.stringify({ title: 'No Auth' }) }, null)
    assert.equal(res.status, 401)
    assert.equal(res.data.success, false)
  })

  await t.test('2. POST /api/tasks - Validation Failures', async () => {
    // Missing title
    const res1 = await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ groupId: group._id }),
    })
    assert.equal(res1.status, 400)
    assert.equal(res1.data.success, false)

    // Missing groupId
    const res2 = await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'Task with no group' }),
    })
    assert.equal(res2.status, 400)
    assert.equal(res2.data.success, false)

    // Invalid status
    const res3 = await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'Task', groupId: group._id, status: 'INVALID_STATUS' }),
    })
    assert.equal(res3.status, 400)
    assert.equal(res3.data.success, false)

    // Invalid priority
    const res4 = await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'Task', groupId: group._id, priority: 'SUPER_URGENT' }),
    })
    assert.equal(res4.status, 400)
    assert.equal(res4.data.success, false)

    const res5 = await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'Task with invalid subject', groupId: group._id, subject: 'Unknown subject' }),
    })
    assert.equal(res5.status, 400)
    assert.equal(res5.data.success, false)
  })

  await t.test('3. POST /api/tasks - Authorization Check (Outsider Forbidden)', async () => {
    const res = await api(
      '/api/tasks',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Hacker Task',
          groupId: group._id,
        }),
      },
      tokenOutsider
    )
    assert.equal(res.status, 403)
    assert.equal(res.data.success, false)
  })

  await t.test('4. POST /api/tasks - Successfully Create Task with Checklist, Priority & Assignee', async () => {
    const res = await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Implement Backprop Algorithm',
        description: 'Complete the backpropagation math and unit tests',
        groupId: group._id,
        subject: groupSubject || undefined,
        assignedTo: studentUser._id,
        status: 'TODO',
        priority: 'HIGH',
        deadline: new Date(Date.now() + 86400000).toISOString(),
        checklist: [
          { text: 'Derive partial derivatives', completed: true },
          { text: 'Code matrix multiplication', completed: false },
        ],
      }),
    })

    assert.equal(res.status, 201)
    assert.equal(res.data.success, true)
    assert.equal(res.data.data.title, 'Implement Backprop Algorithm')
    assert.equal(res.data.data.priority, 'HIGH')
    assert.equal(res.data.data.status, 'TODO')
    assert.equal(res.data.data.subject || '', groupSubject)
    assert.equal(res.data.data.completedAt, null)
    assert.equal(res.data.data.completedBy, null)
    assert.equal(res.data.data.checklist.length, 2)
    assert.equal(res.data.data.checklist[0].completed, true)
    assert.equal(res.data.data.assignedTo._id, String(studentUser._id))
    assert.equal(res.data.data.createdBy._id, String(leaderUser._id))

    createdTaskId = res.data.data._id
    assert.ok(createdTaskId, 'Task ID should be present')
  })

  await t.test('4a. POST /api/tasks - Completed tasks record completion information', async () => {
    const res = await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Completed on creation',
        groupId: group._id,
        subject: groupSubject || undefined,
        status: 'COMPLETED',
      }),
    })

    assert.equal(res.status, 201)
    assert.equal(res.data.data.status, 'COMPLETED')
    assert.ok(res.data.data.completedAt)
    assert.equal(res.data.data.completedBy._id, String(leaderUser._id))
    completedTaskId = res.data.data._id
  })

  await t.test('5. GET /api/tasks/:groupId - Retrieve Group Tasks', async () => {
    const res = await api(`/api/tasks/${group._id}`, { method: 'GET' }, tokenStudent)
    assert.equal(res.status, 200)
    assert.equal(res.data.success, true)
    assert.ok(Array.isArray(res.data.data))
    const found = res.data.data.find((t) => String(t._id) === String(createdTaskId))
    assert.ok(found, 'Created task must be in the group tasks list')
  })

  await t.test('6. GET /api/tasks/:groupId - Outsider Forbidden (403)', async () => {
    const res = await api(`/api/tasks/${group._id}`, { method: 'GET' }, tokenOutsider)
    assert.equal(res.status, 403)
    assert.equal(res.data.success, false)
  })

  await t.test('7. PUT /api/tasks/:taskId - Update Task Details and Status', async () => {
    const res = await api(
      `/api/tasks/${createdTaskId}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          status: 'IN_PROGRESS',
          priority: 'MEDIUM',
          checklist: [
            { text: 'Derive partial derivatives', completed: true },
            { text: 'Code matrix multiplication', completed: true },
          ],
        }),
      },
      tokenStudent
    )

    assert.equal(res.status, 200)
    assert.equal(res.data.success, true)
    assert.equal(res.data.data.status, 'IN_PROGRESS')
    assert.equal(res.data.data.priority, 'MEDIUM')
    assert.equal(res.data.data.checklist[1].completed, true)
  })

  await t.test('7a. PUT /api/tasks/:taskId - Track completion, preserve it on edits, clear on reopen', async () => {
    const completed = await api(
      `/api/tasks/${createdTaskId}`,
      { method: 'PUT', body: JSON.stringify({ status: 'COMPLETED' }) },
      tokenStudent,
    )
    assert.equal(completed.status, 200)
    assert.ok(completed.data.data.completedAt)
    assert.equal(completed.data.data.completedBy._id, String(studentUser._id))
    const originalCompletedAt = completed.data.data.completedAt

    const edited = await api(
      `/api/tasks/${createdTaskId}`,
      { method: 'PUT', body: JSON.stringify({ title: 'Edited while completed' }) },
      tokenLeader,
    )
    assert.equal(edited.status, 200)
    assert.equal(edited.data.data.completedAt, originalCompletedAt)
    assert.equal(edited.data.data.completedBy._id, String(studentUser._id))

    const reopened = await api(
      `/api/tasks/${createdTaskId}`,
      { method: 'PUT', body: JSON.stringify({ status: 'IN_PROGRESS' }) },
      tokenLeader,
    )
    assert.equal(reopened.status, 200)
    assert.equal(reopened.data.data.completedAt, null)
    assert.equal(reopened.data.data.completedBy, null)
  })

  await t.test('8. PUT /api/tasks/:taskId - Validation & Authorization Checks', async () => {
    // Non-member cannot update
    const resForbidden = await api(
      `/api/tasks/${createdTaskId}`,
      {
        method: 'PUT',
        body: JSON.stringify({ status: 'COMPLETED' }),
      },
      tokenOutsider
    )
    assert.equal(resForbidden.status, 403)

    // Invalid status
    const resInvalid = await api(`/api/tasks/${createdTaskId}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'BAD_STATUS' }),
    })
    assert.equal(resInvalid.status, 400)
  })

  await t.test('9. DELETE /api/tasks/:taskId - Non-member / Unauthorized Check', async () => {
    const resForbidden = await api(`/api/tasks/${createdTaskId}`, { method: 'DELETE' }, tokenOutsider)
    assert.equal(resForbidden.status, 403)
  })

  await t.test('10. DELETE /api/tasks/:taskId - Successfully Delete Task by Leader', async () => {
    const res = await api(`/api/tasks/${createdTaskId}`, { method: 'DELETE' }, tokenLeader)
    assert.equal(res.status, 200)
    assert.equal(res.data.success, true)

    // Verify deletion in MongoDB
    const check = await Task.findById(createdTaskId)
    assert.equal(check, null, 'Task should be deleted from DB')

    // Deleting again should return 404
    const res404 = await api(`/api/tasks/${createdTaskId}`, { method: 'DELETE' }, tokenLeader)
    assert.equal(res404.status, 404)
  })

})
