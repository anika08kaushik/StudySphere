import { spawn } from 'node:child_process'
import { once } from 'node:events'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { io as createSocketClient } from 'socket.io-client'
import Activity from '../../src/models/Activity.js'
import FocusSession from '../../src/models/FocusSession.js'
import Membership from '../../src/models/Membership.js'
import Message from '../../src/models/Message.js'
import Note from '../../src/models/Note.js'
import Notification from '../../src/models/Notification.js'
import StudyGroup from '../../src/models/StudyGroup.js'
import Task from '../../src/models/Task.js'
import User from '../../src/models/User.js'
import { connectTestDatabase, dropTestDatabase } from './connectTestDatabase.js'

const backendPath = fileURLToPath(new URL('../../', import.meta.url))

const TEST_USERS = {
  leader: {
    id: '6adb970bec3ad6d6f1fb3f58',
    name: 'jojo',
    email: 'jojo@test.example',
    role: 'admin',
  },
  student: {
    id: '6adbaceeb6e258274372f399',
    name: 'anika',
    email: 'anika@test.example',
    role: 'student',
  },
  otherMember: {
    id: '6a8df9ce491372fcd9138b2c',
    name: 'xiena vij',
    email: 'xiena@test.example',
    role: 'student',
  },
}

const TEST_GROUPS = {
  group: {
    id: '6a8ded7a211667f96f1ca5e1',
    name: 'Member 2 Test Group',
  },
  lounge: {
    id: '6adba5f22f2a151cd35c6192',
    name: 'Student Lounge',
  },
}

const getAvailablePort = async () => {
  const server = net.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
  return port
}

const seedFixtures = async () => {
  const password = await bcrypt.hash('test-only-password', 4)
  const users = {}
  for (const [key, user] of Object.entries(TEST_USERS)) {
    users[key] = await User.create({
      _id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      password,
    })
  }

  const group = await StudyGroup.create({
    _id: TEST_GROUPS.group.id,
    name: TEST_GROUPS.group.name,
    description: 'Disposable Member 2 integration fixture',
    subjects: ['Testing'],
    createdBy: users.leader._id,
  })
  const lounge = await StudyGroup.create({
    _id: TEST_GROUPS.lounge.id,
    name: TEST_GROUPS.lounge.name,
    description: 'Disposable lounge integration fixture',
    subjects: ['Testing'],
    createdBy: users.leader._id,
  })

  await Membership.create([
    ...[users.leader, users.student].map((user, index) => ({
      userId: user._id,
      groupId: group._id,
      role: index === 0 ? 'leader' : 'student',
      status: 'active',
    })),
    { userId: users.leader._id, groupId: lounge._id, role: 'leader', status: 'active' },
    { userId: users.student._id, groupId: lounge._id, role: 'student', status: 'active' },
  ])

  await Note.create({
    _id: new mongoose.Types.ObjectId(),
    groupId: group._id,
    title: 'Fixture collaborative note',
    content: 'Initial fixture content',
    author: users.leader._id,
    authorName: users.leader.name,
    permissions: { owner: users.leader._id, defaultAccess: 'editor' },
  })

  const now = new Date()
  await Promise.all([
    Task.create({
      title: 'Disposable analytics task',
      subject: 'Testing',
      groupId: group._id,
      createdBy: users.leader._id,
      assignedTo: users.student._id,
      status: 'TODO',
    }),
    FocusSession.create({
      user: users.student._id,
      groupId: group._id,
      subject: 'Testing',
      startTime: new Date(now.getTime() - 1800 * 1000),
      endTime: now,
      duration: 1800,
      status: 'COMPLETED',
      sessionType: 'FOCUS',
    }),
    Activity.create({
      user: users.leader._id,
      userName: users.leader.name,
      groupId: group._id,
      type: 'focus',
      action: 'completed a disposable analytics focus session',
      target: 'Testing',
    }),
  ])

  return { users, group, lounge }
}

export const startMember2TestServer = async (suiteName) => {
  const mongoUri = await connectTestDatabase(suiteName)
  let serverProcess
  let diagnostics = ''
  try {
    const fixtures = await seedFixtures()
    const port = await getAvailablePort()
    const secret = `member2-${process.pid}-${Date.now()}-${suiteName}`

    serverProcess = spawn(process.execPath, ['src/server.js'], {
      cwd: backendPath,
      env: {
        ...process.env,
        MONGO_URI: mongoUri,
        JWT_SECRET: secret,
        PORT: String(port),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    serverProcess.stdout.on('data', (chunk) => { diagnostics += chunk })
    serverProcess.stderr.on('data', (chunk) => { diagnostics += chunk })

    const baseUrl = `http://127.0.0.1:${port}`
    let health
    let connectionError
    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (serverProcess.exitCode !== null) {
        throw new Error(`Backend exited before becoming ready: ${diagnostics}`)
      }
      try {
        health = await fetch(`${baseUrl}/api/health`)
        if (health.ok) break
      } catch (error) {
        connectionError = error.message
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    if (health?.status !== 200) {
      throw new Error(`Backend did not become ready: ${connectionError || 'no response'} ${diagnostics}`)
    }

    const tokens = Object.fromEntries(
      Object.entries(fixtures.users).map(([key, user]) => [
        key,
        jwt.sign({ userId: String(user._id) }, secret, { expiresIn: '10m' }),
      ]),
    )
    const api = async (route, options = {}, token = tokens.leader) => {
      const response = await fetch(`${baseUrl}/api${route}`, {
        ...options,
        headers: {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          Authorization: `Bearer ${token}`,
          ...options.headers,
        },
      })
      const data = await response.json().catch(() => ({}))
      return { status: response.status, data }
    }
    const connectSocket = (user, auth = {}) =>
      createSocketClient(baseUrl, {
        auth: { token: tokens[user], ...auth },
        transports: ['websocket'],
        forceNew: true,
      })

    return {
      ...fixtures,
      baseUrl,
      groupId: String(fixtures.group._id),
      loungeId: String(fixtures.lounge._id),
      secret,
      tokens,
      api,
      connectSocket,
      async close() {
        try {
          if (serverProcess.exitCode === null) {
            const closed = once(serverProcess, 'close')
            serverProcess.kill()
            await closed
          }
        } finally {
          await dropTestDatabase()
        }
      },
    }
  } catch (error) {
    try {
      if (serverProcess && serverProcess.exitCode === null) {
        const closed = once(serverProcess, 'close')
        serverProcess.kill()
        await closed
      }
    } finally {
      await dropTestDatabase()
    }
    throw error
  }
}

export const waitForSocketEvent = (socket, event, predicate = () => true, timeoutMs = 4000) =>
  new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(event, listener)
      reject(new Error(`Timed out waiting for ${event}`))
    }, timeoutMs)
    const listener = (payload) => {
      if (!predicate(payload)) return
      clearTimeout(timeout)
      socket.off(event, listener)
      resolve(payload)
    }
    socket.on(event, listener)
  })

export const testFixtureModels = {
  Activity,
  FocusSession,
  Message,
  Notification,
  Task,
}
