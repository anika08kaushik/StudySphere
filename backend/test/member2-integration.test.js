import assert from 'node:assert/strict'
import test from 'node:test'
import {
  startMember2TestServer,
  testFixtureModels,
} from './helpers/member2TestServer.js'

test('Member 2 REST collaboration flows use isolated MongoDB fixtures', {
  skip: process.env.TEST_MONGO_URI
    ? false
    : 'Set TEST_MONGO_URI to a local MongoDB URI with the studysphere_test database',
}, async (t) => {
  const fixture = await startMember2TestServer('member2-integration')
  t.after(() => fixture.close())

  await t.test('chat create, list, edit, pin, react, and delete persist', async () => {
    const created = await fixture.api(`/groups/${fixture.groupId}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        content: 'Isolated collaboration message',
        attachments: [{ name: 'fixture.pdf', url: 'https://example.test/fixture.pdf', fileType: 'pdf', size: 12 }],
      }),
    })
    assert.equal(created.status, 201)
    const messageId = created.data.data._id

    const listed = await fixture.api(`/groups/${fixture.groupId}/messages`)
    assert.equal(listed.status, 200)
    assert.ok(listed.data.data.some((message) => message._id === messageId))

    const edited = await fixture.api(`/messages/${messageId}`, {
      method: 'PUT',
      body: JSON.stringify({ content: 'Edited isolated message' }),
    })
    assert.equal(edited.status, 200)
    assert.equal(edited.data.data.content, 'Edited isolated message')
    assert.equal(edited.data.data.isEdited, true)

    const pinned = await fixture.api(`/messages/${messageId}/pin`, { method: 'PATCH' })
    assert.equal(pinned.status, 200)
    assert.equal(pinned.data.data.pinned, true)

    const reacted = await fixture.api(`/messages/${messageId}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji: '🔥' }),
    })
    assert.equal(reacted.status, 200)
    assert.equal(reacted.data.data[0].emoji, '🔥')

    const deleted = await fixture.api(`/messages/${messageId}`, { method: 'DELETE' })
    assert.equal(deleted.status, 200)
    assert.equal(
      await testFixtureModels.Message.exists({ _id: messageId }),
      null,
    )
  })

  await t.test('blank note creation, edits, versions, and comments persist', async () => {
    const created = await fixture.api(`/groups/${fixture.groupId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ title: 'Blank fixture note', content: '' }),
    })
    assert.equal(created.status, 201)
    const noteId = created.data.data._id
    assert.equal(created.data.data.content, '')

    const updated = await fixture.api(`/notes/${noteId}`, {
      method: 'PUT',
      body: JSON.stringify({ title: 'Updated fixture note', content: 'Persisted note content' }),
    })
    assert.equal(updated.status, 200)
    assert.equal(updated.data.data.content, 'Persisted note content')

    const version = await fixture.api(`/notes/${noteId}/versions`, {
      method: 'POST',
      body: JSON.stringify({ summary: 'Fixture checkpoint' }),
    })
    assert.equal(version.status, 201)
    assert.ok(version.data.data.version)

    const comment = await fixture.api(`/notes/${noteId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content: 'Review the persisted note', section: 'Introduction' }),
    }, fixture.tokens.student)
    assert.equal(comment.status, 201)
    assert.equal(comment.data.data.content, 'Review the persisted note')

    const reloaded = await fixture.api(`/notes/${noteId}`)
    assert.equal(reloaded.status, 200)
    assert.equal(reloaded.data.data.title, 'Updated fixture note')
    assert.equal(reloaded.data.data.content, 'Persisted note content')
    assert.equal(reloaded.data.data.comments.length, 1)
  })
})
