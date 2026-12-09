import { useEffect } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import { createCollaborativeExtensions } from '../services/tiptapDocument'

const TOOLBAR = [
  { label: 'H1', command: (editor) => editor.chain().focus().toggleHeading({ level: 1 }).run(), active: (editor) => editor.isActive('heading', { level: 1 }) },
  { label: 'H2', command: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(), active: (editor) => editor.isActive('heading', { level: 2 }) },
  { label: 'B', command: (editor) => editor.chain().focus().toggleBold().run(), active: (editor) => editor.isActive('bold') },
  { label: 'I', command: (editor) => editor.chain().focus().toggleItalic().run(), active: (editor) => editor.isActive('italic') },
  { label: 'List', command: (editor) => editor.chain().focus().toggleBulletList().run(), active: (editor) => editor.isActive('bulletList') },
  { label: 'Checklist', command: (editor) => editor.chain().focus().toggleTaskList().run(), active: (editor) => editor.isActive('taskList') },
  { label: 'Code', command: (editor) => editor.chain().focus().toggleCodeBlock().run(), active: (editor) => editor.isActive('codeBlock') },
  { label: 'Quote', command: (editor) => editor.chain().focus().toggleBlockquote().run(), active: (editor) => editor.isActive('blockquote') },
]

export default function CollaborativeRichTextEditor({
  ydoc,
  provider,
  user,
  editable,
  onContentChange = () => {},
  onAwarenessUsersChange = () => {},
  label,
}) {
  const userId = user?.id
  const userName = user?.name
  const userColor = user?.color
  const editor = useEditor({
    extensions: createCollaborativeExtensions({
      ydoc,
      provider,
      user,
    }),
    editable,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: 'tiptap min-h-[20rem] outline-none',
        'aria-label': label,
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      onContentChange(currentEditor.getMarkdown())
    },
  }, [ydoc, provider])

  useEffect(() => {
    editor?.setEditable(editable)
  }, [editor, editable])

  useEffect(() => {
    if (!provider) return undefined

    const updateUsers = () => {
      onAwarenessUsersChange(
        Array.from(provider.awareness.getStates().values())
          .map((state) => state?.user)
          .filter(Boolean)
      )
    }

    provider.awareness.on('change', updateUsers)
    updateUsers()
    return () => provider.awareness.off('change', updateUsers)
  }, [provider, onAwarenessUsersChange])

  useEffect(() => {
    provider?.updateUser({
      id: userId,
      name: userName,
      color: userColor,
      isEditing: editable,
    })
  }, [provider, userId, userName, userColor, editable])

  if (!editor) return null

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5 border-b border-[#E8E0F2] pb-3 text-xs">
        {TOOLBAR.map((tool) => (
          <button
            key={tool.label}
            type="button"
            disabled={!editable}
            aria-pressed={tool.active(editor)}
            onClick={() => tool.command(editor)}
            className={`rounded-lg border px-2.5 py-1 font-bold transition-colors disabled:opacity-40 ${
              tool.active(editor)
                ? 'border-[#9B7EDB] bg-[#E9DFFF] text-[#493A63]'
                : 'border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] hover:bg-[#E9DFFF]'
            }`}
          >
            {tool.label}
          </button>
        ))}
      </div>
      <EditorContent
        editor={editor}
        className="tiptap-editor min-h-[60vh] rounded-2xl border border-[#E8E0F2] bg-[#F8F5FF] p-4 text-sm text-[#493A63] focus-within:border-[#9B7EDB] focus-within:bg-white"
      />
    </div>
  )
}
