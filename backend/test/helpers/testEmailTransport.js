import { writeFile } from 'node:fs/promises'
import { setEmailTransporter } from '../../src/services/emailService.js'

setEmailTransporter({
  sendMail: async ({ text }) => {
    const otp = text?.match(/verification code is:\s*(\d{6})/i)?.[1]
    if (otp && process.env.TEST_EMAIL_CAPTURE_PATH) {
      await writeFile(process.env.TEST_EMAIL_CAPTURE_PATH, otp, { mode: 0o600 })
    }
    return { messageId: 'test-email' }
  },
})
