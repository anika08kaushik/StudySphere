import assert from 'node:assert/strict'
import test from 'node:test'
import {
  startMember2TestServer,
  testFixtureModels,
} from './helpers/member2TestServer.js'

test('notification, authorization, populated analytics, and admin checklist uses isolated fixtures', {
  skip: process.env.TEST_MONGO_URI
    ? false
    : 'Set TEST_MONGO_URI to a local MongoDB URI with the studysphere_test database',
}, async (t) => {
  const fixture = await startMember2TestServer('final-checklist')
  t.after(() => fixture.close())

  await t.test('notifications list, mark-read, and read-all persist', async () => {
    const first = await testFixtureModels.Notification.create({
      recipient: fixture.users.student._id,
      sender: fixture.users.leader._id,
      groupId: fixture.group._id,
      type: 'mention',
      title: 'First fixture notice',
      message: 'Please check the message',
    })
    const second = await testFixtureModels.Notification.create({
      recipient: fixture.users.student._id,
      sender: fixture.users.leader._id,
      groupId: fixture.group._id,
      type: 'task',
      title: 'Second fixture notice',
      message: 'A task was assigned',
    })

    const listed = await fixture.api('/notifications', {}, fixture.tokens.student)
    assert.equal(listed.status, 200)
    assert.ok(listed.data.data.some((notification) => notification._id === String(first._id)))
    assert.ok(listed.data.data.some((notification) => notification._id === String(second._id)))

    assert.equal((await fixture.api(`/notifications/${first._id}/read`, {
      method: 'PATCH',
    }, fixture.tokens.student)).status, 200)
    assert.equal((await fixture.api('/notifications/read-all', {
      method: 'PATCH',
    }, fixture.tokens.student)).status, 200)
    assert.equal(
      await testFixtureModels.Notification.countDocuments({
        recipient: fixture.users.student._id,
        read: false,
      }),
      0,
    )
  })

  await t.test('private group access and admin authorization are enforced', async () => {
    const outsiderToken = fixture.tokens.otherMember
    const outsiderSocket = fixture.connectSocket('otherMember')
    t.after(() => outsiderSocket.disconnect())
    await new Promise((resolve, reject) => {
      outsiderSocket.once('connect', resolve)
      outsiderSocket.once('connect_error', reject)
    })

    const joinError = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for group access rejection')), 4000)
      outsiderSocket.once('chat:error', (error) => {
        clearTimeout(timer)
        resolve(error)
      })
    })
    outsiderSocket.emit('group:join', fixture.groupId)
    assert.match((await joinError).message, /not an active member/)

    assert.equal((await fixture.api('/admin/users', {}, fixture.tokens.student)).status, 403)
    const adminUsers = await fixture.api('/admin/users', {}, fixture.tokens.leader)
    assert.equal(adminUsers.status, 200)
    assert.equal(adminUsers.data.data.pagination.total, 3)
    assert.ok(adminUsers.data.data.users.some((user) => user.role === 'admin'))
  })

  await t.test('populated tasks and focus sessions appear in personal and group analytics', async () => {
    const now = new Date()
    await testFixtureModels.Task.create({
      title: 'Analytics fixture task',
      subject: 'Testing',
      groupId: fixture.group._id,
      createdBy: fixture.users.leader._id,
      assignedTo: fixture.users.student._id,
      status: 'COMPLETED',
      completedAt: now,
      completedBy: fixture.users.student._id,
    })
    await testFixtureModels.FocusSession.create({
      user: fixture.users.student._id,
      groupId: fixture.group._id,
      subject: 'Testing',
      startTime: new Date(now.getTime() - 1800 * 1000),
      endTime: now,
      duration: 1800,
      status: 'COMPLETED',
      sessionType: 'FOCUS',
    })

    const personal = await fixture.api('/analytics/personal?range=7d', {}, fixture.tokens.student)
    assert.equal(personal.status, 200)
    assert.ok(personal.data.data.focus.totalHours > 0)
    assert.ok(personal.data.data.tasks.total >= 1)

    const group = await fixture.api(`/analytics/group/${fixture.groupId}?range=7d`, {}, fixture.tokens.leader)
    assert.equal(group.status, 200)
    assert.equal(group.data.data.group.name, 'Member 2 Test Group')
    assert.ok(group.data.data.focus.totalHours > 0)
    assert.ok(group.data.data.tasks.total >= 1)
    assert.equal(group.data.data.participants.activeCount, 2)
  })
})
