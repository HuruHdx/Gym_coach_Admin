import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ImageCropModal } from '../components/ImageCropModal'
import {
  clearExerciseSlot,
  fetchAiDraft,
  fetchExerciseDetail,
  mediaSrc,
  updateExercise,
  uploadExerciseMedia,
  type AiDraftResult,
  type ExerciseDetail,
} from '../lib/api'
import {
  BODY_MUSCLES,
  GEARS,
  JOINT_KEYS,
  JOINT_LABELS,
  LEVEL_LABELS,
  MODALITIES,
  MOVEMENT_PATTERNS,
  MUSCLES,
  PLAN_SLOT_ROLES,
  ROLE_LABELS,
  SUB_REGIONS,
  parseSubRegions,
  toggleSubRegion,
} from '../lib/exerciseUi'
import { peekExercisesReturn } from '../lib/listReturn'
import './ExerciseDetailPage.css'

type FormState = {
  name_zh: string
  muscle: string
  secondary_muscles: string[]
  sub_region: string
  movement_pattern: string
  gear: string
  modality: string
  coach_core: boolean
  needs_review: boolean
  slot_roles: string[]
  instructions: string[]
  cues: string
  mistakes: string
  aliases: string
  joint_stress: Record<string, string>
}

type UploadRole = 'demo' | 'highlight_video' | 'start' | 'end'

function toForm(data: ExerciseDetail): FormState {
  const joints: Record<string, string> = {}
  for (const key of JOINT_KEYS) joints[key] = data.joint_stress?.[key] || 'low'
  const steps = [...(data.instructions_zh || [])].map((s) => String(s || ''))
  return {
    name_zh: data.name_zh || '',
    muscle: data.muscle || '全身',
    secondary_muscles: [...(data.secondary_muscles || [])].filter((m) => m !== data.muscle),
    sub_region: data.sub_region || '',
    movement_pattern: data.movement_pattern || '',
    gear: data.gear || '固定器械',
    modality: data.modality || '抗阻',
    coach_core: !!data.coach_core,
    needs_review: !!data.needs_review,
    slot_roles: [...(data.slot_roles || [])],
    instructions: steps.length ? steps : [''],
    cues: (data.cues_zh || []).join('\n'),
    mistakes: (data.common_mistakes_zh || []).join('\n'),
    aliases: (data.aliases || []).join('\n'),
    joint_stress: joints,
  }
}

function lines(text: string): string[] {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
}

function slotUrl(data: ExerciseDetail | null, role: string): string | undefined {
  return data?.slots.find((s) => s.role === role)?.url || undefined
}

