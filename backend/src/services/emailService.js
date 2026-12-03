import nodemailer from 'nodemailer'

let cachedTransporter = null
let customTransporter = null

/**
 * Escapes HTML special characters in dynamic template values.
 */
const escapeHtml = (value = '') =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

/**
 * Returns true when SMTP credentials are configured in environment variables.
 */
export const isEmailConfigured = () =>
  Boolean(process.env.EMAIL_USER?.trim() && process.env.EMAIL_PASS?.trim())

/**
 * Overrides the Nodemailer transporter (primarily for testing).
 */
export const setEmailTransporter = (transporter) => {
  customTransporter = transporter || null
}

/**
 * Clears any cached or overridden Nodemailer transporter.
 */
export const resetEmailTransporter = () => {
  cachedTransporter = null
  customTransporter = null
}

/**
 * Returns a configured Nodemailer transporter for Gmail SMTP.
 */
export const getTransporter = () => {
  if (customTransporter) {
    return customTransporter
  }

  if (!isEmailConfigured()) {
    throw new Error('Email service is not configured (EMAIL_USER and EMAIL_PASS are required)')
  }

  if (!cachedTransporter) {
    const port = Number(process.env.EMAIL_PORT || 587)
    const secure = process.env.EMAIL_SECURE === 'true' || port === 465

    cachedTransporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST?.trim() || 'smtp.gmail.com',
      port,
      secure,
      auth: {
        user: process.env.EMAIL_USER.trim(),
        pass: process.env.EMAIL_PASS.trim(),
      },
    })
  }

  return cachedTransporter
}

/**
 * Sends an email using the configured Nodemailer transporter.
 * Throws if email credentials are missing or transport fails.
 */
export const sendEmail = async ({ to, subject, text, html }) => {
  if (!to || !subject || (!text && !html)) {
    throw new Error('Recipient, subject, and email body (text or html) are required')
  }

  const transporter = getTransporter()
  const defaultFrom = process.env.EMAIL_USER?.trim()
    ? `StudySphere <${process.env.EMAIL_USER.trim()}>`
    : 'StudySphere <no-reply@studysphere.local>'

  const info = await transporter.sendMail({
    from: process.env.EMAIL_FROM?.trim() || defaultFrom,
    to: String(to).trim(),
    subject,
    ...(text ? { text } : {}),
    ...(html ? { html } : {}),
  })

  return {
    sent: true,
    messageId: info?.messageId || null,
  }
}

/**
 * Builds the StudySphere welcome email subject, plain text, and HTML body.
 */
export const buildWelcomeEmailTemplate = ({ name }) => {
  const displayName = String(name || 'Student').trim() || 'Student'
  const safeName = escapeHtml(displayName)
  const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, '')
  const loginUrl = `${clientUrl}/login`
  const safeLoginUrl = escapeHtml(loginUrl)

  const subject = 'Welcome to StudySphere!'

  const text = [
    `Hi ${displayName},`,
    '',
    'Welcome to StudySphere! Your student account has been created.',
    'You can now join study groups, collaborate in real-time chat and shared notes, manage tasks, and join focus rooms.',
    '',
    `Sign in here: ${loginUrl}`,
    '',
    'Happy studying,',
    'The StudySphere Team',
  ].join('\n')

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; background-color: #F8F5FF; color: #271C38;">
      <div style="background-color: #FFFFFF; border: 1px solid #E8E0F2; border-radius: 16px; padding: 32px;">
        <div style="display: inline-block; background-color: #7A58C1; color: #FFFFFF; font-weight: 800; font-size: 16px; padding: 10px 14px; border-radius: 12px; margin-bottom: 20px;">
          SS
        </div>
        <h1 style="margin: 0 0 12px; font-size: 22px; color: #493A63;">Welcome to StudySphere, ${safeName}!</h1>
        <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.6; color: #493A63;">
          Your account is ready. Jump into StudySphere to collaborate with classmates through group chat, shared notes, task boards, and 3D focus rooms.
        </p>
        <div style="margin: 24px 0;">
          <a href="${safeLoginUrl}" style="display: inline-block; background-color: #7A58C1; color: #FFFFFF; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 22px; border-radius: 10px;">
            Go to StudySphere
          </a>
        </div>
        <p style="margin: 0; font-size: 12px; color: #776B88;">
          If you did not create this account, you can safely ignore this email.
        </p>
      </div>
    </div>
  `.trim()

  return { subject, text, html }
}

/**
 * Sends a welcome email to a newly registered user without throwing on delivery failure.
 */
export const sendWelcomeEmail = async ({ to, name }) => {
  try {
    const template = buildWelcomeEmailTemplate({ name })
    return await sendEmail({
      to,
      subject: template.subject,
      text: template.text,
      html: template.html,
    })
  } catch (error) {
    console.warn('Welcome email delivery skipped/failed:', error.message)
    return {
      sent: false,
      messageId: null,
      error: error.message,
    }
  }
}

/**
 * Builds the email OTP template for login verification.
 */
export const buildLoginOTPTemplate = ({ name, otp }) => {
  const displayName = String(name || 'Student').trim() || 'Student'
  const safeName = escapeHtml(displayName)
  const safeOTP = escapeHtml(otp)

  return {
    subject: 'Your StudySphere login verification code',
    text: [
      `Hi ${displayName},`,
      '',
      `Your StudySphere login verification code is: ${otp}`,
      '',
      'This code expires in 5 minutes.',
      'Do not share this code with anyone.',
      '',
      'The StudySphere Team',
    ].join('\n'),
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: auto; padding: 28px; background: #F8F5FF; color: #493A63;">
        <div style="background: white; padding: 30px; border-radius: 14px; text-align: center;">
          <h2>StudySphere Login Verification</h2>
          <p>Hello ${safeName},</p>
          <p>Use this code to complete your login:</p>
          <div style="font-size: 32px; font-weight: bold; letter-spacing: 8px; padding: 20px; background: #F0E9FF; border-radius: 10px;">
            ${safeOTP}
          </div>
          <p>This code expires in 5 minutes.</p>
          <p>Do not share this code with anyone.</p>
        </div>
      </div>
    `.trim(),
  }
}

/**
 * Sends a login OTP email. Deliberately throws on delivery failure.
 */
export const sendLoginOTPEmail = async ({ to, name, otp }) => {
  const template = buildLoginOTPTemplate({ name, otp })

  return sendEmail({
    to,
    subject: template.subject,
    text: template.text,
    html: template.html,
  })
}
