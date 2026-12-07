import {
  applyAwarenessUpdate,
  Awareness,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness'
import { decodeYjsUpdate, encodeYjsUpdate } from './collaborativeDocument'

const PROVIDER_EVENTS = {
  note: {
    update: 'note:awareness',
    updateBroadcast: 'note:awareness_update',
    syncRequest: 'note:awareness_sync_request',
    remove: 'note:awareness_remove',
    idField: 'noteId',
  },
  resource: {
    update: 'resource-doc:awareness',
    updateBroadcast: 'resource-doc:awareness_update',
    syncRequest: 'resource-doc:awareness_sync_request',
    remove: 'resource-doc:awareness_remove',
    idField: 'fileId',
  },
}

export default class SocketAwarenessProvider {
  constructor({ socket, ydoc, documentId, type, user }) {
    this.socket = socket
    this.ydoc = ydoc
    this.documentId = String(documentId)
    this.events = PROVIDER_EVENTS[type]
    this.awareness = new Awareness(ydoc)

    this.handleAwarenessUpdate = ({ added, updated, removed }, origin) => {
      if (origin === this) return
      const clientIds = [...new Set([...added, ...updated, ...removed])]
      if (clientIds.length === 0) return
      this.sendAwareness(clientIds)
    }

    this.handleRemoteAwareness = ({ [this.events.idField]: documentId, update }) => {
      if (String(documentId) !== this.documentId || typeof update !== 'string') return
      applyAwarenessUpdate(this.awareness, decodeYjsUpdate(update), this)
    }

    this.handleSyncRequest = ({ [this.events.idField]: documentId }) => {
      if (String(documentId) === this.documentId) this.syncLocalState()
    }

    this.handleConnect = () => {
      this.syncLocalState()
    }

    this.handleRemove = ({ [this.events.idField]: documentId, clientIds }) => {
      if (String(documentId) !== this.documentId || !Array.isArray(clientIds)) return
      const validClientIds = clientIds.filter(Number.isInteger)
      if (validClientIds.length > 0) {
        removeAwarenessStates(this.awareness, validClientIds, this)
      }
    }
    this.awareness.on('update', this.handleAwarenessUpdate)
    this.awareness.setLocalStateField('user', user)
    socket.on(this.events.updateBroadcast, this.handleRemoteAwareness)
    socket.on(this.events.syncRequest, this.handleSyncRequest)
    socket.on(this.events.remove, this.handleRemove)
    socket.on('connect', this.handleConnect)
  }

  sendAwareness(clientIds) {
    this.socket.emit(this.events.update, {
      [this.events.idField]: this.documentId,
      clientId: this.ydoc.clientID,
      update: encodeYjsUpdate(encodeAwarenessUpdate(this.awareness, clientIds)),
    })
  }

  syncLocalState() {
    if (this.awareness.getLocalState()) {
      this.sendAwareness([this.ydoc.clientID])
    }
  }

  updateUser(user) {
    this.awareness.setLocalStateField('user', user)
  }

  destroy() {
    if (this.awareness.getLocalState()) {
      this.awareness.setLocalState(null)
    }
    this.socket.off(this.events.updateBroadcast, this.handleRemoteAwareness)
    this.socket.off(this.events.syncRequest, this.handleSyncRequest)
    this.socket.off(this.events.remove, this.handleRemove)
    this.socket.off('connect', this.handleConnect)
    this.awareness.off('update', this.handleAwarenessUpdate)
    this.awareness.destroy()
  }
}
