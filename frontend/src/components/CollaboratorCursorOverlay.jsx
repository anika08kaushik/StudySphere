import { useLayoutEffect, useState } from 'react'

const TEXT_STYLE_PROPERTIES = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'fontVariant',
  'letterSpacing',
  'lineHeight',
  'textAlign',
  'textIndent',
  'textTransform',
  'textRendering',
  'wordSpacing',
  'tabSize',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderStyle',
]

export default function CollaboratorCursorOverlay({
  textareaRef,
  content,
  collaborators,
  currentUserId,
}) {
  const [positions, setPositions] = useState([])

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) {
      setPositions([])
      return undefined
    }

    const updatePositions = () => {
      const activeCollaborators = collaborators.filter(
        (collaborator) =>
          Number.isInteger(collaborator.cursor) &&
          String(collaborator.userId) !== String(currentUserId)
      )
      if (activeCollaborators.length === 0) {
        setPositions([])
        return
      }

      const computedStyle = window.getComputedStyle(textarea)
      const mirror = document.createElement('div')
      TEXT_STYLE_PROPERTIES.forEach((property) => {
        mirror.style[property] = computedStyle[property]
      })

      const borderWidth =
        (Number.parseFloat(computedStyle.borderLeftWidth) || 0) +
        (Number.parseFloat(computedStyle.borderRightWidth) || 0)
      const lineHeight =
        Number.parseFloat(computedStyle.lineHeight) ||
        (Number.parseFloat(computedStyle.fontSize) || 14) * 1.5

      Object.assign(mirror.style, {
        position: 'fixed',
        left: '-10000px',
        top: '0',
        visibility: 'hidden',
        pointerEvents: 'none',
        boxSizing: 'border-box',
        width: `${textarea.clientWidth + borderWidth}px`,
        whiteSpace: 'pre-wrap',
        overflowWrap: computedStyle.overflowWrap || 'break-word',
        wordBreak: computedStyle.wordBreak,
      })
      document.body.appendChild(mirror)

      const mirrorRect = mirror.getBoundingClientRect()
      const positionsForRender = activeCollaborators.map((collaborator) => {
        const cursor = Math.max(0, Math.min(collaborator.cursor, content.length))
        mirror.textContent = content.slice(0, cursor)

        const marker = document.createElement('span')
        marker.textContent = '\u200b'
        Object.assign(marker.style, {
          display: 'inline-block',
          width: '0',
          height: `${lineHeight}px`,
          verticalAlign: 'text-bottom',
        })
        mirror.appendChild(marker)

        const markerRect = marker.getBoundingClientRect()
        return {
          userId: collaborator.userId,
          userName: collaborator.userName,
          color: collaborator.color || '#9B7EDB',
          left:
            markerRect.left -
            mirrorRect.left +
            textarea.clientLeft -
            textarea.scrollLeft,
          top:
            markerRect.top -
            mirrorRect.top +
            textarea.clientTop -
            textarea.scrollTop,
          lineHeight,
        }
      })

      mirror.remove()
      setPositions(positionsForRender)
    }

    updatePositions()
    textarea.addEventListener('scroll', updatePositions)
    window.addEventListener('resize', updatePositions)

    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(updatePositions)
    resizeObserver?.observe(textarea)

    return () => {
      textarea.removeEventListener('scroll', updatePositions)
      window.removeEventListener('resize', updatePositions)
      resizeObserver?.disconnect()
    }
  }, [textareaRef, content, collaborators, currentUserId])

  return (
    <div className="absolute inset-0 z-10 overflow-hidden pointer-events-none" aria-hidden="true">
      {positions.map((position) => (
        <div
          key={position.userId}
          className="absolute"
          style={{
            left: position.left,
            top: position.top,
            height: position.lineHeight,
            borderLeft: `2px solid ${position.color}`,
          }}
        >
          <span
            className="absolute left-[-2px] whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
            style={{
              top: position.top < 20 ? -16 : -18,
              backgroundColor: position.color,
            }}
          >
            {position.userName}
          </span>
          <span
            className="absolute -left-[4px] -top-[2px] h-[6px] w-[6px] rounded-full"
            style={{ backgroundColor: position.color }}
          />
        </div>
      ))}
    </div>
  )
}