export function ExerciseDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const demoFileRef = useRef<HTMLInputElement>(null)
  const highlightFileRef = useRef<HTMLInputElement>(null)
  const frameFileRef = useRef<HTMLInputElement>(null)
  const [data, setData] = useState<ExerciseDetail | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [mediaBusy, setMediaBusy] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiDraftPreview, setAiDraftPreview] = useState<AiDraftResult | null>(null)
  const [aiPick, setAiPick] = useState<Record<string, boolean>>({})
  const [frameFlip, setFrameFlip] = useState<'start' | 'end'>('start')
  const [demoDragging, setDemoDragging] = useState(false)
  const [cropFile, setCropFile] = useState<File | null>(null)
  const [cropRole, setCropRole] = useState<UploadRole>('start')
  const [pendingFrameRole, setPendingFrameRole] = useState<'start' | 'end'>('start')
  const [highlightPreview, setHighlightPreview] = useState(false)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchExerciseDetail(id)
      .then((res) => {
        if (!alive) return
        setData(res)
        setForm(toForm(res))
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : '加载失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [id])

  const demoUrl = useMemo(() => mediaSrc(slotUrl(data, 'demo')), [data])
  const highlightUrl = useMemo(() => mediaSrc(slotUrl(data, 'highlight_video')), [data])
  const startUrl = useMemo(() => mediaSrc(slotUrl(data, 'start')), [data])
  const endUrl = useMemo(() => mediaSrc(slotUrl(data, 'end')), [data])
  const subOptions = form?.muscle ? SUB_REGIONS[form.muscle] || [] : []

  useEffect(() => {
    if (demoUrl || !startUrl || !endUrl) return
    const timer = window.setInterval(() => {
      setFrameFlip((prev) => (prev === 'start' ? 'end' : 'start'))
    }, 1200)
    return () => window.clearInterval(timer)
  }, [demoUrl, startUrl, endUrl])

  function applyDetail(next: ExerciseDetail, msg?: string) {
    setData(next)
    setForm(toForm(next))
    if (msg) setNotice(msg)
  }

  async function onSave() {
    if (!form || !data) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const next = await updateExercise(data.id, {
        name_zh: form.name_zh.trim(),
        muscle: form.muscle,
        secondary_muscles: form.secondary_muscles.filter((m) => m !== form.muscle),
        sub_region: form.sub_region || null,
        movement_pattern: form.movement_pattern || null,
        gear: form.gear,
        modality: form.modality,
        coach_core: form.coach_core,
        needs_review: form.needs_review,
        slot_roles: form.slot_roles,
        instructions_zh: form.instructions.map((s) => s.trim()).filter(Boolean),
        cues_zh: lines(form.cues),
        common_mistakes_zh: lines(form.mistakes),
        aliases: lines(form.aliases),
        joint_stress: form.joint_stress,
      })
      applyDetail(next, '已保存并同步到 H5 与 AI 排课库')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function onAiDraft() {
    if (!data || !form) return
    setAiBusy(true)
    setError('')
    try {
      const draft = await fetchAiDraft(data.id)
      const hasInstr = form.instructions.some((s) => s.trim())
      const hasCues = Boolean(form.cues.trim())
      const hasMistakes = Boolean(form.mistakes.trim())
      const hasAliases = Boolean(form.aliases.trim())
      setAiPick({
        muscle: Boolean(draft.muscle && draft.muscle !== form.muscle),
        sub_region: Boolean(draft.sub_region && draft.sub_region !== form.sub_region),
        movement_pattern: Boolean(draft.movement_pattern && draft.movement_pattern !== form.movement_pattern),
        gear: Boolean(draft.gear && draft.gear !== form.gear),
        modality: Boolean(draft.modality && draft.modality !== form.modality),
        instructions: !hasInstr && Boolean(draft.instructions_zh?.length),
        cues: !hasCues && Boolean(draft.cues_zh?.length),
        mistakes: !hasMistakes && Boolean(draft.common_mistakes_zh?.length),
        aliases: !hasAliases && Boolean(draft.aliases?.length),
        joint_stress: Object.values(form.joint_stress).every((v) => !v || v === 'low'),
      })
      setAiDraftPreview(draft)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'AI 诊断失败')
    } finally {
      setAiBusy(false)
    }
  }

  function applyAiDraft() {
    if (!form || !aiDraftPreview) return
    const d = aiDraftPreview
    const next = { ...form }
    const applied: string[] = []
    if (aiPick.muscle && d.muscle) {
      next.muscle = d.muscle
      applied.push('主部位')
    }
    if (aiPick.sub_region && d.sub_region) {
      next.sub_region = d.sub_region
      applied.push('细分部位')
    }
    if (aiPick.movement_pattern && d.movement_pattern) {
      next.movement_pattern = d.movement_pattern
      applied.push('动作模式')
    }
    if (aiPick.gear && d.gear) {
      next.gear = d.gear
      applied.push('器械')
    }
    if (aiPick.modality && d.modality) {
      next.modality = d.modality
      applied.push('类型')
    }
    if (aiPick.instructions && d.instructions_zh?.length) {
      next.instructions = [...d.instructions_zh]
      applied.push('动作步骤')
    }
    if (aiPick.cues && d.cues_zh?.length) {
      next.cues = d.cues_zh.join('\n')
      applied.push('发力提示')
    }
    if (aiPick.mistakes && d.common_mistakes_zh?.length) {
      next.mistakes = d.common_mistakes_zh.join('\n')
      applied.push('常见错误')
    }
    if (aiPick.aliases && d.aliases?.length) {
      next.aliases = d.aliases.join('\n')
      applied.push('别名')
    }
    if (aiPick.joint_stress && d.joint_stress) {
      next.joint_stress = { ...form.joint_stress, ...d.joint_stress }
      applied.push('关节风险')
    }
    if (d.needs_review) next.needs_review = true
    setForm(next)
    setAiDraftPreview(null)
    if (applied.length) {
      setNotice(`已应用：${applied.join('、')}。核对后点右上角「保存并同步」即可`)
    }
  }

  function needsCrop(file: File) {
    const type = file.type || ''
    const name = file.name.toLowerCase()
    if (type.includes('gif') || name.endsWith('.gif')) return false
    if (type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(name)) return false
    return type.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(name)
  }

  async function uploadForRole(role: UploadRole, file: File) {
    if (!data) return
    setMediaBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await uploadExerciseMedia(data.id, role, file, true)
      applyDetail(next, `「${ROLE_LABELS[role] || role}」已上传并生效`)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '上传失败')
    } finally {
      setMediaBusy(false)
      setCropFile(null)
      if (demoFileRef.current) demoFileRef.current.value = ''
      if (highlightFileRef.current) highlightFileRef.current.value = ''
      if (frameFileRef.current) frameFileRef.current.value = ''
    }
  }

  async function onPickFile(role: UploadRole, file: File | null) {
    if (!file || !data) return
    if (needsCrop(file)) {
      setCropRole(role)
      setCropFile(file)
      return
    }
    await uploadForRole(role, file)
  }

  async function onClearRole(role: UploadRole, label: string) {
    if (!data || !slotUrl(data, role)) return
    if (!window.confirm(`清空「${label}」？会立刻从 H5 移除，动作本身仍保留。`)) return
    setMediaBusy(true)
    setError('')
    try {
      const next = await clearExerciseSlot(data.id, role)
      applyDetail(next, `已清空「${label}」`)
      if (role === 'highlight_video') setHighlightPreview(false)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '清空失败')
    } finally {
      setMediaBusy(false)
    }
  }

  async function onToggleH5Visibility() {
    if (!data || !form) return
    const hide = data.is_valid_exercise !== false
    const msg = hide
      ? '确认从 H5 下架？用户搜不到、AI 也不再排这个动作，后台仍可恢复。'
      : '确认重新上架到 H5？'
    if (!window.confirm(msg)) return
    setSaving(true)
    setError('')
    try {
      const next = await updateExercise(data.id, { is_valid_exercise: !hide })
      applyDetail(next, hide ? '已从 H5 下架（后台仍可见）' : '已重新上架到 H5')
      if (hide) navigate(peekExercisesReturn())
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setSaving(false)
    }
  }

  function onDemoDrag(e: DragEvent, over: boolean) {
    e.preventDefault()
    e.stopPropagation()
    setDemoDragging(over)
  }

  async function onDemoDrop(e: DragEvent) {
    e.preventDefault()
    e.stopPropagation()
    setDemoDragging(false)
    const file = e.dataTransfer.files?.[0] || null
    await onPickFile('demo', file)
  }

  if (loading) {
    return (
      <div className="ex-detail">
        <div className="state">加载动作详情…</div>
      </div>
    )
  }
  if (error && !data) {
    return (
      <div className="ex-detail">
        <div className="state error">{error}</div>
        <button type="button" className="secondary" onClick={() => navigate(peekExercisesReturn())}>
          返回列表
        </button>
      </div>
    )
  }
  if (!data || !form) return null

  const listReturn = peekExercisesReturn()
  const frameShowUrl = frameFlip === 'end' && endUrl ? endUrl : startUrl
  const hasDemo = Boolean(demoUrl)
  const hasFrames = Boolean(startUrl || endUrl)

  return (
    <div className="ex-detail">
      {cropFile ? (
        <ImageCropModal
          file={cropFile}
          title={`裁剪「${ROLE_LABELS[cropRole] || cropRole}」`}
          onCancel={() => setCropFile(null)}
          onConfirm={(file) => {
            void uploadForRole(cropRole, file)
          }}
        />
      ) : null}

      {highlightPreview && highlightUrl ? (
        <div
          className="hl-modal"
          role="dialog"
          aria-modal="true"
          onClick={() => setHighlightPreview(false)}
        >
          <div className="hl-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="hl-modal-head">
              <strong>有声教学视频</strong>
              <button type="button" className="secondary" onClick={() => setHighlightPreview(false)}>
                关闭
              </button>
            </div>
            <video src={highlightUrl} controls autoPlay playsInline />
          </div>
        </div>
      ) : null}

      <div className="nav-row">
        <button type="button" className="back-btn" onClick={() => navigate(listReturn)}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path
              d="M12.5 4.5 7 10l5.5 5.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          返回动作库
        </button>
        <div className="crumbs">
          <Link className="crumb" to={listReturn}>
            动作库
          </Link>
          <span className="crumb-sep">/</span>
          <span className="crumb current">#{data.id}</span>
        </div>
      </div>

      <div className="head">
        <div>
          <div className="eyebrow">Exercise Editor · #{data.id}</div>
          <h1>{form.name_zh || data.name_zh}</h1>
          <div className="sub">
            {data.name_en}
            {data.fdb_id ? ` · ${data.fdb_id}` : ''}
            {form.coach_core ? ' · 精选主力' : ''}
            {data.is_valid_exercise === false ? ' · 已从 H5 下架' : ''}
          </div>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="secondary ai-draft"
            disabled={aiBusy}
            onClick={onAiDraft}
            title="AI 对比诊断分类并按需补充空白文案（不直接覆盖现有视频要点）"
          >
            {aiBusy ? '诊断中…' : 'AI 诊断与补充'}
          </button>
          <button
            type="button"
            className="secondary danger"
            disabled={saving}
            onClick={() => void onToggleH5Visibility()}
            title={data.is_valid_exercise === false ? '重新上架到 H5' : '从 H5 下架（仍留后台）'}
          >
            {data.is_valid_exercise === false ? '重新上架 H5' : '从 H5 下架'}
          </button>
          <button
            type="button"
            className="primary"
            disabled={saving}
            onClick={onSave}
            title="保存右侧所有分类与文案并实时同步到 H5 与 AI 排课"
          >
            {saving ? '保存中…' : '保存并同步'}
          </button>
        </div>
      </div>

      {error ? <div className="banner error">{error}</div> : null}
      {notice ? <div className="banner ok">{notice}</div> : null}

      <div className="detail-grid">
        <section className="panel media-panel">
          <div className="panel-head">
            <strong>动作示范</strong>
            <span className={`status ${hasDemo ? '' : 'wait'}`}>{hasDemo ? '已就绪' : '待补'}</span>
          </div>

          <div
            className={`demo-stage ${demoDragging ? 'drag-over' : ''} ${!hasDemo && !hasFrames ? 'empty' : ''}`}
            onDragEnter={(e) => onDemoDrag(e, true)}
            onDragOver={(e) => onDemoDrag(e, true)}
            onDragLeave={(e) => onDemoDrag(e, false)}
            onDrop={(e) => void onDemoDrop(e)}
          >
            {hasDemo ? (
              demoUrl!.match(/\.(mp4|webm|mov)(\?|$)/i) ? (
                <video key={demoUrl} src={demoUrl!} muted loop playsInline autoPlay />
              ) : (
                <img key={demoUrl} src={demoUrl!} alt="" />
              )
            ) : hasFrames ? (
              frameShowUrl ? (
                <img key={frameShowUrl} src={frameShowUrl} alt="" />
              ) : (
                <div className="demo-empty">暂无预览</div>
              )
            ) : (
              <div className="demo-empty">
                <b>拖拽 GIF / MP4 到此处</b>
                <span>或点击下方上传；GIF 会自动转轻量循环示范</span>
              </div>
            )}
          </div>

          <div className="media-actions">
            <button
              type="button"
              className="secondary"
              disabled={mediaBusy}
              onClick={() => demoFileRef.current?.click()}
            >
              {mediaBusy ? '处理中…' : hasDemo ? '替换示范' : '上传示范'}
            </button>
            {hasDemo ? (
              <button
                type="button"
                className="secondary danger"
                disabled={mediaBusy}
                onClick={() => void onClearRole('demo', '动作示范')}
              >
                清空
              </button>
            ) : null}
            {!hasDemo && startUrl && endUrl ? (
              <span className="slot-hint">无循环示范时自动轮播起止静图</span>
            ) : null}
            <input
              ref={demoFileRef}
              type="file"
              hidden
              accept="video/*,image/gif,.gif,.mp4,.webm,.mov"
              onChange={(e) => void onPickFile('demo', e.target.files?.[0] || null)}
            />
          </div>

          <div className={`highlight-strip ${highlightUrl ? 'ready' : ''}`}>
            {highlightUrl ? (
              <>
                <div className="highlight-meta">
                  <b>有声教学视频</b>
                  <span>可选 · 教练卡优先播</span>
                </div>
                <div className="highlight-actions">
                  <button type="button" className="secondary" onClick={() => setHighlightPreview(true)}>
                    ▶ 预览
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={mediaBusy}
                    onClick={() => highlightFileRef.current?.click()}
                  >
                    替换
                  </button>
                  <button
                    type="button"
                    className="secondary danger"
                    disabled={mediaBusy}
                    onClick={() => void onClearRole('highlight_video', '有声教学视频')}
                  >
                    删除
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="highlight-meta">
                  <b>有声教学视频（可选）</b>
                  <span>未上传</span>
                </div>
                <button
                  type="button"
                  className="secondary"
                  disabled={mediaBusy}
                  onClick={() => highlightFileRef.current?.click()}
                >
                  ＋ 上传
                </button>
              </>
            )}
            <input
              ref={highlightFileRef}
              type="file"
              hidden
              accept="video/*,.mp4,.webm,.mov"
              onChange={(e) => void onPickFile('highlight_video', e.target.files?.[0] || null)}
            />
          </div>

          {hasDemo ? (
            <div className="legacy-frames cover-only">
              <div className="cover-frame-row">
                <div className="frame-thumb">
                  {startUrl ? <img src={startUrl} alt="" /> : <span>空</span>}
                </div>
                <div className="cover-frame-meta">
                  <b>列表封面图（自动截帧）</b>
                  <div className="frame-actions">
                    <button
                      type="button"
                      className="secondary"
                      disabled={mediaBusy}
                      onClick={() => {
                        setPendingFrameRole('start')
                        frameFileRef.current?.click()
                      }}
                    >
                      {startUrl ? '替换' : '上传'}
                    </button>
                    {startUrl ? (
                      <button
                        type="button"
                        className="secondary danger"
                        disabled={mediaBusy}
                        onClick={() => void onClearRole('start', '列表封面图')}
                      >
                        清空
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <details className="legacy-frames">
              <summary>
                静态起止图（兜底）· {[startUrl, endUrl].filter(Boolean).length}/2
              </summary>
              <div className="frame-grid">
                {(['start', 'end'] as const).map((role) => {
                  const url = role === 'start' ? startUrl : endUrl
                  return (
                    <div key={role} className="frame-card">
                      <div className="frame-thumb">
                        {url ? <img src={url} alt="" /> : <span>空</span>}
                      </div>
                      <div className="frame-meta">
                        <b>{ROLE_LABELS[role] || role}</b>
                        <div className="frame-actions">
                          <button
                            type="button"
                            className="secondary"
                            disabled={mediaBusy}
                            onClick={() => {
                              setPendingFrameRole(role)
                              frameFileRef.current?.click()
                            }}
                          >
                            {url ? '替换' : '上传'}
                          </button>
                          {url ? (
                            <button
                              type="button"
                              className="secondary danger"
                              disabled={mediaBusy}
                              onClick={() => void onClearRole(role, ROLE_LABELS[role] || role)}
                            >
                              清空
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </details>
          )}
          <input
            ref={frameFileRef}
            type="file"
            hidden
            accept="image/*,.jpg,.jpeg,.png,.webp,.gif"
            onChange={(e) => void onPickFile(pendingFrameRole, e.target.files?.[0] || null)}
          />
        </section>

        <section className="panel">
          <div className="form-section">
            <div className="form-title">基础信息</div>
            <div className="form-grid">
              <div className="form-control">
                <label>中文名</label>
                <input
                  value={form.name_zh}
                  onChange={(e) => setForm({ ...form, name_zh: e.target.value })}
                />
              </div>
              <div className="form-control">
                <label>精选主力（H5 & AI 优先推荐）</label>
                <select
                  value={form.coach_core ? '1' : '0'}
                  onChange={(e) => setForm({ ...form, coach_core: e.target.value === '1' })}
                >
                  <option value="1">是 · 精选主力</option>
                  <option value="0">否 · 普通入库</option>
                </select>
              </div>
              <div className="form-control">
                <label>主练部位</label>
                <select
                  value={form.muscle}
                  onChange={(e) => {
                    const nextMuscle = e.target.value
                    setForm({
                      ...form,
                      muscle: nextMuscle,
                      secondary_muscles: form.secondary_muscles.filter((m) => m !== nextMuscle),
                      sub_region: '',
                    })
                  }}
                >
                  {MUSCLES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-control">
                <label>器械</label>
                <select
                  value={form.gear}
                  onChange={(e) => setForm({ ...form, gear: e.target.value })}
                >
                  {GEARS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                  {form.gear && !(GEARS as readonly string[]).includes(form.gear) ? (
                    <option value={form.gear}>{form.gear}（旧值）</option>
                  ) : null}
                </select>
              </div>
              <div className="form-control span-2">
                <label>协同部位（可多选）</label>
                <div className="chip-row">
                  {BODY_MUSCLES.filter((m) => m !== form.muscle).map((m) => {
                    const on = form.secondary_muscles.includes(m)
                    return (
                      <button
                        key={m}
                        type="button"
                        className={`chip-toggle ${on ? 'on' : ''}`}
                        onClick={() =>
                          setForm({
                            ...form,
                            secondary_muscles: on
                              ? form.secondary_muscles.filter((x) => x !== m)
                              : [...form.secondary_muscles, m],
                          })
                        }
                      >
                        {m}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="form-control span-2">
                <label>靶区细分（可多选）</label>
                <div className="chip-row">
                  {subOptions.map((s) => {
                    const on = parseSubRegions(form.sub_region).includes(s)
                    return (
                      <button
                        key={s}
                        type="button"
                        className={`chip-toggle ${on ? 'on' : ''}`}
                        onClick={() =>
                          setForm({ ...form, sub_region: toggleSubRegion(form.sub_region, s) })
                        }
                      >
                        {s}
                      </button>
                    )
                  })}
                  {!subOptions.length ? (
                    <span className="field-hint">当前主部位暂无细分选项</span>
                  ) : null}
                </div>
              </div>
            </div>
          </div>

          <div className="form-section">
            <div className="form-grid">
              <div className="form-control">
                <label>发力提示 · Cues（每行一条）</label>
                <textarea
                  value={form.cues}
                  onChange={(e) => setForm({ ...form, cues: e.target.value })}
                />
              </div>
              <div className="form-control">
                <label>常见错误 · Mistakes（每行一条）</label>
                <textarea
                  value={form.mistakes}
                  onChange={(e) => setForm({ ...form, mistakes: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="form-section">
            <div className="form-title">口语别名（每行一个）</div>
            <textarea
              value={form.aliases}
              onChange={(e) => setForm({ ...form, aliases: e.target.value })}
              placeholder={'平板卧推\n杠铃推胸'}
            />
          </div>

          <details className="form-section adv-block">
            <summary>高级属性（AI 排课与避伤用）</summary>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <div className="form-control span-2">
                <label>动作定位</label>
                <div className="chip-row">
                  {PLAN_SLOT_ROLES.map((role) => {
                    const on = form.slot_roles.includes(role.value)
                    return (
                      <button
                        key={role.value}
                        type="button"
                        className={`chip-toggle ${on ? 'on' : ''}`}
                        onClick={() =>
                          setForm({
                            ...form,
                            slot_roles: on
                              ? form.slot_roles.filter((x) => x !== role.value)
                              : [...form.slot_roles, role.value],
                          })
                        }
                      >
                        {role.label}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="form-control">
                <label>训练模态</label>
                <select
                  value={form.modality}
                  onChange={(e) => setForm({ ...form, modality: e.target.value })}
                >
                  {MODALITIES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-control">
                <label>待复核</label>
                <select
                  value={form.needs_review ? '1' : '0'}
                  onChange={(e) => setForm({ ...form, needs_review: e.target.value === '1' })}
                >
                  <option value="0">否 · 已核对</option>
                  <option value="1">是 · 待修</option>
                </select>
              </div>
              <div className="form-control span-2">
                <label>生物力学动作模式</label>
                <select
                  value={form.movement_pattern}
                  onChange={(e) => setForm({ ...form, movement_pattern: e.target.value })}
                >
                  <option value="">未指定</option>
                  {MOVEMENT_PATTERNS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-title" style={{ marginTop: 16 }}>
              关节风险
            </div>
            <div className="risk-grid edit">
              {JOINT_KEYS.map((joint) => (
                <label key={joint} className={`risk-chip ${form.joint_stress[joint] || ''}`}>
                  <b>{JOINT_LABELS[joint]}</b>
                  <select
                    value={form.joint_stress[joint] || 'low'}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        joint_stress: { ...form.joint_stress, [joint]: e.target.value },
                      })
                    }
                  >
                    {Object.entries(LEVEL_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>

            <div className="form-title" style={{ marginTop: 16 }}>
              动作步骤
            </div>
            <div className="steps">
              {form.instructions.map((step, idx) => (
                <div className="step" key={idx}>
                  <i className="num">{idx + 1}</i>
                  <input
                    value={step}
                    onChange={(e) => {
                      const next = [...form.instructions]
                      next[idx] = e.target.value
                      setForm({ ...form, instructions: next })
                    }}
                    placeholder={`第 ${idx + 1} 步`}
                  />
                  <button
                    type="button"
                    className="step-del"
                    title="删除此步"
                    onClick={() => {
                      const next = form.instructions.filter((_, i) => i !== idx)
                      setForm({ ...form, instructions: next.length ? next : [''] })
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="secondary"
              style={{ marginTop: 10 }}
              onClick={() => setForm({ ...form, instructions: [...form.instructions, ''] })}
            >
              ＋ 新增一步
            </button>
          </details>
        </section>
      </div>

      {aiDraftPreview ? (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 80,
            background: 'rgba(0,0,0,0.65)',
            display: 'grid',
            placeItems: 'center',
            padding: 16,
          }}
          role="dialog"
          aria-modal="true"
        >
          <div
            style={{
              width: '100%',
              maxWidth: 620,
              maxHeight: '85vh',
              overflowY: 'auto',
              background: 'var(--surface, #161a18)',
              border: '1px solid var(--line, #2a302c)',
              borderRadius: 14,
              padding: 20,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 17 }}>AI 诊断与补充</h2>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-2)' }}>
                  分类有差异默认勾选纠偏；文案类默认仅补空白，已有内容（如视频提取）默认保留。
                </p>
              </div>
              <button type="button" className="secondary" onClick={() => setAiDraftPreview(null)}>
                关闭
              </button>
            </div>

            {aiDraftPreview.confidence_note ? (
              <div className="banner" style={{ marginBottom: 12 }}>
                {aiDraftPreview.confidence_note}
              </div>
            ) : null}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {[
                { key: 'muscle', label: '主部位', cur: form.muscle || '空', next: aiDraftPreview.muscle },
                { key: 'sub_region', label: '细分部位', cur: form.sub_region || '空', next: aiDraftPreview.sub_region },
                {
                  key: 'movement_pattern',
                  label: '动作模式',
                  cur: form.movement_pattern || '空',
                  next: aiDraftPreview.movement_pattern,
                },
                { key: 'gear', label: '器械', cur: form.gear || '空', next: aiDraftPreview.gear },
                { key: 'modality', label: '训练类型', cur: form.modality || '空', next: aiDraftPreview.modality },
                {
                  key: 'instructions',
                  label: '动作步骤',
                  cur: form.instructions.some((s) => s.trim()) ? '已有内容（保留）' : '空',
                  next: aiDraftPreview.instructions_zh?.join(' / '),
                },
                {
                  key: 'cues',
                  label: '发力提示',
                  cur: form.cues.trim() ? '已有内容（保留）' : '空',
                  next: aiDraftPreview.cues_zh?.join('；'),
                },
                {
                  key: 'mistakes',
                  label: '常见错误',
                  cur: form.mistakes.trim() ? '已有内容（保留）' : '空',
                  next: aiDraftPreview.common_mistakes_zh?.join('；'),
                },
                {
                  key: 'aliases',
                  label: '口语别名',
                  cur: form.aliases.trim() ? '已有内容（保留）' : '空',
                  next: aiDraftPreview.aliases?.join('、'),
                },
              ].map((item) => {
                if (!item.next) return null
                const checked = Boolean(aiPick[item.key])
                return (
                  <label
                    key={item.key}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: `1px solid ${checked ? 'var(--accent, #c4fa70)' : 'var(--line, #2a302c)'}`,
                      background: 'var(--bg, #101411)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => setAiPick((p) => ({ ...p, [item.key]: e.target.checked }))}
                    />
                    <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <strong>{item.label}</strong>
                        <span style={{ fontSize: 12, color: 'var(--text-2)' }}>当前：{item.cur}</span>
                      </div>
                      <div style={{ marginTop: 4, color: 'var(--accent, #c4fa70)', fontSize: 12.5 }}>
                        AI 建议：{item.next}
                      </div>
                    </div>
                  </label>
                )
              })}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="secondary" onClick={() => setAiDraftPreview(null)}>
                取消
              </button>
              <button type="button" className="primary" onClick={applyAiDraft}>
                应用所选
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
