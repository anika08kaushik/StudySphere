import assert from 'node:assert/strict'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import LoginOTP from '../src/models/LoginOTP.js'
import User from '../src/models/User.js'
import {
  generateOTP,
  hashOTP,
  loginUser,
  safeCompareHashes,
  verifyLoginOTP,
} from '../src/controllers/authController.js'
import {
  buildLoginOTPTemplate,
  resetEmailTransporter,
  setEmailTransporter,
} from '../src/services/emailService.js'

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
  sort() {
    return this
  },
  select() {
    return this
  },
  lean() {
    return Promise.resolve(value)
  },
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject)
  },
})

const withEnv = async (vars, fn) => {
  const previous = {}
  for (const key of Object.keys(vars)) {
    previous[key] = process.env[key]
    if (vars[key] === undefined) delete process.env[key]
    else process.env[key] = vars[key]
  }
  try {
    return await fn()
  } finally {
    for (const key of Object.keys(vars)) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  }
}

test('OTP helpers generate 6-digit codes, hash with HMAC-SHA256, and compare safely', async () => {
  await withEnv({ OTP_SECRET: 'test-otp-secret-value' }, async () => {
    const otp = generateOTP()
    assert.match(otp, /^\d{6}$/)

    const hashA = hashOTP('123456')
    const hashB = hashOTP('123456')
    const hashC = hashOTP('654321')

    assert.equal(hashA.length, 64)
    assert.equal(safeCompareHashes(hashA, hashB), true)
    assert.equal(safeCompareHashes(hashA, hashC), false)
    assert.equal(safeCompareHashes('', hashA), false)
  })
})

test('buildLoginOTPTemplate escapes name and OTP and includes expiry notice', () => {
  const template = buildLoginOTPTemplate({ name: '<b>Anika</b>', otp: '482910' })
  assert.equal(template.subject, 'Your StudySphere login verification code')
  assert.match(template.text, /482910/)
  assert.match(template.text, /5 minutes/)
  assert.match(template.html, /&lt;b&gt;Anika&lt;\/b&gt;/)
  assert.match(template.html, /482910/)
})

test('loginUser: correct password sends OTP email and does not return JWT', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    const passwordHash = await bcrypt.hash('secret123', 10)
    const sentEmails = []
    const createdRecords = []

    setEmailTransporter({
      async sendMail(mail) {
        sentEmails.push(mail)
        return { messageId: 'otp-msg-1' }
      },
    })

    t.mock.method(User, 'findOne', () => createQuery({
      _id: '507f1f77bcf86cd799439011',
      name: 'Anika',
      email: 'anika@university.edu',
      password: passwordHash,
    }))
    t.mock.method(LoginOTP, 'findOne', () => createQuery(null))
    t.mock.method(LoginOTP, 'deleteMany', async () => ({ deletedCount: 0 }))
    t.mock.method(LoginOTP, 'create', async (doc) => {
      const record = { _id: 'otp-rec-1', ...doc }
      createdRecords.push(record)
      return record
    })

    try {
      const req = { body: { email: 'anika@university.edu', password: 'secret123' } }
      const res = createMockResponse()

      await loginUser(req, res)

      assert.equal(res.statusCode, 200)
      assert.equal(res.body.success, true)
      assert.equal(res.body.requiresOTP, true)
      assert.equal(res.body.data.token, undefined)
      assert.equal(res.body.data.email, 'anika@university.edu')
      assert.equal(createdRecords.length, 1)
      assert.equal(sentEmails.length, 1)
      const otpMatch = sentEmails[0].text.match(/\b(\d{6})\b/)
      assert.ok(otpMatch)
      assert.equal(createdRecords[0].otpHash, hashOTP(otpMatch[1]))
      assert.notEqual(createdRecords[0].otpHash, otpMatch[1])
    } finally {
      resetEmailTransporter()
    }
  })
})

test('loginUser: wrong password returns HTTP 401 without sending OTP', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    const passwordHash = await bcrypt.hash('secret123', 10)
    const sentEmails = []

    setEmailTransporter({
      async sendMail(mail) {
        sentEmails.push(mail)
      },
    })

    t.mock.method(User, 'findOne', () => createQuery({
      _id: '507f1f77bcf86cd799439011',
      name: 'Anika',
      email: 'anika@university.edu',
      password: passwordHash,
    }))
    const createOTPMock = t.mock.method(LoginOTP, 'create', async () => {
      throw new Error('Should not create OTP on wrong password')
    })

    try {
      const req = { body: { email: 'anika@university.edu', password: 'wrong-password' } }
      const res = createMockResponse()

      await loginUser(req, res)

      assert.equal(res.statusCode, 401)
      assert.equal(res.body.success, false)
      assert.equal(createOTPMock.mock.callCount(), 0)
      assert.equal(sentEmails.length, 0)
    } finally {
      resetEmailTransporter()
    }
  })
})

