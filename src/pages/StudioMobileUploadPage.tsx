import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ingestStudioBatch } from '../lib/api'
import './StudioMobileUploadPage.css'

export function StudioMobileUploadPage() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [merge, setMerge] = useState(false)
  const [planTitle, setPlanTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  async function onUpload() {
    if (!files.length || busy) return
    setBusy(true)
    setError('')
    setNote('')
    try {
      const res = await ingestStudioBatch({
        files,
        mode: merge ? 'plan_merge' : 'plan_single',
        merge_into_one_plan: merge,
        plan_title: planTitle.trim() || undefined,
      })
      const n = res.items?.length ?? 0
      setNote(`已创建 ${n} 条工坊任务`)
      setFiles([])
      if (inputRef.current) inputRef.current.value = ''
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '上传失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mobile-upload">
      <header className="mobile-upload-head">
        <p className="eyebrow">CONTENT STUDIO</p>
        <h1>手机直传</h1>
        <p className="lead">相册里的视频直接进工坊队列。传完可以再选下一批。</p>
      </header>

      <label className="file-pick">
        <input
          ref={inputRef}
          type="file"
          accept="video/*"
          multiple
          onChange={(e) => setFiles(Array.from(e.target.files || []))}
        />
        <strong>{files.length ? `已选 ${files.length} 个视频` : '从相册选择视频'}</strong>
        <span>{files.length ? files.map((f) => f.name).join('、') : '可多选'}</span>
      </label>

      <label className="merge-row">
        <input type="checkbox" checked={merge} onChange={(e) => setMerge(e.target.checked)} />
        <span>合成一套分化计划</span>
      </label>

      <label className="title-field">
        计划名称
        <input
          value={planTitle}
          placeholder="可选"
          onChange={(e) => setPlanTitle(e.target.value)}
        />
      </label>

      <button type="button" className="upload-go" disabled={busy || files.length === 0} onClick={() => void onUpload()}>
        {busy ? '上传中…' : '上传进工坊队列'}
      </button>

      {note ? <p className="receipt ok">{note}</p> : null}
      {error ? <p className="receipt bad">{error}</p> : null}

      <p className="foot">
        <Link to="/studio">回工坊</Link>
      </p>
    </main>
  )
}
