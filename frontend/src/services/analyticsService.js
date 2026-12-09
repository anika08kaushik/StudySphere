import api from './api'

const analyticsService = {
  getPersonalAnalytics: (range = '7d') =>
    api.get('/analytics/personal', { params: { range } }),
  getGroupAnalytics: (groupId, range = '7d') =>
    api.get(`/analytics/group/${groupId}`, { params: { range } }),
  getSubjectAnalytics: (range = '7d') =>
    api.get('/analytics/subjects', { params: { range } }),
  getWeeklyAnalytics: (weekStart, groupId) =>
    api.get('/analytics/weekly', {
      params: {
        ...(weekStart ? { weekStart } : {}),
        ...(groupId ? { groupId } : {}),
      },
    }),
}

export default analyticsService
