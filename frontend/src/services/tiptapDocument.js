import { getSchema } from '@tiptap/core'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import TaskItem from '@tiptap/extension-task-item'
import TaskList from '@tiptap/extension-task-list'
import StarterKit from '@tiptap/starter-kit'
import { Markdown, MarkdownManager } from '@tiptap/markdown'
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProsemirrorJSON,
} from '@tiptap/y-tiptap'

const createContentExtensions = () => [
  StarterKit.configure({ undoRedo: false }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Markdown.configure({ markedOptions: { gfm: true } }),
]

export const seedRichTextDocument = (ydoc, markdown) => {
  const fragment = ydoc.getXmlFragment('richText')
  if (fragment.length > 0) return false

  const extensions = createContentExtensions()
  const schema = getSchema(extensions)
  const parsedContent = new MarkdownManager({ extensions }).parse(markdown || '')
  prosemirrorJSONToYXmlFragment(schema, parsedContent, fragment)
  return true
}

export const serializeRichTextYDoc = (ydoc) => {
  const extensions = createContentExtensions()
  const manager = new MarkdownManager({ extensions })
  return manager.serialize(
    yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment('richText'))
  )
}

export const createCollaborativeExtensions = ({ ydoc, provider, user }) => [
  ...createContentExtensions(),
  Collaboration.configure({
    document: ydoc,
    field: 'richText',
    provider,
  }),
  CollaborationCaret.configure({
    provider,
    user,
    render: (collaborator) => {
      const caret = document.createElement('span')
      caret.className = 'collaboration-carets__caret'
      caret.style.borderColor = collaborator.color

      const label = document.createElement('span')
      label.className = 'collaboration-carets__label'
      label.style.backgroundColor = collaborator.color
      label.textContent = collaborator.name
      caret.appendChild(label)
      return caret
    },
    selectionRender: (collaborator) => ({
      class: 'collaboration-carets__selection',
      style: `background-color: ${collaborator.color}50`,
    }),
  }),
]

export const serializeRichTextDocument = (editor) => editor.getMarkdown()
