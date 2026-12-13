import { useState, useEffect, useRef } from 'react'
import * as Y from 'yjs'
import Avatar from '../../components/ui/Avatar'
import CollaborativeRichTextEditor from '../../components/CollaborativeRichTextEditor'
import { useAuth } from '../../hooks/useAuth'
import noteService from '../../services/noteService'
import SocketAwarenessProvider from '../../services/socketAwarenessProvider'
import socket, {
  connectSocket,
  joinNote,
  leaveNote,
  sendNoteChange,
  sendNoteComment,
  sendNoteVersion,
} from '../../services/socket'
import {
  decodeYjsUpdate,
  encodeYjsUpdate,
} from '../../services/collaborativeDocument'
import {
  seedRichTextDocument,
  serializeRichTextYDoc,
} from '../../services/tiptapDocument'

export default function CollaborativeNotes({ groupId }) {
  const { user } = useAuth()

  const currentUserId = user?.id || user?._id || ''
  const currentUserName = user?.name || 'Student'

  // Active Note State
  const [activeNoteId, setActiveNoteId] = useState('')
  const [notesLoading, setNotesLoading] = useState(true)
  const [notesError, setNotesError] = useState('')
  const [notesLoadAttempt, setNotesLoadAttempt] = useState(0)
  const [creatingNote, setCreatingNote] = useState(false)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [document, setDocument] = useState(null)
  const [documentNoteId, setDocumentNoteId] = useState(null)
  const [provider, setProvider] = useState(null)
  const [awarenessUsers, setAwarenessUsers] = useState([])
  const [userRole, setUserRole] = useState('editor') // 'owner', 'editor', 'viewer'
  const [saveStatus, setSaveStatus] = useState('Loading note…')
  const [isEditing, setIsEditing] = useState(false)
  const [collaborationError, setCollaborationError] = useState('')

  // Collaborators & Cursors
  const [collaborators, setCollaborators] = useState([])

  // Modals & Drawers
  const [showHistory, setShowHistory] = useState(false)
  const [showComments, setShowComments] = useState(false)
  const [newVersionSummary, setNewVersionSummary] = useState('')

  // Discussions & Comments
  const [comments, setComments] = useState([])
  const [newCommentText, setNewCommentText] = useState('')
  const [commentSection, setCommentSection] = useState('')
  const [replyInputMap, setReplyInputMap] = useState({})

  // Versions List
  const [versions, setVersions] = useState([])

  // Yjs Document Reference for local CRDT state
  const ydocRef = useRef(null)
  const saveTimeoutRef = useRef(null)
  const dirtyRef = useRef(false)
  const titleRef = useRef(title)
  const userRoleRef = useRef(userRole)
  const isEditingRef = useRef(isEditing)

  useEffect(() => {
    titleRef.current = title
  }, [title])

  useEffect(() => {
    isEditingRef.current = isEditing
  }, [isEditing])

  // Fetch real group notes list from backend
  useEffect(() => {
    let cancelled = false
    const fetchNotes = async () => {
      setNotesLoading(true)
      setNotesError('')
      setActiveNoteId('')
      try {
        const res = await noteService.getNotes(groupId)
        const list = res.data?.data
        if (!Array.isArray(list)) throw new Error('The notes response was invalid.')
        if (cancelled) return
        setActiveNoteId(list.length > 0 ? String(list[0]._id) : '')
      } catch (err) {
        if (!cancelled) {
          setNotesError(err.response?.data?.message || err.message || 'Unable to load group notes.')
        }
      } finally {
        if (!cancelled) setNotesLoading(false)
      }
    }
    fetchNotes()
    return () => {
      cancelled = true
    }
  }, [groupId, notesLoadAttempt])

  const handleCreateNote = async () => {
    setCreatingNote(true)
    setNotesError('')
    try {
      const response = await noteService.createNote(groupId, {
        title: 'Untitled Study Note',
        content: '',
      })
      const note = response.data?.data
      if (!note?._id) throw new Error('The created note response was invalid.')
      setActiveNoteId(String(note._id))
    } catch (error) {
      setNotesError(error.response?.data?.message || error.message || 'Unable to create a note.')
    } finally {
      setCreatingNote(false)
    }
  }

  // Load note and register real-time sockets
  useEffect(() => {
    if (!activeNoteId) return undefined
    let cancelled = false
    let activeDoc
    let activeProvider

    const saveDocument = async () => {
      if (!activeDoc || !dirtyRef.current || userRoleRef.current === 'viewer') return
      dirtyRef.current = false
      try {
        const response = await noteService.updateNote(activeNoteId, {
          title: titleRef.current,
          content: serializeRichTextYDoc(activeDoc),
          yjsState: encodeYjsUpdate(Y.encodeStateAsUpdate(activeDoc)),
          editorFormatVersion: 2,
        })
        const savedState = response.data?.data?.yjsState
        if (savedState && !cancelled) {
          Y.applyUpdate(activeDoc, decodeYjsUpdate(savedState), 'remote')
        }
        setSaveStatus('Saved to cloud')
        setCollaborationError('')
      } catch (error) {
        dirtyRef.current = true
        setSaveStatus('Save failed')
        setCollaborationError(error.response?.data?.message || error.message || 'Could not save this note.')
      }
    }

    const scheduleSave = () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
      saveTimeoutRef.current = setTimeout(saveDocument, 700)
    }

    const handleYjsUpdate = (update, origin) => {
      if (cancelled || !activeDoc) return
      const nextContent = serializeRichTextYDoc(activeDoc)
      setContent(nextContent)
      if (origin !== 'remote') {
        sendNoteChange(
          activeNoteId,
          nextContent,
          encodeYjsUpdate(update)
        )
        setSaveStatus('Syncing & saving...')
      }
      if (userRoleRef.current !== 'viewer') {
        dirtyRef.current = true
        scheduleSave()
      }
    }

    const initializeDocument = async ({
      yjsState,
      content: initialContent = '',
      editorFormatVersion = 1,
      joinRoom = false,
    }) => {
      let candidateDoc = new Y.Doc()
      if (yjsState) Y.applyUpdate(candidateDoc, decodeYjsUpdate(yjsState), 'initial')

      let markdown = initialContent
      if (editorFormatVersion < 2) {
        seedRichTextDocument(candidateDoc, markdown)
        if (userRoleRef.current !== 'viewer') {
          const migration = await noteService.updateNote(activeNoteId, {
            content: markdown,
            yjsState: encodeYjsUpdate(Y.encodeStateAsUpdate(candidateDoc)),
            editorFormatVersion: 2,
            migrateEditor: true,
          })
          const canonicalState = migration.data?.data?.yjsState
          candidateDoc.destroy()
          candidateDoc = new Y.Doc()
          if (canonicalState) {
            Y.applyUpdate(candidateDoc, decodeYjsUpdate(canonicalState), 'initial')
          }
          markdown = migration.data?.data?.content || markdown
        }
      } else if (!yjsState && markdown) {
        seedRichTextDocument(candidateDoc, markdown)
      }

      if (cancelled) {
        candidateDoc.destroy()
        return
      }

      activeDoc?.off('update', handleYjsUpdate)
      activeProvider?.destroy()
      activeDoc?.destroy()
      activeDoc = candidateDoc
      activeDoc.on('update', handleYjsUpdate)
      ydocRef.current = activeDoc
      setDocument(activeDoc)
      setDocumentNoteId(activeNoteId)
      setContent(serializeRichTextYDoc(activeDoc) || markdown)
      setSaveStatus('Saved to cloud')

      activeProvider = new SocketAwarenessProvider({
        socket,
        ydoc: activeDoc,
        documentId: activeNoteId,
        type: 'note',
        user: {
          id: String(currentUserId),
          name: currentUserName,
          color: '#9B7EDB',
          isEditing: isEditingRef.current && userRoleRef.current !== 'viewer',
        },
      })
      setProvider(activeProvider)
      if (joinRoom) {
        connectSocket(user)
        joinNote(activeNoteId)
      }
      activeProvider.syncLocalState()
    }

    const fetchNoteData = async () => {
      try {
        const res = await noteService.getNote(activeNoteId)
        if (cancelled) return
        const note = res.data?.data
        if (!note) throw new Error('Note not found.')
        setTitle(note.title)
        setVersions(note.versions || [])
        setComments(note.comments || [])
        setIsEditing(false)
        setCollaborationError('')

        // Determine user permission
        const ownerId = String(note.permissions?.owner || note.author || '')
        const editors = (note.permissions?.editors || []).map(String)
        const viewers = (note.permissions?.viewers || []).map(String)

        let resolvedRole
        if (String(currentUserId) === ownerId) {
          resolvedRole = 'owner'
        } else if (editors.includes(String(currentUserId))) {
          resolvedRole = 'editor'
        } else if (viewers.includes(String(currentUserId))) {
          resolvedRole = 'viewer'
        } else {
          resolvedRole = note.permissions?.defaultAccess || 'editor'
        }
        userRoleRef.current = resolvedRole
        setUserRole(resolvedRole)
        await initializeDocument({
          yjsState: note.yjsState,
          content: note.content || '',
          editorFormatVersion: note.editorFormatVersion || 1,
          joinRoom: true,
        })
      } catch (err) {
        if (!cancelled) {
          setSaveStatus('Load failed')
          setCollaborationError(err.response?.data?.message || err.message || 'Could not load this note.')
          console.error('Could not load collaborative note:', err)
        }
      }
    }

    fetchNoteData()

    // Socket Event Listeners
    const handleRemoteChange = ({ noteId, update, userName, title: remoteTitle }) => {
      if (String(noteId) !== String(activeNoteId) || !activeDoc) return
      if (typeof remoteTitle === 'string') {
        setTitle(remoteTitle)
        titleRef.current = remoteTitle
      }
      if (update) Y.applyUpdate(activeDoc, decodeYjsUpdate(update), 'remote')
      setSaveStatus(`Updated by ${userName}`)
      setTimeout(() => {
        if (!cancelled) setSaveStatus('Saved to cloud')
      }, 1000)
    }

    const handlePresenceUpdate = ({ noteId, collaborators: peerList }) => {
      if (String(noteId) === String(activeNoteId)) {
        setCollaborators(peerList)
        const currentUserPresence = peerList.find(
          (collaborator) => String(collaborator.userId) === String(currentUserId)
        )
        if (currentUserPresence) {
          activeProvider?.updateUser({
            id: String(currentUserId),
            name: currentUserName,
            color: currentUserPresence.color,
            isEditing: isEditingRef.current && userRoleRef.current !== 'viewer',
          })
        }
      }
    }

    const handleCommentBroadcast = ({ noteId, comment }) => {
      if (String(noteId) === String(activeNoteId)) {
        setComments((prev) => [...prev, comment])
      }
    }

    const handleVersionSynced = ({
      noteId,
      action,
      version,
      content: restoredContent,
      yjsState,
      editorFormatVersion,
      title: restoredTitle,
      modifiedByName,
    }) => {
      if (String(noteId) === String(activeNoteId)) {
        if (typeof restoredTitle === 'string') {
          setTitle(restoredTitle)
          titleRef.current = restoredTitle
        }
        if (yjsState) {
          if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
          saveTimeoutRef.current = null
          dirtyRef.current = false
          initializeDocument({
            yjsState,
            content: restoredContent || '',
            editorFormatVersion: editorFormatVersion || 1,
          }).catch((error) => {
            setCollaborationError(error.response?.data?.message || error.message || 'Could not restore this note.')
          })
        }
        setSaveStatus(`${action}: ${version} by ${modifiedByName}`)
        // Refresh versions list
        noteService.getNote(noteId).then((r) => {
          if (r.data?.data?.versions) setVersions(r.data.data.versions)
        }).catch(() => {})
      }
    }

    const handleNoteError = ({ noteId, message }) => {
      if (String(noteId) === String(activeNoteId)) setCollaborationError(message)
    }

    socket.on('note:remote_change', handleRemoteChange)
    socket.on('note:presence_update', handlePresenceUpdate)
    socket.on('note:comment_broadcast', handleCommentBroadcast)
    socket.on('note:version_synced', handleVersionSynced)
    socket.on('note:error', handleNoteError)

    return () => {
      cancelled = true
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current)
        saveTimeoutRef.current = null
      }
      if (
        dirtyRef.current &&
        userRoleRef.current !== 'viewer' &&
        activeDoc &&
        ydocRef.current === activeDoc
      ) {
        dirtyRef.current = false
        noteService.updateNote(activeNoteId, {
          title: titleRef.current,
          content: serializeRichTextYDoc(activeDoc),
          yjsState: encodeYjsUpdate(Y.encodeStateAsUpdate(activeDoc)),
          editorFormatVersion: 2,
        }).catch((error) => {
          console.error('Could not save collaborative note on close:', error)
        })
      }
      socket.off('note:remote_change', handleRemoteChange)
      socket.off('note:presence_update', handlePresenceUpdate)
      socket.off('note:comment_broadcast', handleCommentBroadcast)
      socket.off('note:version_synced', handleVersionSynced)
      socket.off('note:error', handleNoteError)
      activeProvider?.destroy()
      leaveNote(activeNoteId)
      activeDoc?.destroy()
      if (ydocRef.current === activeDoc) {
        ydocRef.current = null
      }
    }
  }, [activeNoteId, currentUserId, currentUserName, user])

  // Handle title change
  const handleTitleChange = (e) => {
    if (userRole === 'viewer' || !isEditing) return
    const newTitle = e.target.value
    setTitle(newTitle)
    noteService.updateNote(activeNoteId, { title: newTitle })
      .then(() => {
        sendNoteChange(
          activeNoteId,
          serializeRichTextYDoc(ydocRef.current),
          null,
          null,
          newTitle
        )
      })
      .catch((error) => {
        setCollaborationError(error.response?.data?.message || error.message || 'Could not save the note title.')
      })
  }

  // Version snapshot creation
  const handleCreateVersion = async () => {
    const summary = newVersionSummary.trim() || `Snapshot by ${currentUserName}`
    const currentDoc = ydocRef.current
    if (!currentDoc) {
      setCollaborationError('Wait for the note to finish loading before saving a version.')
      return
    }

    try {
      const saved = await noteService.updateNote(activeNoteId, {
        title: titleRef.current,
        content: serializeRichTextYDoc(currentDoc),
        yjsState: encodeYjsUpdate(Y.encodeStateAsUpdate(currentDoc)),
        editorFormatVersion: 2,
      })
      const savedState = saved.data?.data?.yjsState
      if (savedState) {
        Y.applyUpdate(currentDoc, decodeYjsUpdate(savedState), 'remote')
      }
      const snapshotContent = serializeRichTextYDoc(currentDoc)
      const res = await noteService.createVersion(activeNoteId, summary)
      if (res.data?.data) {
        setVersions((prev) => [res.data.data, ...prev])
        sendNoteVersion(
          activeNoteId,
          'Created snapshot',
          res.data.data.version,
          snapshotContent
        )
      }
      setNewVersionSummary('')
    } catch (err) {
      setCollaborationError(err.response?.data?.message || err.message || 'Could not save this version.')
    }
  }

  // Rollback to specific version
  const handleRollback = async (version) => {
    if (userRole === 'viewer') return
    if (!window.confirm(`Roll back to ${version.version}? Current changes will be replaced.`)) return

    try {
      const res = await noteService.rollbackVersion(activeNoteId, version._id || version.version)
      const restored = res.data?.data
      if (restored) {
        setTitle(restored.title)
        setContent(restored.content)
        sendNoteVersion(
          activeNoteId,
          'Rolled back to',
          version.version,
          restored.content,
          restored.yjsState,
          restored.title,
          restored.editorFormatVersion || 1
        )
        setSaveStatus(`Restored to ${version.version}`)
      }
    } catch (err) {
      setCollaborationError(err.response?.data?.message || err.message || 'Could not restore this version.')
    }
  }

  // Add Comment
  const handleAddComment = async (e) => {
    e.preventDefault()
    if (!newCommentText.trim()) return

    const commentData = {
      content: newCommentText.trim(),
      section: commentSection.trim() || 'General Note',
    }

    try {
      const res = await noteService.addComment(activeNoteId, commentData)
      const created = res.data?.data
      if (!created?._id) throw new Error('The comment response was invalid.')
      setComments((prev) => [...prev, created])
      sendNoteComment(activeNoteId, created)
      setNewCommentText('')
      setCommentSection('')
    } catch (err) {
      setCollaborationError(err.response?.data?.message || err.message || 'Could not add this comment.')
    }
  }

  // Reply Comment
  const handleReplyComment = async (commentId) => {
    const text = replyInputMap[commentId]
    if (!text || !text.trim()) return

    try {
      const res = await noteService.replyComment(activeNoteId, commentId, { content: text.trim() })
      const createdReply = res.data?.data
      if (!createdReply?._id) throw new Error('The reply response was invalid.')
      setComments((prev) =>
        prev.map((c) =>
          c._id === commentId ? { ...c, replies: [...(c.replies || []), createdReply] } : c
        )
      )
      setReplyInputMap((prev) => ({ ...prev, [commentId]: '' }))
    } catch (err) {
      setCollaborationError(err.response?.data?.message || err.message || 'Could not add this reply.')
    }
  }

  // Resolve Comment
  const handleResolveComment = async (commentId) => {
    try {
      await noteService.resolveComment(activeNoteId, commentId)
      setComments((prev) =>
        prev.map((c) => (c._id === commentId ? { ...c, resolved: !c.resolved } : c))
      )
    } catch (err) {
      setCollaborationError(err.response?.data?.message || err.message || 'Could not update this comment.')
    }
  }

  // Export functions
  const exportFile = (type) => {
    const ext = type === 'markdown' ? 'md' : 'txt'
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${title.toLowerCase().replace(/[^a-z0-9]/g, '-')}.${ext}`
    link.click()
    URL.revokeObjectURL(url)
  }

  const activeAwarenessUsers = documentNoteId === activeNoteId
    ? awarenessUsers.length > 0
      ? awarenessUsers
      : collaborators.map((collaborator) => ({
        id: collaborator.userId,
        name: collaborator.userName,
        color: collaborator.color,
        isEditing: false,
      }))
    : []
  const currentAwarenessUser = awarenessUsers.find(
    (collaborator) => String(collaborator.id) === String(currentUserId)
  )

  if (notesLoading || notesError || !activeNoteId) {
    return (
      <div className="card-soft p-8 bg-white border-[#E8E0F2] text-center space-y-3">
        {notesLoading ? (
          <p className="text-sm font-semibold text-[#776B88]">Loading group notes…</p>
        ) : notesError ? (
          <>
            <p role="alert" className="text-sm font-semibold text-rose-700">{notesError}</p>
            <button
              type="button"
              onClick={() => setNotesLoadAttempt((attempt) => attempt + 1)}
              className="text-xs font-bold text-[#7A58C1] hover:underline"
            >
              Try again
            </button>
          </>
        ) : (
          <>
            <p className="text-sm font-bold text-[#493A63]">No shared notes yet</p>
            <p className="text-xs text-[#776B88]">Create the first note for this group.</p>
            <button
              type="button"
              onClick={handleCreateNote}
              disabled={creatingNote}
              className="px-4 py-2 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white text-xs font-bold disabled:opacity-50"
            >
              {creatingNote ? 'Creating…' : 'Create a study note'}
            </button>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* View Only Warning Banner if Viewer */}
      {userRole === 'viewer' && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <span>👁️</span>
            <span className="font-bold">View Only Mode:</span>
            <span>You have read-only access to this note. Contact the note owner to request editor rights.</span>
          </div>
          <span className="text-[10px] uppercase font-extrabold bg-amber-200 px-2 py-0.5 rounded-lg">Viewer</span>
        </div>
      )}
      {collaborationError && (
        <p role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700">
          {collaborationError}
        </p>
      )}

      {/* Top Header Card */}
      <div className="card-soft p-5 bg-white border-[#E8E0F2] flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">📝</span>
            <input
              type="text"
              value={title}
              disabled={userRole === 'viewer' || !isEditing}
              onChange={handleTitleChange}
              className="text-lg font-bold text-[#493A63] border-b border-transparent hover:border-[#E8E0F2] focus:border-[#9B7EDB] focus:outline-none bg-transparent transition-all"
            />
            <span
              className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full border ${
                userRole === 'owner'
                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                  : userRole === 'editor'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}
            >
              {userRole}
            </span>
          </div>

          <div className="flex items-center gap-3 mt-1.5 text-xs text-[#776B88]">
            <span className="flex items-center gap-1.5 text-emerald-600 font-semibold">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              {saveStatus}
            </span>
            <span>•</span>
            <span>Yjs Real-Time CRDT Synced</span>
          </div>
        </div>

        {/* Collaborators & Controls */}
        <div className="flex items-center gap-3">
          {/* Active Collaborator Avatars */}
          <div className="flex items-center -space-x-2 mr-2">
            {activeAwarenessUsers.map((collaborator) => (
              <div
                key={collaborator.id}
                title={`${collaborator.name} · ${collaborator.isEditing ? 'Editing' : 'Online'}`}
                className="ring-2 ring-white rounded-full transition-transform hover:scale-110"
                style={{ boxShadow: `0 0 0 2px ${collaborator.color}` }}
              >
                <Avatar name={collaborator.name} size="sm" />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5" aria-label="Collaborator editing status">
            {activeAwarenessUsers.map((collaborator) => (
              <span
                key={`status-${collaborator.id}`}
                className="rounded-full border px-2 py-1 text-[10px] font-semibold text-[#493A63]"
                style={{ borderColor: collaborator.color }}
              >
                {collaborator.name} · {collaborator.isEditing ? 'editing' : 'online'}
              </span>
            ))}
          </div>

          {userRole !== 'viewer' && (
            <button
              type="button"
              onClick={() => setIsEditing((editing) => !editing)}
              className="px-3.5 py-1.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white text-xs font-bold"
            >
              {isEditing ? 'Done editing' : 'Edit'}
            </button>
          )}

          <button
            onClick={() => setShowComments(!showComments)}
            className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 ${
              showComments
                ? 'bg-[#E9DFFF] border-[#9B7EDB] text-[#493A63]'
                : 'bg-[#F8F5FF] border-[#E8E0F2] text-[#493A63] hover:bg-[#E9DFFF]'
            }`}
          >
            <span>💬</span>
            <span>Comments ({comments.filter((c) => !c.resolved).length})</span>
          </button>

          <button
            onClick={() => setShowHistory(!showHistory)}
            className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 ${
              showHistory
                ? 'bg-[#E9DFFF] border-[#9B7EDB] text-[#493A63]'
                : 'bg-[#F8F5FF] border-[#E8E0F2] text-[#493A63] hover:bg-[#E9DFFF]'
            }`}
          >
            <span>⏱️</span>
            <span>Versions ({versions.length})</span>
          </button>

          {/* Export Dropdown / Buttons */}
          <div className="flex items-center gap-1 bg-[#F8F5FF] p-1 rounded-xl border border-[#E8E0F2]">
            <button
              onClick={() => exportFile('markdown')}
              className="px-2.5 py-1 rounded-lg text-xs font-bold text-[#493A63] hover:bg-white transition-colors"
            >
              Export .MD
            </button>
            <button
              onClick={() => exportFile('text')}
              className="px-2.5 py-1 rounded-lg text-xs font-bold text-[#493A63] hover:bg-white transition-colors"
            >
              .TXT
            </button>
          </div>
        </div>
      </div>

      {/* Editor & Side Panels Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Main Editor Section */}
        <div
          className={`card-soft p-5 bg-white border-[#E8E0F2] flex flex-col space-y-4 ${
            showComments || showHistory ? 'lg:col-span-3' : 'lg:col-span-4'
          }`}
        >
          <div className="text-[11px] text-[#776B88]">
            {userRole === 'viewer'
              ? 'Read-only access'
              : isEditing
                ? 'Collaborative editing enabled'
                : 'Select Edit to make changes'}
          </div>
          {document && provider && documentNoteId === activeNoteId && (
            <CollaborativeRichTextEditor
              ydoc={document}
              provider={provider}
              user={{
                id: String(currentUserId),
                name: currentAwarenessUser?.name || currentUserName,
                color: currentAwarenessUser?.color || '#9B7EDB',
              }}
              editable={userRole !== 'viewer' && isEditing}
              label={`${title} shared note editor`}
              onContentChange={setContent}
              onAwarenessUsersChange={setAwarenessUsers}
            />
          )}
        </div>

        {/* Side Panel: Versions Drawer */}
        {showHistory && (
          <div className="card-soft p-5 bg-white border-[#E8E0F2] space-y-4 flex flex-col h-[600px] animate-fadeIn">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8E0F2]">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#493A63]">Version History</h3>
                <p className="text-[10px] text-[#776B88]">Snapshots & instant rollback</p>
              </div>
              <button onClick={() => setShowHistory(false)} className="text-[#776B88] hover:text-[#493A63] text-xs">
                ✕
              </button>
            </div>

            {/* Create Named Snapshot Form */}
            {userRole !== 'viewer' && (
              <div className="p-3 rounded-2xl bg-[#F8F5FF] border border-[#E8E0F2] space-y-2">
                <input
                  type="text"
                  value={newVersionSummary}
                  onChange={(e) => setNewVersionSummary(e.target.value)}
                  placeholder="Snapshot summary (e.g. Added Section 2)"
                  className="w-full px-3 py-1.5 rounded-xl border border-[#E8E0F2] bg-white text-xs text-[#493A63] focus:outline-none focus:border-[#9B7EDB]"
                />
                <button
                  onClick={handleCreateVersion}
                  className="w-full py-1.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs"
                >
                  Save Version Snapshot
                </button>
              </div>
            )}

            {/* Versions List */}
            <div className="space-y-2.5 overflow-y-auto flex-1 pr-1">
              {versions.map((v) => (
                <div key={v._id || v.version} className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2] space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded-md bg-[#E9DFFF] text-[#493A63] font-bold text-[10px]">
                      {v.version}
                    </span>
                    <span className="text-[10px] text-[#776B88]">
                      {v.createdAt ? new Date(v.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Saved'}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-[#493A63]">{v.summary || 'Snapshot update'}</p>
                  <p className="text-[10px] text-[#776B88]">By {v.modifiedByName || 'Classmate'}</p>

                  {userRole !== 'viewer' && (
                    <button
                      onClick={() => handleRollback(v)}
                      className="w-full mt-1 py-1 rounded-lg bg-white hover:bg-red-50 hover:text-red-600 border border-[#E8E0F2] text-xs font-bold text-[#493A63] transition-colors"
                    >
                      ↩ Rollback to this version
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Side Panel: Note Discussions & Comments */}
        {showComments && !showHistory && (
          <div className="card-soft p-5 bg-white border-[#E8E0F2] space-y-4 flex flex-col h-[600px] animate-fadeIn">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8E0F2]">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#493A63]">Note Discussions</h3>
                <p className="text-[10px] text-[#776B88]">Section comments & mentions</p>
              </div>
              <button onClick={() => setShowComments(false)} className="text-[#776B88] hover:text-[#493A63] text-xs">
                ✕
              </button>
            </div>

            {/* Comments List */}
            <div className="flex-1 overflow-y-auto space-y-3 pr-1">
              {comments.map((c) => (
                <div
                  key={c._id}
                  className={`p-3 rounded-xl border text-xs space-y-2 ${
                    c.resolved ? 'bg-emerald-50/50 border-emerald-100 opacity-60' : 'bg-[#F8F5FF] border-[#E8E0F2]'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold text-[#493A63]">
                    <span>{c.authorName}</span>
                    <button
                      onClick={() => handleResolveComment(c._id)}
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        c.resolved ? 'bg-emerald-200 text-emerald-800' : 'bg-gray-200 text-gray-700 hover:bg-emerald-100'
                      }`}
                    >
                      {c.resolved ? '✓ Resolved' : 'Resolve'}
                    </button>
                  </div>

                  {c.section && (
                    <p className="text-[10px] text-[#9B7EDB] font-bold">Ref: {c.section}</p>
                  )}
                  <p className="text-[#493A63]">{c.content}</p>

                  {/* Replies */}
                  {c.replies && c.replies.length > 0 && (
                    <div className="pl-2 border-l-2 border-[#9B7EDB]/40 space-y-1.5 mt-2">
                      {c.replies.map((r, i) => (
                        <div key={r._id || i} className="text-[11px] bg-white p-2 rounded-lg border border-[#E8E0F2]">
                          <span className="font-bold text-[#493A63]">{r.authorName}:</span> {r.content}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add Reply Input */}
                  <div className="flex gap-1.5 pt-1">
                    <input
                      type="text"
                      value={replyInputMap[c._id] || ''}
                      onChange={(e) =>
                        setReplyInputMap((prev) => ({ ...prev, [c._id]: e.target.value }))
                      }
                      placeholder="Reply..."
                      className="flex-1 px-2.5 py-1 text-xs bg-white rounded-lg border border-[#E8E0F2] focus:outline-none"
                    />
                    <button
                      onClick={() => handleReplyComment(c._id)}
                      className="px-2.5 py-1 bg-[#9B7EDB] text-white rounded-lg text-xs font-bold"
                    >
                      Reply
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Post New Comment */}
            <form onSubmit={handleAddComment} className="pt-3 border-t border-[#E8E0F2] space-y-2">
              <input
                type="text"
                value={commentSection}
                onChange={(e) => setCommentSection(e.target.value)}
                placeholder="Section heading or quote reference (optional)"
                className="w-full px-3 py-1.5 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-xs text-[#493A63] focus:outline-none focus:border-[#9B7EDB]"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newCommentText}
                  onChange={(e) => setNewCommentText(e.target.value)}
                  placeholder="Comment... (Use @Name to notify)"
                  className="flex-1 px-3 py-1.5 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-xs text-[#493A63] focus:outline-none focus:border-[#9B7EDB]"
                />
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs"
                >
                  Post
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  )
}
