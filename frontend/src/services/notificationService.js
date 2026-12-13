import api from './api'

const notificationService = {
  getNotifications: () => api.get('/notifications'),
  markAsRead: (id) => api.patch(`/notifications/${id}/read`),
  markAsUnread: (id) => api.patch(`/notifications/${id}/unread`),
  markAllAsRead: () => api.patch('/notifications/read-all'),
}

export default notificationService
