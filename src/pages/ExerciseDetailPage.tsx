import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ImageCropModal } from '../components/ImageCropModal'
import {
  clearExerciseSlot,
  fetchAiDraft,
  fetchExerciseDetail,
  mediaSrc,
  publishMedia,
  rollbackMedia,
  updateExercise,
  uploadExerciseMedia,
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

function toForm(data: ExerciseDetail): FormState {
  const joints: Record<string, string> = {}
  for (const key of JOINT_KEYS) joints[key] = data.joint_stress?.[key] || 'low'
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
    instructions: [...(data.instructions_zh || []), '', '', '', ''].slice(0, 4),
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

export function ExerciseDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const fileRef = useRef<HTMLInputElement>(null)
  const [data, setData] = useState<ExerciseDetail | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [mediaBusy, setMediaBusy] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [activeRole, setActiveRole] = useState('demo')
  const [autoFlip, setAutoFlip] = useState(false)
  const [cropFile, setCropFile] = useState<File | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchExerciseDetail(id)
      .then((res) => {
        if (!alive) return
        setData(res)
        setForm(toForm(res))
        const preferred =
          res.slots.find((s) => (s.role === 'demo' || s.role === 'highlight_video') && s.url)?.role ||
          res.slots.find((s) => s.role !== 'tip' && s.url)?.role ||
          'demo'
        setActiveRole(preferred)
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

  const activeSlot = data?.slots.find((s) => s.role === activeRole)
  const startUrl = useMemo(
    () => mediaSrc(data?.slots.find((s) => s.role === 'start')?.url),
    [data],
  )
  const endUrl = useMemo(
    () => mediaSrc(data?.slots.find((s) => s.role === 'end')?.url),
    [data],
  )
  const previewUrl = mediaSrc(activeSlot?.url)
  const subOptions = form?.muscle ? SUB_REGIONS[form.muscle] || [] : []

  useEffect(() => {
    if (!autoFlip || !startUrl || !endUrl) return
    if (activeRole !== 'start' && activeRole !== 'end') return
    const timer = window.setInterval(() => {
      setActiveRole((prev) => (prev === 'start' ? 'end' : 'start'))
    }, 1200)
    return () => window.clearInterval(timer)
  }, [autoFlip, startUrl, endUrl, activeRole])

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
        needs_review: false,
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
      const filled: string[] = ['步骤', '发力提示', '常见错误', '关节风险']
      const next = {
        ...form,
        aliases: draft.aliases.join('\n') || form.aliases,
        instructions: [...draft.instructions_zh, '', '', '', ''].slice(0, 4),
        cues: draft.cues_zh.join('\n'),
        mistakes: draft.common_mistakes_zh.join('\n'),
        joint_stress: { ...form.joint_stress, ...draft.joint_stress },
      }
      if (!form.muscle && draft.muscle) {
        next.muscle = draft.muscle
        filled.push('部位')
      }
      if (!form.sub_region && draft.sub_region) {
        next.sub_region = draft.sub_region
        filled.push('靶区')
      }
      if (!form.movement_pattern && draft.movement_pattern) {
        next.movement_pattern = draft.movement_pattern
        filled.push('动作模式')
      }
      if (!form.gear && draft.gear) {
        next.gear = draft.gear
        filled.push('器械')
      }
      if (!form.modality && draft.modality) {
        next.modality = draft.modality
        filled.push('模态')
      }
      if (draft.needs_review) next.needs_review = true
      setForm(next)
      const note = draft.confidence_note ? ` · ${draft.confidence_note}` : ''
      setNotice(`AI 已预填：${filled.join('、')}。核对后点右上角「保存」即可${note}`)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'AI 补全失败')
    } finally {
      setAiBusy(false)
    }
  }

  function needsCrop(file: File) {
    const type = file.type || ''
    const name = file.name.toLowerCase()
    if (type.includes('gif') || name.endsWith('.gif')) return false
    if (type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(name)) return false
    return type.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(name)
  }

  async function uploadPicked(file: File) {
    if (!data) return
    setMediaBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await uploadExerciseMedia(data.id, activeRole, file, true)
      applyDetail(next, `「${ROLE_LABELS[activeRole] || activeRole}」已上传并生效`)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '上传失败')
    } finally {
      setMediaBusy(false)
      setCropFile(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function onPickFile(file: File | null) {
    if (!file || !data) return
    if (needsCrop(file)) {
      setCropFile(file)
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    await uploadPicked(file)
  }

  async function onPublishDraft() {
    const mediaId = activeSlot?.draft?.media_id
    if (!mediaId || !data) return
    setMediaBusy(true)
    setError('')
    try {
      const next = await publishMedia(mediaId)
      applyDetail(next, '草稿已发布')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '发布失败')
    } finally {
      setMediaBusy(false)
    }
  }

  async function onRollback() {
    if (!data || !activeSlot) return
    const target =
      activeSlot.draft?.media_id ||
      activeSlot.rollback_media_id ||
      activeSlot.published?.media_id ||
      activeSlot.media_id
    if (!target) {
      setError('没有可回滚的版本')
      return
    }
    setMediaBusy(true)
    setError('')
    try {
      const next = await rollbackMedia(target)
      applyDetail(next, '已恢复上一版素材')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '回滚失败')
    } finally {
      setMediaBusy(false)
    }
  }

  async function onClearSlot() {
    if (!data || !activeSlot?.url) return
    const label = ROLE_LABELS[activeRole] || activeRole
    if (!window.confirm(`清空「${label}」素材？会立刻从 H5 移除，动作本身仍保留。`)) return
    setMediaBusy(true)
    setError('')
    try {
      const next = await clearExerciseSlot(data.id, activeRole)
      applyDetail(next, `已清空「${label}」素材`)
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
  const primarySlots = (['demo', 'highlight_video'] as const)
    .map((role) => data.slots.find((s) => s.role === role))
    .filter((s): s is NonNullable<typeof s> => Boolean(s))
  const frameSlots = (['start', 'end'] as const)
    .map((role) => data.slots.find((s) => s.role === role))
    .filter((s): s is NonNullable<typeof s> => Boolean(s))
  const videoReadyCount = primarySlots.filter((s) => s.url).length

  return (
    <div className="ex-detail">
      {cropFile ? (
        <ImageCropModal
          file={cropFile}
          title={`裁剪「${ROLE_LABELS[activeRole] || activeRole}」`}
          onCancel={() => setCropFile(null)}
          onConfirm={(file) => {
            void uploadPicked(file)
          }}
        />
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
            title="AI 预填步骤、提示、错误和空着的分类"
          >
            {aiBusy ? '生成中…' : 'AI 预填'}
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
        <section className="panel">
          <div className="panel-head">
            <strong>示范素材（与工坊同构）</strong>
            <span className={`status ${videoReadyCount === 0 ? 'wait' : ''}`}>
              主视频 {videoReadyCount} / 2
            </span>
          </div>
          <div className="panel-note">
            H5 动作页优先播「循环示范（静音循环 MP4/GIF）」，正文折叠播「教学视频（有声讲解）」。上传即刻生效；女性/专项计划的专属示范请直接在内容工坊挂计划，不覆盖总库。
          </div>
          <div className="media-preview">
            {previewUrl ? (
              previewUrl.match(/\.(mp4|webm|mov)(\?|$)/i) ? (
                <video src={previewUrl} muted loop playsInline autoPlay controls />
              ) : (
                <img src={previewUrl} alt="" />
              )
            ) : (
              '暂无预览'
            )}
          </div>
          <div className="slot-strip slot-strip-2">
            {primarySlots.map((slot) => (
              <button
                key={slot.role}
                type="button"
                className={`slot-card ${slot.url ? 'on' : ''} ${activeRole === slot.role ? 'active' : ''}`}
                onClick={() => {
                  setActiveRole(slot.role)
                  setAutoFlip(false)
                }}
              >
                <b>{ROLE_LABELS[slot.role] || slot.role}</b>
                <span>
                  {slot.url
                    ? slot.status === 'draft'
                      ? '有草稿待发'
                      : '已就绪'
                    : slot.role === 'demo'
                      ? '待上传 MP4/GIF'
                      : '可选有声视频'}
                </span>
              </button>
            ))}
          </div>
          <details className="legacy-frames">
            <summary>
              静态起止图兜底（无循环示范时 H5 轮播 · {frameSlots.filter((s) => s.url).length}/2）
            </summary>
            <div className="slot-strip slot-strip-2">
              {frameSlots.map((slot) => (
                <button
                  key={slot.role}
                  type="button"
                  className={`slot-card ${slot.url ? 'on' : ''} ${activeRole === slot.role ? 'active' : ''}`}
                  onClick={() => {
                    setActiveRole(slot.role)
                    setAutoFlip(false)
                  }}
                >
                  <b>{ROLE_LABELS[slot.role] || slot.role}</b>
                  <span>{slot.url ? '已就绪' : '空'}</span>
                </button>
              ))}
            </div>
          </details>
          <div className="media-actions">
            <span className="slot-hint">
              当前槽位：<b>{ROLE_LABELS[activeRole] || activeRole}</b>
              {activeSlot?.url ? ' · 上传新文件会直接替换（可撤回上一版）' : ' · 点击右侧上传'}
            </span>
            <button
              type="button"
              className="secondary"
              disabled={mediaBusy}
              onClick={() => fileRef.current?.click()}
            >
              {mediaBusy
                ? '处理中…'
                : activeSlot?.url
                  ? `替换「${ROLE_LABELS[activeRole] || activeRole}」`
                  : `上传「${ROLE_LABELS[activeRole] || activeRole}」`}
            </button>
            {activeSlot?.url ? (
              <button type="button" className="secondary danger" disabled={mediaBusy} onClick={onClearSlot}>
                清空此槽
              </button>
            ) : null}
            {activeSlot?.draft?.media_id ? (
              <button type="button" className="secondary" disabled={mediaBusy} onClick={onPublishDraft}>
                发布旧草稿
              </button>
            ) : null}
            {activeSlot?.can_rollback || activeSlot?.draft ? (
              <button type="button" className="secondary" disabled={mediaBusy} onClick={onRollback}>
                {activeSlot?.draft ? '丢弃草稿' : '撤回上一版'}
              </button>
            ) : null}
            {startUrl && endUrl ? (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setActiveRole('start')
                  setAutoFlip((v) => !v)
                }}
              >
                {autoFlip ? '暂停切帧' : '预览起止切帧'}
              </button>
            ) : null}
            <input
              ref={fileRef}
              type="file"
              hidden
              accept={
                activeRole === 'demo' || activeRole === 'highlight_video'
                  ? 'video/*,image/*,.gif'
                  : 'image/*,.gif'
              }
              onChange={(e) => onPickFile(e.target.files?.[0] || null)}
            />
          </div>
        </section>

        <section className="panel">
          <div className="form-section">
            <div className="form-title">标准分类与定位</div>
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
                <label>协同部位（可多选 · 同步 H5 发力小人 & AI 排课）</label>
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
                <span className="field-hint">用于区分主项复合 / 辅助分化 / 单关节孤立 / 热身拉伸</span>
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
              <details className="form-control span-2 adv-taxonomy">
                <summary>高级：生物力学动作模式（{form.movement_pattern || '未指定'}）</summary>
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
              </details>
            </div>
          </div>

          <div className="form-section">
            <div className="form-title">关节风险（标「高」将在 AI 排课时自动为受伤用户避开）</div>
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
          </div>

          <div className="form-section">
            <div className="form-title">动作步骤（H5 动作详情展示）</div>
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
                </div>
              ))}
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
            <div className="form-title">口语别名（每行一个；改名后旧名会自动保留）</div>
            <textarea
              value={form.aliases}
              onChange={(e) => setForm({ ...form, aliases: e.target.value })}
              placeholder="平板卧推&#10;杠铃推胸"
            />
          </div>
        </section>
      </div>
    </div>
  )
}
