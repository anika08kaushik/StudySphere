import 'dotenv/config'
import assert from 'node:assert/strict'
import test from 'node:test'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import express from 'express'
import User from '../src/models/User.js'
import StudyGroup from '../src/models/StudyGroup.js'
import Membership from '../src/models/Membership.js'
import FocusSession from '../src/models/FocusSession.js'
import focusRoutes from '../src/routes/focusRoutes.js'
import { connectTestDatabase, dropTestDatabase } from './helpers/connectTestDatabase.js'

const JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret'

test('focus session subject tracking and group membership', async (t) => {
  let server
  let baseUrl
  let member
  let outsider
  let group
  let memberToken
  let outsiderToken
  const eventIds = [
    `analytics-personal-${Date.now()}`,
    `analytics-group-${Date.now()}`,
  ]

  t.before(async () => {
    await connectTestDatabase('focus-session-tracking')

    const suffix = `${process.pid}-${Date.now()}`
    ;[member, outsider] = await User.create([
      {
        name: 'Focus Tracking Member',
        email: `focus-member-${suffix}@example.test`,
        password: 'test-password',
      },
      {
        name: 'Focus Tracking Outsider',
        email: `focus-outsider-${suffix}@example.test`,
        password: 'test-password',
      },
    ])
    group = await StudyGroup.create({
      name: `Focus Tracking Group ${suffix}`,
      subjects: ['Mathematics'],
      createdBy: member._id,
    })
    await Membership.create({ userId: member._id, groupId: group._id, status: 'active' })

    memberToken = jwt.sign({ userId: member._id, name: member.name }, JWT_SECRET, { expiresIn: '1d' })
    outsiderToken = jwt.sign({ userId: outsider._id, name: outsider.name }, JWT_SECRET, { expiresIn: '1d' })

    const app = express()
    app.use(express.json())
    app.use('/api/focus', focusRoutes)
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  t.after(async () => {
    try {
      if (server?.listening) await new Promise((resolve) => server.close(resolve))
      if (member) {
        await FocusSession.deleteMany({ user: member._id, eventId: { $in: eventIds } })
      }
    } finally {
      await dropTestDatabase()
    }
  })

  const postSession = async (body, token = memberToken) => {
    const response = await fetch(`${baseUrl}/api/focus/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }

  await t.test('personal focus sessions remain valid and duration stays in seconds', async () => {
    const response = await postSession({
      duration: 123,
      sessionType: 'FOCUS',
      eventId: eventIds[0],
    })

    assert.equal(response.status, 201)
    assert.equal(response.data.data.groupId, null)
    assert.equal(response.data.data.duration, 123)
    assert.equal(response.data.data.subject, null)
  })

  await t.test('group sessions require active membership and a valid group subject', async () => {
    const denied = await postSession(
      { duration: 120, groupId: group._id, eventId: eventIds[1] },
      outsiderToken,
    )
    assert.equal(denied.status, 403)

    const invalidSubject = await postSession({
      duration: 120,
      groupId: group._id,
      subject: 'Unknown subject',
      eventId: eventIds[1],
    })
    assert.equal(invalidSubject.status, 400)

    const validSubject = group.subjects?.find((subject) => typeof subject === 'string' && subject.trim())
    assert.ok(validSubject, 'Seeded group should have at least one subject')
    const accepted = await postSession({
      duration: 120,
      groupId: group._id,
      subject: validSubject,
      sessionType: 'SHORT_BREAK',
      eventId: eventIds[1],
    })
    assert.equal(accepted.status, 201)
    assert.equal(accepted.data.data.groupId, String(group._id))
    assert.equal(accepted.data.data.subject, validSubject)
    assert.equal(accepted.data.data.duration, 120)
  })
})
