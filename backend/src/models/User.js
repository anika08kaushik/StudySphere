import mongoose from 'mongoose'

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        'Please enter a valid email address',
      ],
    },

    password: {
      type: String,
      required: true,
      select: false,
    },

    role: {
      type: String,
      enum: ['student', 'admin'],
      default: 'student',
    },

    department: String,
    semester: Number,
    skills: [String],
    bio: String,
    profilePhoto: String,
    messageBubbleColor: {
      type: String,
      enum: ['#EDE5FA', '#E5F2E8', '#E5EFF9', '#F9E7EF', '#FBF0D9'],
      default: '#EDE5FA',
    },
  },
  { timestamps: true },
)

export default mongoose.model('User', userSchema)
