import api from './api'

const authService = {
  login: (email, password) =>
    api.post('/auth/login', { email, password }),

  verifyOTP: (email, otp) =>
    api.post('/auth/verify-otp', { email, otp }),

  register: (data) =>
    api.post('/auth/register', data),

  getProfile: () =>
    api.get('/users/profile'),

  updateProfile: (data) =>
    api.put('/users/profile', data),
}

export default authService
