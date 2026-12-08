import * as Y from 'yjs'

const editableExtensions = new Set(['.md', '.markdown', '.txt'])
const documentLocks = new Map()

const hueToHex = (hue) => {
  const saturation = 0.72
  const lightness = 0.42
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const section = hue / 60
  const secondary = chroma * (1 - Math.abs((section % 2) - 1))
  const rgb = section < 1
    ? [chroma, secondary, 0]
    : section < 2
      ? [secondary, chroma, 0]
      : section < 3
        ? [0, chroma, secondary]
        : section < 4
          ? [0, secondary, chroma]
          : section < 5
            ? [secondary, 0, chroma]
            : [chroma, 0, secondary]
  const match = lightness - chroma / 2

  return `#${rgb
    .map((channel) => Math.round((channel + match) * 255).toString(16).padStart(2, '0'))
    .join('')}`
}

export const getCollaboratorColor = (userId, usedColors = []) => {
  const seed = String(userId).split('').reduce(
    (sum, character) => sum + character.charCodeAt(0),
    0
  )
  const used = new Set(usedColors)
  let hue = seed % 360
  let color = hueToHex(hue)

  for (let attempt = 0; used.has(color) && attempt < 360; attempt += 1) {
    hue = (hue + 137) % 360
    color = hueToHex(hue)
  }

  return color
}

export const isValidAwarenessUpdate = (update) =>
  typeof update === 'string' &&
  update.length > 0 &&
  update.length <= 64 * 1024 &&
  update.length % 4 === 0 &&
  /^[A-Za-z0-9+/]+={0,2}$/.test(update)

export const withDocumentLock = async (documentId, operation) => {
  const previous = documentLocks.get(documentId) || Promise.resolve()
  let release
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const current = previous.then(() => pending)
  documentLocks.set(documentId, current)

  await previous
  try {
    return await operation()
  } finally {
    release()
    if (documentLocks.get(documentId) === current) documentLocks.delete(documentId)
  }
}

export const isEditableTextFile = (file) => {
  const fileName = file?.originalName || file?.name || ''
  const extension = fileName.slice(fileName.lastIndexOf('.')).toLowerCase()
  return editableExtensions.has(extension) ||
    ['text/markdown', 'text/x-markdown'].includes(file?.mimeType)
}

export const isValidYjsState = (encodedState) => {
  if (
    typeof encodedState !== 'string' ||
    encodedState.length === 0 ||
    encodedState.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedState)
  ) {
    return false
  }

  const document = new Y.Doc()
  try {
    Y.applyUpdate(document, Buffer.from(encodedState, 'base64'))
    return true
  } catch {
    return false
  } finally {
    document.destroy()
  }
}

export const mergeDocumentState = (storedState, incomingState, fallbackContent = '') => {
  const document = new Y.Doc()
  const text = document.getText('content')

  if (storedState?.length) {
    Y.applyUpdate(document, storedState)
  }
  if (incomingState?.length) {
    Y.applyUpdate(document, Buffer.from(incomingState, 'base64'))
  }
  if (!storedState?.length && !incomingState?.length && fallbackContent) {
    text.insert(0, fallbackContent)
  }

  return {
    content: text.toString(),
    state: Buffer.from(Y.encodeStateAsUpdate(document)),
  }
}
