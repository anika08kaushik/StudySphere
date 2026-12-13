import assert from 'node:assert/strict'
import test from 'node:test'
import mongoose from 'mongoose'
import * as Y from 'yjs'
import Note from '../src/models/Note.js'
import {
  getCollaboratorColor,
  isValidAwarenessUpdate,
  isEditableTextFile,
  isValidYjsState,
  mergeDocumentState,
  withDocumentLock,
} from '../src/services/collaborativeDocumentService.js'

test('new note versions allow empty content', async () => {
  const note = new Note({
    groupId: new mongoose.Types.ObjectId(),
    title: 'Untitled Study Note',
    versions: [{
      version: 'v1.0',
      title: 'Untitled Study Note',
      content: '',
    }],
  })

  await assert.doesNotReject(note.validate())
})

test('collaborative document state merges concurrent edits from the same base', () => {
  const base = mergeDocumentState(null, null, 'abc')
  const firstEditor = new Y.Doc()
  const secondEditor = new Y.Doc()
  Y.applyUpdate(firstEditor, base.state)
  Y.applyUpdate(secondEditor, base.state)
  firstEditor.getText('content').insert(1, 'X')
  secondEditor.getText('content').insert(2, 'Y')

  const afterFirstSave = mergeDocumentState(
    base.state,
    Buffer.from(Y.encodeStateAsUpdate(firstEditor)).toString('base64')
  )
  const afterSecondSave = mergeDocumentState(
    afterFirstSave.state,
    Buffer.from(Y.encodeStateAsUpdate(secondEditor)).toString('base64')
  )

  assert.equal(afterSecondSave.content.includes('X'), true)
  assert.equal(afterSecondSave.content.includes('Y'), true)
  assert.equal(afterSecondSave.content.replace(/[XY]/g, ''), 'abc')
  firstEditor.destroy()
  secondEditor.destroy()
})

test('only plain-text and Markdown resources can be edited collaboratively', () => {
  assert.equal(isEditableTextFile({ name: 'study.txt', mimeType: 'text/plain' }), true)
  assert.equal(isEditableTextFile({ name: 'study.md', mimeType: 'text/plain' }), true)
  assert.equal(isEditableTextFile({ name: 'data.csv', mimeType: 'text/plain' }), false)
  assert.equal(isEditableTextFile({ name: 'scan.pdf', mimeType: 'application/pdf' }), false)
  assert.equal(isEditableTextFile({ name: 'slides.docx', mimeType: 'application/octet-stream' }), false)
})

test('collaborative document saves for the same file are serialized', async () => {
  const operations = []
  await Promise.all([
    withDocumentLock('file:shared', async () => {
      operations.push('first:start')
      await new Promise((resolve) => setTimeout(resolve, 10))
      operations.push('first:end')
    }),
    withDocumentLock('file:shared', async () => {
      operations.push('second:start')
      operations.push('second:end')
    }),
  ])

  assert.deepEqual(operations, ['first:start', 'first:end', 'second:start', 'second:end'])
})

test('Yjs state validation rejects malformed payloads', () => {
  const state = mergeDocumentState(null, null, 'valid').state.toString('base64')
  assert.equal(isValidYjsState(state), true)
  assert.equal(isValidYjsState('not-base64'), false)
})

test('collaborator colors are valid and avoid active colors', () => {
  const firstColor = getCollaboratorColor('member-one')
  const secondColor = getCollaboratorColor('member-two', [firstColor])

  assert.match(firstColor, /^#[0-9a-f]{6}$/i)
  assert.match(secondColor, /^#[0-9a-f]{6}$/i)
  assert.notEqual(secondColor, firstColor)
})

test('awareness relay accepts bounded base64 updates only', () => {
  assert.equal(isValidAwarenessUpdate('AQID'), true)
  assert.equal(isValidAwarenessUpdate('not-base64'), false)
  assert.equal(isValidAwarenessUpdate('A'.repeat(64 * 1024 + 4)), false)
})