test('loginUser: missing OTP_SECRET fails safely without issuing token', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: undefined,
  }, async () => {
    assert.throws(() => hashOTP('123456'), /OTP_SECRET is not configured/)

    const passwordHash = await bcrypt.hash('secret123', 10)
    t.mock.method(User, 'findOne', () => createQuery({
      _id: '507f1f77bcf86cd799439011',
      name: 'Anika',
      email: 'anika@university.edu',
      password: passwordHash,
    }))
    t.mock.method(LoginOTP, 'findOne', () => createQuery(null))
    t.mock.method(LoginOTP, 'deleteMany', async () => ({ deletedCount: 0 }))

    const req = { body: { email: 'anika@university.edu', password: 'secret123' } }
    const res = createMockResponse()

    await loginUser(req, res)

    assert.equal(res.statusCode, 503)
    assert.equal(res.body.success, false)
    assert.equal(res.body.data, undefined)
  })
})

test('loginUser: email delivery failure deletes pending OTP and returns 503', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    const passwordHash = await bcrypt.hash('secret123', 10)
    setEmailTransporter({
      async sendMail() {
        throw new Error('SMTP down')
      },
    })

    t.mock.method(User, 'findOne', () => createQuery({
      _id: '507f1f77bcf86cd799439011',
      name: 'Anika',
      email: 'anika@university.edu',
      password: passwordHash,
    }))
    t.mock.method(LoginOTP, 'findOne', () => createQuery(null))
    t.mock.method(LoginOTP, 'deleteMany', async () => ({ deletedCount: 0 }))
    t.mock.method(LoginOTP, 'create', async (doc) => ({ _id: 'otp-rec-fail', ...doc }))
    const deleteOneMock = t.mock.method(LoginOTP, 'deleteOne', async () => ({ deletedCount: 1 }))

    try {
      const req = { body: { email: 'anika@university.edu', password: 'secret123' } }
      const res = createMockResponse()

      await loginUser(req, res)

      assert.equal(res.statusCode, 503)
      assert.equal(res.body.success, false)
      assert.equal(deleteOneMock.mock.callCount(), 1)
    } finally {
      resetEmailTransporter()
    }
  })
})

test('loginUser: immediate resend within 5s cooldown returns HTTP 429', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    const passwordHash = await bcrypt.hash('secret123', 10)
    t.mock.method(User, 'findOne', () => createQuery({
      _id: '507f1f77bcf86cd799439011',
      name: 'Anika',
      email: 'anika@university.edu',
      password: passwordHash,
    }))
    t.mock.method(LoginOTP, 'findOne', () => createQuery({
      _id: 'recent-otp',
      createdAt: new Date(Date.now() - 2 * 1000),
      expiresAt: new Date(Date.now() + 4 * 60 * 1000),
      consumedAt: null,
    }))
    const createMock = t.mock.method(LoginOTP, 'create', async () => {
      throw new Error('Should not create OTP during cooldown')
    })

    const req = { body: { email: 'anika@university.edu', password: 'secret123' } }
    const res = createMockResponse()

    await loginUser(req, res)

    assert.equal(res.statusCode, 429)
    assert.equal(res.body.success, false)
    assert.equal(createMock.mock.callCount(), 0)
  })
})

test('loginUser: resend after 5s cooldown sends a new OTP', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    const passwordHash = await bcrypt.hash('secret123', 10)
    const sentEmails = []

    setEmailTransporter({
      async sendMail(mail) {
        sentEmails.push(mail)
        return { messageId: 'otp-resend-1' }
      },
    })

    t.mock.method(User, 'findOne', () => createQuery({
      _id: '507f1f77bcf86cd799439011',
      name: 'Anika',
      email: 'anika@university.edu',
      password: passwordHash,
    }))
    t.mock.method(LoginOTP, 'findOne', () => createQuery({
      _id: 'older-otp',
      createdAt: new Date(Date.now() - 6 * 1000),
      expiresAt: new Date(Date.now() + 4 * 60 * 1000),
      consumedAt: null,
    }))
    t.mock.method(LoginOTP, 'deleteMany', async () => ({ deletedCount: 1 }))
    const createMock = t.mock.method(LoginOTP, 'create', async (doc) => ({ _id: 'otp-new', ...doc }))

    try {
      const req = { body: { email: 'anika@university.edu', password: 'secret123' } }
      const res = createMockResponse()

      await loginUser(req, res)

      assert.equal(res.statusCode, 200)
      assert.equal(res.body.requiresOTP, true)
      assert.equal(createMock.mock.callCount(), 1)
      assert.equal(sentEmails.length, 1)
    } finally {
      resetEmailTransporter()
    }
  })
})

