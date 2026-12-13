import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { once } from 'node:events'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import User from '../src/models/User.js'
import {
  connectTestDatabase,
  dropTestDatabase,
} from './helpers/connectTestDatabase.js'

const backendPath = fileURLToPath(new URL('../', import.meta.url))
const otpCapturePath = join(tmpdir(), `studysphere-member1-otp-${process.pid}-${randomUUID()}.txt`)
const emailTransportPath = fileURLToPath(new URL('./helpers/testEmailTransport.js', import.meta.url))

const getAvailablePort = async () => {
  const server = net.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  return port
}

const runSeed = (mongoUri) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/seed.js'], {
      cwd: backendPath,
      env: { ...process.env, MONGO_URI: mongoUri },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) resolve(output)
      else reject(new Error(`Seed process exited with code ${code}: ${output}`))
    })
  })

test('Member 1 authentication, profile, group, membership, invitation, and leader workflow', {
  skip: process.env.TEST_MONGO_URI
    ? false
    : 'Set TEST_MONGO_URI to a local MongoDB URI with the studysphere_test database',
}, async (t) => {
  let serverProcess
  let testMongoUri
  t.after(async () => {
    try {
      if (serverProcess?.exitCode === null) {
        serverProcess.kill()
        await once(serverProcess, 'close')
      }
    } finally {
      try {
        await dropTestDatabase()
      } finally {
        await rm(otpCapturePath, { force: true })
      }
    }
  })

  testMongoUri = await connectTestDatabase('member1-workflow')

  const port = await getAvailablePort()
  const tokenSecret = `member1-test-secret-${process.pid}-${Date.now()}`
  serverProcess = spawn(
    process.execPath,
    ['--import', pathToFileURL(emailTransportPath).href, 'src/server.js'],
    {
      cwd: backendPath,
      env: {
        ...process.env,
        MONGO_URI: testMongoUri,
        JWT_SECRET: tokenSecret,
        OTP_SECRET: `member1-test-otp-secret-${process.pid}-${Date.now()}`,
        TEST_EMAIL_CAPTURE_PATH: otpCapturePath,
        PORT: String(port),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let diagnostics = ''
  serverProcess.once('error', (error) => { diagnostics += `Spawn error: ${error.message}` })
  serverProcess.once('exit', (code, signal) => { diagnostics += `Process exit: ${code ?? signal}` })
  serverProcess.stdout.on('data', (chunk) => { diagnostics += chunk })
  serverProcess.stderr.on('data', (chunk) => { diagnostics += chunk })

  const apiUrl = `http://127.0.0.1:${port}/api`
  const request = async (method, route, token, body) => {
    const response = await fetch(`${apiUrl}${route}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    return { status: response.status, json: await response.json() }
  }
  const loginWithOTP = async (email, password) => {
    const login = await request('POST', '/auth/login', undefined, { email, password })
    assert.equal(login.status, 200, 'Password login should send a verification code')
    assert.equal(login.json.requiresOTP, true)
    const otp = (await readFile(otpCapturePath, 'utf8')).trim()
    await rm(otpCapturePath, { force: true })
    return request('POST', '/auth/verify-otp', undefined, { email, otp })
  }

  let health
  let connectionError
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`Backend exited before becoming ready: ${diagnostics}`)
    }
    try {
      health = await fetch(`${apiUrl}/health`)
      if (health.ok) break
    } catch (error) {
      connectionError = error.message
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.equal(
    health?.status,
    200,
    `Backend did not become ready on port ${port}: ${connectionError || 'no response'} ${diagnostics}`,
  )

  await runSeed(testMongoUri)
  await runSeed(testMongoUri)
  const seededLogin = await loginWithOTP('leader@test.com', 'password123')
  assert.equal(seededLogin.status, 200)
  assert.ok(seededLogin.json.data.token)

  const unauthenticated = await request('GET', '/users/profile')
  assert.equal(unauthenticated.status, 401)

  const unique = `${process.pid}.${Date.now()}`
  const register = async (name, email) => request('POST', '/auth/register', undefined, {
    name,
    email,
    password: 'correct-horse-7',
  })
  const leaderRegistration = await register('Workflow Leader', `leader.${unique}@example.test`)
  const studentRegistration = await register('Workflow Student', `student.${unique}@example.test`)
  assert.equal(leaderRegistration.status, 201)
  assert.equal(studentRegistration.status, 201)
  const leaderToken = leaderRegistration.json.data.token
  const studentToken = studentRegistration.json.data.token
  assert.ok(leaderToken)
  assert.ok(studentToken)

  assert.equal((await register('Duplicate User', `leader.${unique}@example.test`)).status, 409)
  const caseInsensitiveLogin = await loginWithOTP(
    `LEADER.${unique}@example.test`,
    'correct-horse-7',
  )
  assert.equal(caseInsensitiveLogin.status, 200)
  assert.equal((await request('POST', '/auth/login', undefined, {
    email: `leader.${unique}@example.test`,
    password: 'wrong-password',
  })).status, 401)

  const profile = await request('GET', '/users/profile', leaderToken)
  assert.equal(profile.status, 200)
  assert.equal(profile.json.data.email, `leader.${unique}@example.test`)
  assert.equal('password' in profile.json.data, false)
  const profileUpdate = await request('PUT', '/users/profile', leaderToken, {
    name: 'Workflow Leader Updated',
    department: 'Computer Science',
    semester: 6,
  })
  assert.equal(profileUpdate.status, 200)
  assert.equal(profileUpdate.json.data.name, 'Workflow Leader Updated')
  assert.equal((await request('GET', '/users/profile', leaderToken)).json.data.name, 'Workflow Leader Updated')

  const testConnection = await mongoose.createConnection(testMongoUri).asPromise()
  let rawUser
  try {
    const TestUser = testConnection.model('User', User.schema)
    rawUser = await TestUser.findOne({ email: `leader.${unique}@example.test` }).select('+password')
    assert.notEqual(rawUser.password, 'correct-horse-7')
    assert.equal(await bcrypt.compare('correct-horse-7', rawUser.password), true)
  } finally {
    await testConnection.close()
  }

  const createdGroup = await request('POST', '/groups', leaderToken, {
    name: 'Workflow Study Group',
    description: 'Member 1 integration test',
    subjects: ['Testing'],
  })
  assert.equal(createdGroup.status, 201)
  const groupId = createdGroup.json.data._id
  const groupList = await request('GET', '/groups', studentToken)
  assert.equal(groupList.status, 200)
  assert.equal(groupList.json.data.find((group) => group._id === groupId).joined, false)
  const myGroups = await request('GET', '/groups/me', leaderToken)
  assert.equal(myGroups.json.data.length, 1)
  assert.equal(myGroups.json.data[0].role, 'leader')

  assert.equal((await request('PUT', `/groups/${groupId}`, studentToken, { name: 'Not allowed' })).status, 403)
  const updateGroup = await request('PUT', `/groups/${groupId}`, leaderToken, {
    name: 'Workflow Study Group Updated',
    subjects: ['Testing', 'Databases'],
  })
  assert.equal(updateGroup.status, 200)
  assert.equal(updateGroup.json.data.name, 'Workflow Study Group Updated')

  const join = await request('POST', `/groups/${groupId}/join`, studentToken)
  assert.equal(join.status, 201)
  assert.equal(join.json.data.role, 'student')
  assert.equal((await request('POST', `/groups/${groupId}/join`, studentToken)).status, 409)
  const seededStudent1Token = (await loginWithOTP('student1@test.com', 'password123')).json.data.token
  assert.equal((await request('POST', '/groups/join', seededStudent1Token, { groupId })).status, 201)
  assert.equal((await request('GET', `/groups/${groupId}/members`, studentToken)).json.data.length, 3)

  const invite = await request('POST', `/groups/${groupId}/invitations`, leaderToken, {
    email: 'student2@test.com',
  })
  assert.equal(invite.status, 201)
  const seededStudentToken = (await loginWithOTP('student2@test.com', 'password123')).json.data.token
  const invitations = await request('GET', '/groups/invitations', seededStudentToken)
  assert.equal(invitations.status, 200)
  assert.equal(invitations.json.data.some((invitation) => String(invitation.group._id) === groupId), true)

  assert.equal((await request('POST', `/groups/${groupId}/invitations/decline`, seededStudentToken)).status, 200)
  assert.equal((await request('GET', '/groups/invitations', seededStudentToken)).json.data.length, 0)
  assert.equal((await request('POST', `/groups/${groupId}/invitations`, leaderToken, {
    email: 'student2@test.com',
  })).status, 201)
  assert.equal((await request('POST', `/groups/${groupId}/join`, seededStudentToken)).status, 409)
  assert.equal((await request('POST', `/groups/${groupId}/invitations/accept`, seededStudentToken)).status, 200)
  const groupDetails = await request('GET', `/groups/${groupId}`, seededStudentToken)
  assert.equal(groupDetails.json.data.group.name, 'Workflow Study Group Updated')
  assert.equal(groupDetails.json.data.members.length, 4)

  assert.equal((await request('DELETE', `/groups/${groupId}`, studentToken)).status, 403)
  assert.equal((await request('DELETE', `/groups/${groupId}/members/${rawUser._id}`, leaderToken)).status, 400)
  assert.equal((await request('POST', `/groups/${groupId}/leave`, leaderToken)).status, 409)
  assert.equal((await request('DELETE', `/groups/${groupId}/members/${studentRegistration.json.data.user.id}`, leaderToken)).status, 200)
  assert.equal((await request('POST', '/groups/leave', seededStudentToken, { groupId })).status, 200)

  assert.equal((await runSeed(testMongoUri)).includes('Seed data'), true)
  assert.equal((await request('GET', '/users/profile', leaderToken)).status, 200)
  assert.equal((await request('DELETE', `/groups/${groupId}`, leaderToken)).status, 200)
  assert.equal((await request('GET', `/groups/${groupId}`, leaderToken)).status, 404)
})
