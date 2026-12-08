import 'dotenv/config'
import assert from 'node:assert/strict'
import test from 'node:test'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import express from 'express'
import User from '../src/models/User.js'
import StudyGroup from '../src/models/StudyGroup.js'
import Membership from '../src/models/Membership.js'
import Task from '../src/models/Task.js'
import FocusSession from '../src/models/FocusSession.js'
import analyticsRoutes from '../src/routes/analyticsRoutes.js'
import { connectTestDatabase, dropTestDatabase } from './helpers/connectTestDatabase.js'

const JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret'
const dayMs = 24 * 60 * 60 * 1000
const dateKey = (date) => date.toISOString().slice(0, 10)

test('analytics APIs aggregate personal, group, subject, weekly, and empty data safely', async (t) => {
  let server
  let baseUrl
  let memberA
  let memberB
  let outsider
  let group
  let tokens
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const recent = new Date(Date.now() - dayMs)
  const old = new Date(Date.now() - 10 * dayMs)
  const recentDay = dateKey(recent)

  t.before(async () => {
    await connectTestDatabase('analytics-node')

    ;[memberA, memberB, outsider] = await User.create([
      { name: 'Analytics Member A', email: `analytics-a-${suffix}@example.test`, password: 'test-password' },
      { name: 'Analytics Member B', email: `analytics-b-${suffix}@example.test`, password: 'test-password' },
      { name: 'Analytics Outsider', email: `analytics-out-${suffix}@example.test`, password: 'test-password' },
    ])
    group = await StudyGroup.create({
      name: `Analytics Group ${suffix}`,
      subjects: ['Mathematics', 'Science'],
      createdBy: memberA._id,
    })
    await Membership.create([
      { userId: memberA._id, groupId: group._id, status: 'active' },
      { userId: memberB._id, groupId: group._id, status: 'active' },
      { userId: outsider._id, groupId: group._id, status: 'pending' },
    ])

    await Task.create([
      {
        title: 'Math complete',
        groupId: group._id,
        createdBy: memberA._id,
        assignedTo: memberA._id,
        status: 'COMPLETED',
        subject: 'Mathematics',
        completedAt: recent,
        completedBy: memberA._id,
      },
      {
        title: 'Math pending',
        groupId: group._id,
        createdBy: memberA._id,
        assignedTo: memberA._id,
        status: 'TODO',
        subject: 'Mathematics',
      },
      {
        title: 'Science in progress',
        groupId: group._id,
        createdBy: memberB._id,
        assignedTo: memberB._id,
        status: 'IN_PROGRESS',
        subject: 'Science',
      },
      {
        title: 'Science complete',
        groupId: group._id,
        createdBy: memberB._id,
        assignedTo: memberB._id,
        status: 'COMPLETED',
        subject: 'Science',
        completedAt: old,
        completedBy: memberB._id,
      },
      {
        title: 'Unspecified subject',
        groupId: group._id,
        createdBy: memberB._id,
        status: 'TODO',
      },
    ])

    await FocusSession.create([
      {
        user: memberA._id,
        groupId: group._id,
        subject: 'Mathematics',
        startTime: recent,
        endTime: recent,
        duration: 3600,
        status: 'COMPLETED',
        sessionType: 'FOCUS',
      },
      {
        user: memberA._id,
        groupId: group._id,
        startTime: recent,
        endTime: recent,
        duration: 1800,
        status: 'INTERRUPTED',
        sessionType: 'FOCUS',
      },
      {
        user: memberA._id,
        groupId: group._id,
        subject: 'Mathematics',
        startTime: old,
        endTime: old,
        duration: 7200,
        status: 'COMPLETED',
        sessionType: 'FOCUS',
      },
      {
        user: memberA._id,
        groupId: group._id,
        subject: 'Mathematics',
        startTime: recent,
        endTime: recent,
        duration: 3600,
        status: 'ABANDONED',
        sessionType: 'FOCUS',
      },
      {
        user: memberA._id,
        subject: 'Science',
        startTime: recent,
        endTime: recent,
        duration: 1800,
        status: 'COMPLETED',
        sessionType: 'FOCUS',
      },
      {
        user: memberB._id,
        groupId: group._id,
        subject: 'Science',
        startTime: recent,
        endTime: recent,
        duration: 5400,
        status: 'COMPLETED',
        sessionType: 'FOCUS',
      },
      {
        user: memberB._id,
        subject: 'Mathematics',
        startTime: recent,
        endTime: recent,
        duration: 7200,
        status: 'COMPLETED',
        sessionType: 'FOCUS',
      },
    ])

    tokens = [memberA, memberB, outsider].map((user) =>
      jwt.sign({ userId: user._id, name: user.name }, JWT_SECRET, { expiresIn: '1d' }),
    )

    const app = express()
    app.use(express.json())
    app.use('/api/analytics', analyticsRoutes)
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  t.after(async () => {
    try {
      if (server?.listening) await new Promise((resolve) => server.close(resolve))
    } finally {
      await dropTestDatabase()
    }
  })

  const get = async (path, token = tokens[0]) => {
    const response = await fetch(`${baseUrl}/api/analytics${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    return { status: response.status, body: await response.json() }
  }

  await t.test('personal analytics isolate the caller and convert seconds to hours', async () => {
    const response = await get('/personal?range=7d')
    assert.equal(response.status, 200)
    assert.equal(response.body.data.focus.totalHours, 2)
    assert.equal(response.body.data.focus.averageDailyHours, 0.29)
    assert.equal(response.body.data.focus.activeStudyDays, 1)
    assert.equal(response.body.data.focus.currentStreak, 1)
    assert.equal(response.body.data.focus.longestStreak, 1)
    assert.equal(response.body.data.tasks.total, 2)
    assert.equal(response.body.data.tasks.completed, 1)
    assert.equal(response.body.data.tasks.pending, 1)
    assert.equal(response.body.data.tasks.completionPercentage, 50)
    assert.equal(response.body.data.focus.dailyBreakdown.find((day) => day.date === recentDay).focusHours, 2)
  })

  await t.test('group analytics aggregate active members but exclude personal sessions', async () => {
    const response = await get(`/group/${group._id}?range=7d`)
    assert.equal(response.status, 200)
    assert.equal(response.body.data.focus.totalHours, 3)
    assert.equal(response.body.data.participants.activeCount, 2)
    assert.equal(response.body.data.participants.members.length, 2)
    assert.equal(response.body.data.tasks.total, 5)
    assert.equal(response.body.data.tasks.completed, 2)
    assert.equal(response.body.data.tasks.pending, 2)
    assert.equal(response.body.data.tasks.inProgress, 1)
    assert.equal(response.body.data.tasks.completionPercentage, 40)
    assert.deepEqual(
      response.body.data.participants.members.map((member) => member.focusHours).sort(),
      [1.5, 1.5],
    )
  })

  await t.test('group access rejects users without active membership', async () => {
    const response = await get(`/group/${group._id}`, tokens[2])
    assert.equal(response.status, 403)
    assert.equal(response.body.success, false)
  })

  await t.test('subject analytics report actual subjects and keep unspecified activity separate', async () => {
    const response = await get(`/subjects?groupId=${group._id}&range=7d`)
    assert.equal(response.status, 200)
    const mathematics = response.body.data.subjects.find((subject) => subject.subject === 'Mathematics')
    const science = response.body.data.subjects.find((subject) => subject.subject === 'Science')
    assert.equal(mathematics.totalTasks, 2)
    assert.equal(mathematics.completedTasks, 1)
    assert.equal(mathematics.pendingTasks, 1)
    assert.equal(mathematics.completionPercentage, 50)
    assert.equal(mathematics.focusHours, 1)
    assert.equal(science.totalTasks, 2)
    assert.equal(science.focusHours, 1.5)
    assert.equal(response.body.data.unassignedSubject.totalTasks, 1)
    assert.equal(response.body.data.unassignedSubject.focusHours, 0.5)
  })

  await t.test('weekly analytics uses completedAt and fills inactive days', async () => {
    const response = await get(`/weekly?weekStart=${recentDay}&groupId=${group._id}`)
    assert.equal(response.status, 200)
    assert.equal(response.body.data.dailyBreakdown.length, 7)
    assert.equal(response.body.data.totals.focusHours, 3)
    assert.equal(response.body.data.totals.completedTasks, 1)
    const activeDay = response.body.data.dailyBreakdown.find((day) => day.date === recentDay)
    assert.equal(activeDay.completedTasks, 1)
    assert.equal(activeDay.focusHours, 3)
    assert.ok(response.body.data.dailyBreakdown.some((day) => day.focusHours === 0 && day.completedTasks === 0))
  })

  await t.test('date ranges and empty datasets return stable zero-safe values', async () => {
    const thirtyDays = await get('/personal?range=30d')
    const ninetyDays = await get('/personal?range=90d')
    const allTime = await get('/personal?range=all')
    assert.equal(thirtyDays.body.data.focus.totalHours, 4)
    assert.equal(ninetyDays.body.data.focus.totalHours, 4)
    assert.equal(allTime.body.data.focus.totalHours, 4)

    const empty = await get('/personal?range=7d', tokens[2])
    assert.equal(empty.status, 200)
    assert.equal(empty.body.data.focus.totalHours, 0)
    assert.equal(empty.body.data.focus.averageDailyHours, 0)
    assert.equal(empty.body.data.focus.currentStreak, 0)
    assert.equal(empty.body.data.tasks.completionPercentage, 0)
    assert.equal(empty.body.data.focus.dailyBreakdown.length, 7)
    assert.deepEqual(empty.body.data.tasks.subjectProgress, [])
  })
})