test('verifyLoginOTP: correct OTP atomically consumes record and issues JWT', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    const userId = '507f1f77bcf86cd799439011'
    const otp = '654321'
    const otpHash = hashOTP(otp)

    t.mock.method(User, 'findOne', () => createQuery({
      _id: userId,
      name: 'Anika',
      email: 'anika@university.edu',
      department: 'CS',
      semester: 6,
      skills: ['Node'],
      bio: 'Student',
      profilePhoto: null,
    }))
    t.mock.method(LoginOTP, 'findOne', () => createQuery({
      _id: 'otp-rec-valid',
      user: userId,
      otpHash,
      attempts: 0,
      maxAttempts: 5,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    }))
    const consumeMock = t.mock.method(LoginOTP, 'findOneAndUpdate', async () => ({
      _id: 'otp-rec-valid',
      consumedAt: new Date(),
    }))

    const req = { body: { email: 'anika@university.edu', otp } }
    const res = createMockResponse()

    await verifyLoginOTP(req, res)

    assert.equal(res.statusCode, 200)
    assert.equal(res.body.success, true)
    assert.equal(consumeMock.mock.callCount(), 1)
    assert.ok(res.body.data.token)
    const decoded = jwt.verify(res.body.data.token, 'test-jwt-secret')
    assert.equal(decoded.userId, userId)
  })
})

test('verifyLoginOTP: incorrect OTP returns 401 and increments attempts', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    const userId = '507f1f77bcf86cd799439011'
    const updateCalls = []

    t.mock.method(User, 'findOne', () => createQuery({
      _id: userId,
      name: 'Anika',
      email: 'anika@university.edu',
    }))
    t.mock.method(LoginOTP, 'findOne', () => createQuery({
      _id: 'otp-rec-wrong',
      user: userId,
      otpHash: hashOTP('111111'),
      attempts: 0,
      maxAttempts: 5,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    }))
    t.mock.method(LoginOTP, 'updateOne', async (filter, update) => {
      updateCalls.push({ filter, update })
      return { modifiedCount: 1 }
    })

    const req = { body: { email: 'anika@university.edu', otp: '999999' } }
    const res = createMockResponse()

    await verifyLoginOTP(req, res)

    assert.equal(res.statusCode, 401)
    assert.equal(res.body.success, false)
    assert.equal(res.body.message, 'Incorrect verification code')
    assert.equal(updateCalls.length, 1)
    assert.deepEqual(updateCalls[0].update, { $inc: { attempts: 1 } })
  })
})

test('verifyLoginOTP: expired OTP returns HTTP 401', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    t.mock.method(User, 'findOne', () => createQuery({
      _id: '507f1f77bcf86cd799439011',
      email: 'anika@university.edu',
    }))
    // Query filters expiresAt > now, so an expired record yields null
    t.mock.method(LoginOTP, 'findOne', () => createQuery(null))

    const req = { body: { email: 'anika@university.edu', otp: '123456' } }
    const res = createMockResponse()

    await verifyLoginOTP(req, res)

    assert.equal(res.statusCode, 401)
    assert.equal(res.body.success, false)
    assert.equal(res.body.data, undefined)
  })
})

test('verifyLoginOTP: OTP with 5 failed attempts cannot be used even with correct code', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    const otp = '246810'
    t.mock.method(User, 'findOne', () => createQuery({
      _id: '507f1f77bcf86cd799439011',
      email: 'anika@university.edu',
    }))
    t.mock.method(LoginOTP, 'findOne', () => createQuery({
      _id: 'otp-rec-locked',
      otpHash: hashOTP(otp),
      attempts: 5,
      maxAttempts: 5,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    }))
    const consumeMock = t.mock.method(LoginOTP, 'findOneAndUpdate', async () => {
      throw new Error('Should not consume locked OTP')
    })

    const req = { body: { email: 'anika@university.edu', otp } }
    const res = createMockResponse()

    await verifyLoginOTP(req, res)

    assert.equal(res.statusCode, 401)
    assert.equal(res.body.success, false)
    assert.equal(consumeMock.mock.callCount(), 0)
  })
})

test('verifyLoginOTP: reused / concurrently consumed OTP returns HTTP 401', async (t) => {
  await withEnv({
    JWT_SECRET: 'test-jwt-secret',
    OTP_SECRET: 'test-otp-secret',
  }, async () => {
    const otp = '135790'
    t.mock.method(User, 'findOne', () => createQuery({
      _id: '507f1f77bcf86cd799439011',
      email: 'anika@university.edu',
    }))
    t.mock.method(LoginOTP, 'findOne', () => createQuery({
      _id: 'otp-rec-race',
      otpHash: hashOTP(otp),
      attempts: 0,
      maxAttempts: 5,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    }))
    // Simulate atomic update finding the OTP was already consumed
    t.mock.method(LoginOTP, 'findOneAndUpdate', async () => null)

    const req = { body: { email: 'anika@university.edu', otp } }
    const res = createMockResponse()

    await verifyLoginOTP(req, res)

    assert.equal(res.statusCode, 401)
    assert.equal(res.body.success, false)
    assert.equal(res.body.data, undefined)
  })
})
