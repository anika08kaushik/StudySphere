import { useEffect, useState } from 'react'
import fileService from '../../services/fileService'
import Button from '../../components/ui/Button'

export default function DocumentViewer({ file, onClose }) {
  if (!file) return null

  const [previewUrl, setPreviewUrl] = useState('')
  const [previewLoading, setPreviewLoading] = useState(true)

  useEffect(() => {
    const loadPreview = async () => {
      try {
        const response = await fileService.getFileMeta(file._id)
        setPreviewUrl(URL.createObjectURL(response.data))
      } catch (error) {
        console.error('Failed to load preview:', error)
      } finally {
        setPreviewLoading(false)
      }
    }
    loadPreview()
  }, [file._id])

  if (previewLoading) {
    return (
      <div className="bg-white rounded-xl border border-surface-200 p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-surface-900">{file.name}</h3>
          <Button variant="ghost" size="sm" onClick={onClose}>✕ Close</Button>
        </div>
        <p className="text-center text-surface-400">Loading preview...</p>
      </div>
    )
  }

  const isPdf = file.mimeType === 'application/pdf'
  const isImage = file.mimeType?.startsWith('image/')

  return (
    <div className="bg-white rounded-xl border border-surface-200 p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold text-surface-900">{file.name}</h3>
        <Button variant="ghost" size="sm" onClick={onClose}>✕ Close</Button>
      </div>

      {previewUrl && (
        <div className="bg-surface-100 rounded-lg p-8 mb-6">
          {isPdf && (
            <iframe
              src={previewUrl}
              title={file.name}
              className="w-full h-64 rounded-lg"
            />
          )}
          {isImage && (
            <img
              src={previewUrl}
              alt={file.name}
              className="w-full h-64 rounded-lg object-cover"
            />
          )}
          {!isPdf && !isImage && (
            <p className="text-surface-500">
              {file.mimeType?.toUpperCase()} documents require download to view
            </p>
          )}
        )
      )}

      {previewUrl && (
        <div className="flex gap-3 mt-3">
          <a
            href={previewUrl}
            className="px-4 py-2 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white text-sm"
            download={file.name}
          >
            Download
          </a>
        )
      )

      <p className="text-xs text-surface-400 mt-2">
        Accessed: {new Date().toLocaleDateString()}
      </p>
    </div>
  )
}