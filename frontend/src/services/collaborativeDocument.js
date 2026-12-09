export const encodeYjsUpdate = (update) => {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < update.length; index += chunkSize) {
    binary += String.fromCharCode(...update.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

export const decodeYjsUpdate = (encoded) => {
  const binary = atob(encoded)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

export const applyTextChange = (text, nextValue, origin = 'local') => {
  const currentValue = text.toString()
  let prefixLength = 0
  while (
    prefixLength < currentValue.length &&
    prefixLength < nextValue.length &&
    currentValue[prefixLength] === nextValue[prefixLength]
  ) {
    prefixLength += 1
  }

  let suffixLength = 0
  while (
    suffixLength < currentValue.length - prefixLength &&
    suffixLength < nextValue.length - prefixLength &&
    currentValue[currentValue.length - suffixLength - 1] ===
      nextValue[nextValue.length - suffixLength - 1]
  ) {
    suffixLength += 1
  }

  const deleteLength = currentValue.length - prefixLength - suffixLength
  const insertText = nextValue.slice(prefixLength, nextValue.length - suffixLength)
  if (deleteLength === 0 && insertText.length === 0) return

  text.doc.transact(() => {
    if (deleteLength > 0) text.delete(prefixLength, deleteLength)
    if (insertText) text.insert(prefixLength, insertText)
  }, origin)
}
