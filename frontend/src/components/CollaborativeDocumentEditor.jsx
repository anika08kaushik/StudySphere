import { useEffect, useRef, useState } from 'react'
import * as Y from 'yjs'
import CollaborativeRichTextEditor from './CollaborativeRichTextEditor'
import { useAuth } from '../hooks/useAuth'
import fileService from '../services/fileService'
import socket, {
  connectSocket,
  joinResourceDocument,
  leaveResourceDocument,
  sendResourceDocumentUpdate,
} from '../services/socket'
import SocketAwarenessProvider from '../services/socketAwarenessProvider'
import {
  decodeYjsUpdate,
  encodeYjsUpdate,
} from '../services/collaborativeDocument'
import {
  seedRichTextDocument,
  serializeRichTextYDoc,
} from '../services/tiptapDocument'

export default function CollaborativeDocumentEditor({ file, groupId, onClose }) {
  const { user } = useAuth()
  const [collaborators, setCollaborators] = useState([])
  const [status, setStatus] = useState('Loading document...')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [document, setDocument] = useState(null)
  const [loadedFileId, setLoadedFileId] = useState(null)
  const [provider, setProvider] = useState(null)
  const [awarenessUsers, setAwarenessUsers] = useState([])
  const documentRef = useRef(null)
  const saveTimeoutRef = useRef(null)
  const dirtyRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    let ydoc
    let awarenessProvider
    dirtyRef.current = false

    const saveDocument = async () => {
      if (!ydoc || !dirtyRef.current) return true
      dirtyRef.current = false
      setStatus('Saving...')
      try {
        const response = await fileService.saveEditableDocument(
          file._id,
          groupId,
          encodeYjsUpdate(Y.encodeStateAsUpdate(ydoc)),
          serializeRichTextYDoc(ydoc),
          { editorFormatVersion: 2 }
        )
        const savedState = response.data?.data?.yjsState
        if (savedState && !cancelled) {
          Y.applyUpdate(ydoc, decodeYjsUpdate(savedState), 'remote')
        }
        setStatus('Saved')
        setError('')
        return true
      } catch (saveError) {
        dirtyRef.current = true
        setStatus('Save failed')
        setError(
          saveError.response?.data?.message ||
            saveError.message ||
            'Could not save this document.'
        )
        return false
      }
    }

    const scheduleSave = () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
      saveTimeoutRef.current = setTimeout(saveDocument, 700)
    }

    const handleYjsUpdate = (update, origin) => {
      if (cancelled) return
      if (origin !== 'remote') {
        sendResourceDocumentUpdate(file._id, encodeYjsUpdate(update))
        setStatus('Editing...')
      }
      dirtyRef.current = true
      scheduleSave()
    }

    const handleSync = ({ fileId, yjsState }) => {
      if (!ydoc || String(fileId) !== String(file._id) || !yjsState) return
      Y.applyUpdate(ydoc, decodeYjsUpdate(yjsState), 'remote')
    }

    const handleRemoteUpdate = ({ fileId, update }) => {
      if (!ydoc || String(fileId) !== String(file._id)) return
      Y.applyUpdate(ydoc, decodeYjsUpdate(update), 'remote')
      setStatus('Live changes received')
    }

    const handlePresence = ({ fileId, collaborators: activeCollaborators }) => {
      if (String(fileId) !== String(file._id)) return
      setCollaborators(activeCollaborators)
      const currentUserId = String(user?.id || user?._id || '')
      const currentUserPresence = activeCollaborators.find(
        (collaborator) => String(collaborator.userId) === currentUserId
      )
      if (currentUserPresence) {
        awarenessProvider?.updateUser({
          id: currentUserId,
          name: user?.name || 'Student',
          color: currentUserPresence.color,
          isEditing: true,
        })
      }
    }

    const handleSocketError = ({ fileId, message }) => {
      if (String(fileId) !== String(file._id)) return
      setError(message || 'Could not join live collaboration.')
    }

    const loadDocument = async () => {
      try {
        const response = await fileService.getEditableDocument(file._id, groupId)
        if (cancelled) return
        const data = response.data?.data
        setError('')
        let candidateDoc = new Y.Doc()
        if (data?.yjsState) {
          Y.applyUpdate(candidateDoc, decodeYjsUpdate(data.yjsState), 'initial')
        } else if (data?.content) {
          candidateDoc.getText('content').insert(0, data.content)
        }

        let markdown = data?.content || ''
        if ((data?.editorFormatVersion || 1) < 2) {
          seedRichTextDocument(candidateDoc, markdown)
          const migration = await fileService.saveEditableDocument(
            file._id,
            groupId,
            encodeYjsUpdate(Y.encodeStateAsUpdate(candidateDoc)),
            markdown,
            { editorFormatVersion: 2, migrateEditor: true }
          )
          candidateDoc.destroy()
          candidateDoc = new Y.Doc()
          const canonicalState = migration.data?.data?.yjsState
          if (canonicalState) {
            Y.applyUpdate(candidateDoc, decodeYjsUpdate(canonicalState), 'initial')
          }
          markdown = migration.data?.data?.content || markdown
        }
        if (cancelled) {
          candidateDoc.destroy()
          return
        }

        ydoc = candidateDoc
        documentRef.current = ydoc
        setDocument(ydoc)
        setLoadedFileId(String(file._id))
        ydoc.on('update', handleYjsUpdate)
        awarenessProvider = new SocketAwarenessProvider({
          socket,
          ydoc,
          documentId: file._id,
          type: 'resource',
          user: {
            id: String(user?.id || user?._id || ''),
            name: user?.name || 'Student',
            color: '#9B7EDB',
            isEditing: true,
          },
        })
        setProvider(awarenessProvider)
        setStatus('Connecting...')

        socket.on('resource-doc:sync', handleSync)
        socket.on('resource-doc:update', handleRemoteUpdate)
        socket.on('resource-doc:presence', handlePresence)
        socket.on('resource-doc:error', handleSocketError)
        connectSocket(user)
        joinResourceDocument(file._id)
        awarenessProvider.syncLocalState()
        setStatus('Live')
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError.response?.data?.message ||
              loadError.message ||
              'Could not load this document.'
          )
          setStatus('Unable to load')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadDocument()

    return () => {
      cancelled = true
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current)
        saveTimeoutRef.current = null
      }
      if (dirtyRef.current && ydoc) {
        fileService.saveEditableDocument(
          file._id,
          groupId,
          encodeYjsUpdate(Y.encodeStateAsUpdate(ydoc)),
          serializeRichTextYDoc(ydoc),
          { editorFormatVersion: 2 }
        ).catch((saveError) => {
          console.error('Could not save collaborative document on close:', saveError)
        })
      }
      awarenessProvider?.destroy()
      socket.off('resource-doc:sync', handleSync)
      socket.off('resource-doc:update', handleRemoteUpdate)
      socket.off('resource-doc:presence', handlePresence)
      socket.off('resource-doc:error', handleSocketError)
      leaveResourceDocument(file._id)
      ydoc?.destroy()
      documentRef.current = null
    }
  }, [file._id, groupId, user])

  const handleDoneEditing = async () => {
    if (!documentRef.current) {
      onClose()
      return
    }
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current)
      saveTimeoutRef.current = null
    }

    const saved = await fileService.saveEditableDocument(
      file._id,
      groupId,
      encodeYjsUpdate(Y.encodeStateAsUpdate(documentRef.current)),
      serializeRichTextYDoc(documentRef.current),
      { editorFormatVersion: 2 }
    ).then((response) => {
      const savedState = response.data?.data?.yjsState
      if (savedState && documentRef.current) {
        Y.applyUpdate(documentRef.current, decodeYjsUpdate(savedState), 'remote')
      }
      return true
    }).catch((saveError) => {
      setError(
        saveError.response?.data?.message ||
          saveError.message ||
          'Could not save this document.'
      )
      setStatus('Save failed')
      return false
    })

    if (saved) {
      dirtyRef.current = false
      setStatus('Saved')
      onClose()
    }
  }

  const currentUserId = String(user?.id || user?._id || '')
  const isCurrentDocumentReady =
    document && provider && loadedFileId === String(file._id)
  const currentAwarenessUser = awarenessUsers.find(
    (collaborator) => String(collaborator.id) === currentUserId
  )

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-[#493A63] truncate">{file.name}</h2>
          <p className="text-xs text-[#776B88] mt-1">
            {isCurrentDocumentReady ? status : 'Loading document...'} · {collaborators.length} collaborator{collaborators.length === 1 ? '' : 's'}
          </p>
        </div>
        <button
          type="button"
          onClick={handleDoneEditing}
          disabled={loading}
          className="px-3 py-1.5 rounded-xl border border-[#E8E0F2] text-xs font-bold text-[#493A63]"
        >
          Done editing
        </button>
      </div>

      {isCurrentDocumentReady && collaborators.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Active collaborators">
          {(awarenessUsers.length > 0
            ? awarenessUsers
            : collaborators.map((collaborator) => ({
                id: collaborator.userId,
                name: collaborator.userName,
                color: collaborator.color,
                isEditing: false,
              }))).map((collaborator) => (
            <span
              key={collaborator.id}
              title={collaborator.name}
              className="px-2.5 py-1 rounded-full bg-[#F8F5FF] border text-[11px] font-semibold text-[#493A63]"
              style={{ borderColor: collaborator.color }}
            >
              {collaborator.name} · {collaborator.isEditing ? 'editing' : 'online'}
            </span>
          ))}
        </div>
      )}

      {error && <p role="alert" className="text-xs font-semibold text-rose-600">{error}</p>}

      {loading || !isCurrentDocumentReady ? (
        <div className="min-h-72 flex items-center justify-center text-sm text-[#776B88]">
          Loading document...
        </div>
      ) : document && provider ? (
        <CollaborativeRichTextEditor
          ydoc={document}
          provider={provider}
          user={{
            id: currentUserId,
            name: currentAwarenessUser?.name || user?.name || 'Student',
            color: currentAwarenessUser?.color || '#9B7EDB',
          }}
          editable
          label={`Edit ${file.name}`}
          onAwarenessUsersChange={setAwarenessUsers}
        />
      ) : (
        <div className="min-h-72 flex items-center justify-center text-sm text-[#776B88]">
          The document is unavailable.
        </div>
      )}
    </div>
  )
}
