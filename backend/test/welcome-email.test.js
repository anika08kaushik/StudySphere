import assert from 'node:assert/strict'
import test from 'node:test'
import User from '../src/models/User.js'
import { registerUser } from '../src/controllers/authController.js'
import {
  buildWelcomeEmailTemplate,
  resetEmailTransporter,
  sendEmail,
  sendWelcomeEmail,
  setEmailTransporter,
} from '../src/services/emailService.js'

const createMockResponse = () => {
  const res = {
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
  }
  return res
}

test('buildWelcomeEmailTemplate builds StudySphere welcome email and escapes HTML', () => {
  const previousClientUrl = process.env.CLIENT_URL
  process.env.CLIENT_URL = 'http://localhost:5173/'

  try {
    const template = buildWelcomeEmailTemplate({ name: '<script>Anika</script>' })
    assert.equal(template.subject, 'Welcome to StudySphere!')
    assert.match(template.text, /Hi <script>Anika<\/script>,/)
    assert.match(template.text, /http:\/\/localhost:5173\/login/)
    assert.match(template.html, /&lt;script&gt;Anika&lt;\/script&gt;/)
    assert.doesNotMatch(template.html, /<script>Anika<\/script>/)
  } finally {
    if (previousClientUrl === undefined) delete process.env.CLIENT_URL
    else process.env.CLIENT_URL = previousClientUrl
  }
})

test('sendEmail throws when SMTP credentials are missing', async () => {
  const prevUser = process.env.EMAIL_USER
  const prevPass = process.env.EMAIL_PASS
  delete process.env.EMAIL_USER
  delete process.env.EMAIL_PASS
  resetEmailTransporter()

  try {
    await assert.rejects(
      () => sendEmail({ to: 'student@example.edu', subject: 'Test', text: 'Hello' }),
      /Email service is not configured/,
    )
  } finally {
    if (prevUser !== undefined) process.env.EMAIL_USER = prevUser
    if (prevPass !== undefined) process.env.EMAIL_PASS = prevPass
    resetEmailTransporter()
  }
})

test('sendWelcomeEmail catches transport errors and returns sent: false', async () => {
  setEmailTransporter({
    async sendMail() {
      throw new Error('SMTP connection refused')
    },
  })

  try {
    const result = await sendWelcomeEmail({ to: 'student@example.edu', name: 'Riya' })
    assert.equal(result.sent, false)
    assert.equal(result.error, 'SMTP connection refused')
  } finally {
    resetEmailTransporter()
  }
})

test('registerUser sends welcome email after creating user and returns 201', async (t) => {
  const prevJwtSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-jwt-secret-for-welcome-email'

  const sentMessages = []
  setEmailTransporter({
    async sendMail(mailOptions) {
      sentMessages.push(mailOptions)
      return { messageId: 'mock-msg-123' }
    },
  })

  t.mock.method(User, 'findOne', async () => null)
  const createMock = t.mock.method(User, 'create', async (doc) => ({
    _id: '507f1f77bcf86cd799439011',
    ...doc,
  }))

  try {
    const req = {
      body: {
        name: '  Anika Kaushik  ',
        email: '  ANIKA@University.EDU ',
        password: 'password123',
        department: 'CS',
        semester: 6,
      },
    }
    const res = createMockResponse()

    await registerUser(req, res)

    assert.equal(res.statusCode, 201)
    assert.equal(res.body.success, true)
    assert.equal(res.body.data.welcomeEmailSent, true)
    assert.ok(res.body.data.token)
    assert.equal(createMock.mock.callCount(), 1)
    assert.equal(sentMessages.length, 1)
    assert.equal(sentMessages[0].to, 'anika@university.edu')
    assert.equal(sentMessages[0].subject, 'Welcome to StudySphere!')
  } finally {
    resetEmailTransporter()
    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = prevJwtSecret
  }
})

test('registerUser does not fail or trigger duplicate retries if welcome email fails', async (t) => {
  const prevJwtSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-jwt-secret-for-welcome-email'

  setEmailTransporter({
    async sendMail() {
      throw new Error('Temporary SMTP failure')
    },
  })

  t.mock.method(User, 'findOne', async () => null)
  const createMock = t.mock.method(User, 'create', async (doc) => ({
    _id: '507f1f77bcf86cd799439012',
    ...doc,
  }))

  try {
    const req = {
      body: {
        name: 'Kabir',
        email: 'kabir@university.edu',
        password: 'password123',
      },
    }
    const res = createMockResponse()

    await registerUser(req, res)

    assert.equal(res.statusCode, 201)
    assert.equal(res.body.success, true)
    assert.equal(res.body.data.welcomeEmailSent, false)
    assert.ok(res.body.data.token)
    assert.equal(createMock.mock.callCount(), 1)
  } finally {
    resetEmailTransporter()
    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = prevJwtSecret
  }
})

test('registerUser returns 409 and does not send welcome email on duplicate email', async (t) => {
  const sentMessages = []
  setEmailTransporter({
    async sendMail(mailOptions) {
      sentMessages.push(mailOptions)
      return { messageId: 'should-not-send' }
    },
  })

  t.mock.method(User, 'findOne', async () => ({ _id: 'existing-id' }))
  const createMock = t.mock.method(User, 'create', async () => {
    throw new Error('Should not create duplicate user')
  })

  try {
    const req = {
      body: {
        name: 'Anika',
        email: 'anika@university.edu',
        password: 'password123',
      },
    }
    const res = createMockResponse()

    await registerUser(req, res)

    assert.equal(res.statusCode, 409)
    assert.equal(res.body.success, false)
    assert.equal(createMock.mock.callCount(), 0)
    assert.equal(sentMessages.length, 0)
  } finally {
    resetEmailTransporter()
  }
})
