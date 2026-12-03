import 'dotenv/config'
import mongoose from 'mongoose'
import connectDatabase from '../config/db.js'
import User from '../models/User.js'

const email = process.argv[2]?.trim().toLowerCase()

const promoteAdmin = async () => {
  if (!email || !email.includes('@')) {
    throw new Error(
      'Usage: node src/scripts/promoteAdmin.js <registered-email>',
    )
  }

  await connectDatabase()

  const user = await User.findOne({ email })

  if (!user) {
    throw new Error(
      `No registered user found with email: ${email}`,
    )
  }

  user.role = 'admin'
  await user.save()

  console.log(`Successfully promoted ${user.email} to admin`)
}

try {
  await promoteAdmin()
} catch (error) {
  console.error('Admin promotion failed:', error.message)
  process.exitCode = 1
} finally {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect()
  }
}
