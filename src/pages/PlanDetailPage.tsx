import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  createPlanBlock,
  createPlanExercise,
  deletePlanBlock,
  deletePlanExercise,
  fetchAdminPlanDetail,
  fetchExercises,
  mediaSrc,
  mergePlanBlocks,
  reorderPlanExercises,
  updateAdminPlan,
  updatePlanBlock,
  updatePlanExercise,
  uploadPlanCover,
  type AdminPlanBlock,
  type AdminPlanDetail,
  type AdminPlanExercise,
  type ExerciseListItem,
} from '../lib/api'
import { MUSCLES, PLAN_GEAR_TAGS, PLAN_SLOT_ROLES } from '../lib/exerciseUi'
import { PLAN_AUDIENCE_OPTIONS, PLAN_GOAL_TAGS, SCENE_TAGS } from '../lib/planScene'
import './PlanDetailPage.css'

const TARGET_MUSCLES = ['胸', '背', '肩', '臀', '腿', '臂', '核心'] as const

type MetaForm = {
  title: string
  subtitle: string
  author: string
  badge_label: string
  template_type: string
  scene_tag: string
  goal_tags: string[]
  audience: string
  level: string
  days_per_week: number
  minutes_min: string
  minutes_max: string
  muscle_tags: string[]
  split_summary: string
  gear_tags: string[]
  description: string
  is_published: boolean
  sort_order: number
}

type MediaPreview =
  | { kind: 'demo'; url: string }
  | { kind: 'highlight'; url: string }

function toMeta(plan: AdminPlanDetail): MetaForm {
  return {
    title: plan.title || '',
    subtitle: plan.subtitle || '',
    author: plan.author || '',
    badge_label: plan.badge_label || '',
    template_type: plan.template_type || 'framework',
    scene_tag: plan.scene_tag || '',
    goal_tags: [...(plan.goal_tags || [])],
    audience: plan.audience || '通用',
    level: plan.level || '',
    days_per_week: plan.days_per_week || 3,
    minutes_min: plan.minutes_min != null ? String(plan.minutes_min) : '',
    minutes_max: plan.minutes_max != null ? String(plan.minutes_max) : '',
    muscle_tags: [...(plan.muscle_tags || [])],
    split_summary: plan.split_summary || '',
    gear_tags: [...(plan.gear_tags || [])],
    description: plan.description || '',
    is_published: !!plan.is_published,
    sort_order: plan.sort_order || 0,
  }
}

function looksLikeImageUrl(raw: string) {
  const v = raw.trim()
  return /^https?:\/\//i.test(v)
}

function isLikelyImageMedia(url: string) {
  return /\.(jpe?g|png|webp|gif|avif|bmp|svg)(\?|#|$)/i.test(url)
}

function toggleTag(list: string[], tag: string) {
  return list.includes(tag) ? list.filter((x) => x !== tag) : [...list, tag]
}

function sameMeta(a: MetaForm, b: MetaForm) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function sortedExercises(list: AdminPlanExercise[]) {
  return [...list].sort((a, b) => a.order_index - b.order_index || a.id - b.id)
}

function rowMissingPrescription(ex: AdminPlanExercise) {
  return ex.target_sets == null || !String(ex.target_reps || '').trim()
}

function splitByWarmup(list: AdminPlanExercise[]) {
  const ordered = sortedExercises(list)
  return {
    warmups: ordered.filter((ex) => ex.role === 'warmup'),
    mains: ordered.filter((ex) => ex.role !== 'warmup'),
  }
}

function patchLocalExercise(
  plan: AdminPlanDetail,
  blockId: number,
  exId: number,
  patch: Partial<AdminPlanExercise>,
): AdminPlanDetail {
  return {
    ...plan,
    blocks: plan.blocks.map((b) =>
      b.id !== blockId
        ? b
        : {
            ...b,
            exercises: b.exercises.map((row) => (row.id === exId ? { ...row, ...patch } : row)),
          },
    ),
  }
}

export function PlanDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const coverRef = useRef<HTMLInputElement>(null)
  const [plan, setPlan] = useState<AdminPlanDetail | null>(null)
  const [meta, setMeta] = useState<MetaForm | null>(null)
  const [activeBlockId, setActiveBlockId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [coverUrlDraft, setCoverUrlDraft] = useState('')
  const [mergeTargetId, setMergeTargetId] = useState<number | ''>('')
  const [pickerQ, setPickerQ] = useState('')
  const [pickerHits, setPickerHits] = useState<ExerciseListItem[]>([])
  const [pickerForExId, setPickerForExId] = useState<number | null>(null)
  const [mediaPreview, setMediaPreview] = useState<MediaPreview | null>(null)
  const metaRef = useRef<MetaForm | null>(null)
  const planRef = useRef<AdminPlanDetail | null>(null)
  metaRef.current = meta
  planRef.current = plan

  async function reload(selectBlockId?: number | null, opts?: { resetMeta?: boolean }) {
    const detail = await fetchAdminPlanDetail(id)
    setPlan(detail)
    const currentMeta = metaRef.current
    const currentPlan = planRef.current
    const dirty = Boolean(currentMeta && currentPlan && !sameMeta(currentMeta, toMeta(currentPlan)))
    if (opts?.resetMeta || !dirty) {
      setMeta(toMeta(detail))
    }
    setCoverUrlDraft(detail.cover_url || '')
    const nextId =
      selectBlockId ??
      activeBlockId ??
      detail.blocks[0]?.id ??
      null
    const resolved =
      nextId && detail.blocks.some((b) => b.id === nextId)
        ? nextId
        : detail.blocks[0]?.id ?? null
    setActiveBlockId(resolved)
    return detail
  }

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchAdminPlanDetail(id)
      .then((detail) => {
        if (!alive) return
        setPlan(detail)
        setMeta(toMeta(detail))
        setCoverUrlDraft(detail.cover_url || '')
        const firstId = detail.blocks[0]?.id ?? null
        setActiveBlockId(firstId)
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

  const activeBlock: AdminPlanBlock | null = useMemo(() => {
    if (!plan || activeBlockId == null) return null
    return plan.blocks.find((b) => b.id === activeBlockId) || null
  }, [plan, activeBlockId])

  const orderedBlocks = useMemo(() => {
    if (!plan) return []
    return [...plan.blocks].sort((a, b) => a.order_index - b.order_index || a.id - b.id)
  }, [plan])

  const blockMusclesUnion = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const block of orderedBlocks) {
      for (const raw of block.muscles || []) {
        const name = String(raw || '').trim()
        if (!name || seen.has(name)) continue
        seen.add(name)
        out.push(name)
      }
    }
    return out
  }, [orderedBlocks])

  const metaDirty = useMemo(() => {
    if (!plan || !meta) return false
    return !sameMeta(meta, toMeta(plan))
  }, [plan, meta])

  const isFixed = plan?.template_type === 'fixed'
  const mergeCandidates = useMemo(() => {
    if (!plan || !activeBlock) return []
    return plan.blocks.filter((b) => b.id !== activeBlock.id)
  }, [plan, activeBlock])

  useEffect(() => {
    setMergeTargetId('')
  }, [activeBlock?.id])

  useEffect(() => {
    if (!pickerQ.trim()) {
      setPickerHits([])
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      fetchExercises({ q: pickerQ.trim(), page: 1, page_size: 8 })
        .then((res) => {
          if (alive) setPickerHits(res.items)
        })
        .catch(() => {
          if (alive) setPickerHits([])
        })
    }, 240)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [pickerQ])

  async function saveMeta() {
    if (!meta || !plan) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await updateAdminPlan(plan.id, {
        title: meta.title.trim(),
        subtitle: meta.subtitle.trim() || null,
        author: meta.author.trim() || null,
        badge_label: meta.badge_label.trim() || null,
        template_type: meta.template_type,
        level: meta.level || null,
        days_per_week: meta.days_per_week,
        minutes_min: meta.minutes_min ? Number(meta.minutes_min) : null,
        minutes_max: meta.minutes_max ? Number(meta.minutes_max) : null,
        muscle_tags: meta.muscle_tags,
        split_summary: meta.split_summary.trim() || null,
        gear_tags: meta.gear_tags,
        goal_tags: meta.goal_tags,
        audience: meta.audience || '通用',
        description: meta.description.trim() || null,
        scene_tag: meta.scene_tag.trim() || null,
        is_published: meta.is_published,
        sort_order: meta.sort_order,
      })
      await reload(activeBlockId, { resetMeta: true })
      setNotice('主信息已保存')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function onUploadCover(file: File | null) {
    if (!file || !plan) return
    setSaving(true)
    setError('')
    try {
      await uploadPlanCover(plan.id, file)
      await reload(activeBlockId)
      setNotice('封面已更新（横向压缩）')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '封面上传失败')
    } finally {
      setSaving(false)
      if (coverRef.current) coverRef.current.value = ''
    }
  }

  async function savePlanCoverUrl() {
    if (!plan) return
    const url = coverUrlDraft.trim()
    if (url && !looksLikeImageUrl(url)) {
      setError('封面外链需以 http:// 或 https:// 开头')
      return
    }
    setSaving(true)
    setError('')
    try {
      await updateAdminPlan(plan.id, { cover_url: url || null })
      await reload(activeBlockId)
      setNotice(url ? '封面外链已保存' : '已清空封面外链')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存封面外链失败')
    } finally {
      setSaving(false)
    }
  }

  async function addBlock() {
    if (!plan) return
    setSaving(true)
    setError('')
    try {
      const block = await createPlanBlock(plan.id, {
        title: `训练日 ${plan.blocks.length + 1}`,
        muscles: [],
      })
      await reload(block.id)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '新增板块失败')
    } finally {
      setSaving(false)
    }
  }

  async function saveBlock(patch: Partial<AdminPlanBlock>) {
    if (!activeBlock) return
    setSaving(true)
    setError('')
    try {
      await updatePlanBlock(activeBlock.id, {
        title: patch.title ?? activeBlock.title,
        muscles: patch.muscles ?? activeBlock.muscles,
        minutes_min: patch.minutes_min ?? activeBlock.minutes_min,
        minutes_max: patch.minutes_max ?? activeBlock.minutes_max,
        cover_url: patch.cover_url !== undefined ? patch.cover_url : activeBlock.cover_url,
        note: patch.note ?? activeBlock.note,
        order_index: patch.order_index ?? activeBlock.order_index,
      })
      await reload(activeBlock.id)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '板块保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function removeBlock(block: AdminPlanBlock) {
    if (!window.confirm(`删除板块「${block.title}」？`)) return
    setSaving(true)
    try {
      await deletePlanBlock(block.id)
      await reload(null)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '删除板块失败')
    } finally {
      setSaving(false)
    }
  }

  async function moveBlock(block: AdminPlanBlock, dir: -1 | 1) {
    if (!plan) return
    const sorted = [...plan.blocks].sort((a, b) => a.order_index - b.order_index)
    const idx = sorted.findIndex((b) => b.id === block.id)
    const swap = sorted[idx + dir]
    if (!swap) return
    setSaving(true)
    try {
      await updatePlanBlock(block.id, { order_index: swap.order_index })
      await updatePlanBlock(swap.id, { order_index: block.order_index })
      await reload(block.id)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '排序失败')
    } finally {
      setSaving(false)
    }
  }

  async function mergeActiveBlock() {
    if (!plan || !activeBlock || mergeTargetId === '') return
    const target = plan.blocks.find((b) => b.id === mergeTargetId)
    if (!target) return
    if (
      !window.confirm(
        `将「${activeBlock.title}」全部动作并入「${target.title}」，并删除空板块「${activeBlock.title}」？`,
      )
    ) {
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await mergePlanBlocks(plan.id, activeBlock.id, target.id)
      await reload(target.id)
      setMergeTargetId('')
      setNotice(`已合并到「${target.title}」`)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '合并板块失败')
    } finally {
      setSaving(false)
    }
  }

  async function fillBlankPrescription() {
    if (!activeBlock) return
    const blanks = activeBlock.exercises.filter(rowMissingPrescription)
    if (!blanks.length) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      for (const ex of blanks) {
        const warmup = ex.role === 'warmup'
        const patch: Record<string, unknown> = {}
        if (ex.target_sets == null) patch.target_sets = warmup ? 1 : 3
        if (!String(ex.target_reps || '').trim()) patch.target_reps = warmup ? '30秒' : '8-12'
        if (Object.keys(patch).length) await updatePlanExercise(ex.id, patch)
      }
      await reload(activeBlock.id)
      setNotice('已补齐空白组次')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '补齐组次失败')
    } finally {
      setSaving(false)
    }
  }

  async function addExercise() {
    if (!activeBlock || !plan) return
    setSaving(true)
    try {
      const lock = plan.template_type === 'fixed' ? 'fixed' : 'slot'
      await createPlanExercise(activeBlock.id, {
        role: 'main',
        lock_level: lock,
        target_sets: 3,
        target_reps: '8-12',
        warmup_sets: 0,
      })
      await reload(activeBlock.id)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '加动作行失败')
    } finally {
      setSaving(false)
    }
  }

  async function patchExercise(ex: AdminPlanExercise, patch: Record<string, unknown>) {
    setSaving(true)
    setError('')
    try {
      await updatePlanExercise(ex.id, patch)
      await reload(activeBlockId)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '动作行保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function commitExerciseOrder(nextIds: number[]) {
    if (!activeBlock) return
    setSaving(true)
    setError('')
    try {
      await reorderPlanExercises(activeBlock.id, nextIds)
      await reload(activeBlock.id)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '调序失败')
    } finally {
      setSaving(false)
    }
  }

  async function moveExerciseInSegment(
    segment: 'warmup' | 'main' | 'all',
    exId: number,
    dir: -1 | 1,
  ) {
    if (!activeBlock) return
    if (segment === 'all') {
      const ordered = sortedExercises(activeBlock.exercises)
      const idx = ordered.findIndex((row) => row.id === exId)
      const swap = ordered[idx + dir]
      if (idx < 0 || !swap) return
      const next = [...ordered]
      next[idx] = swap
      next[idx + dir] = ordered[idx]
      await commitExerciseOrder(next.map((row) => row.id))
      return
    }

    const { warmups, mains } = splitByWarmup(activeBlock.exercises)
    const list = segment === 'warmup' ? warmups : mains
    const idx = list.findIndex((row) => row.id === exId)
    const swap = list[idx + dir]
    if (idx < 0 || !swap) return
    const nextSeg = [...list]
    nextSeg[idx] = swap
    nextSeg[idx + dir] = list[idx]
    const nextIds =
      segment === 'warmup'
        ? [...nextSeg.map((row) => row.id), ...mains.map((row) => row.id)]
        : [...warmups.map((row) => row.id), ...nextSeg.map((row) => row.id)]
    await commitExerciseOrder(nextIds)
  }

  async function toggleExerciseRole(ex: AdminPlanExercise) {
    const nextRole = ex.role === 'warmup' ? 'main' : 'warmup'
    await patchExercise(ex, { role: nextRole })
  }

  async function removeExercise(ex: AdminPlanExercise) {
    if (!window.confirm('删除这一行动作？')) return
    setSaving(true)
    try {
      await deletePlanExercise(ex.id)
      await reload(activeBlockId)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '删除失败')
    } finally {
      setSaving(false)
    }
  }

  async function pickSku(ex: AdminPlanExercise, item: ExerciseListItem) {
    await patchExercise(ex, {
      exercise_id: item.id,
      exercise_name: item.name_zh,
    })
    setPickerForExId(null)
    setPickerQ('')
    setPickerHits([])
  }

  function openDemoPreview(ex: AdminPlanExercise) {
    const url = mediaSrc(ex.demo_url)
    if (!url) return
    setMediaPreview({ kind: 'demo', url })
  }

  function openHighlightPreview(ex: AdminPlanExercise) {
    const url = mediaSrc(ex.highlight_url)
    if (!url) return
    setMediaPreview({ kind: 'highlight', url })
  }

  function openThumbPreview(ex: AdminPlanExercise) {
    if (ex.demo_url) {
      openDemoPreview(ex)
      return
    }
    if (ex.highlight_url) {
      openHighlightPreview(ex)
    }
  }

  if (loading) return <div className="plan-detail state">加载计划…</div>
  if (error && !plan) {
    return (
      <div className="plan-detail">
        <Link to="/plans">← 返回列表</Link>
        <div className="state error">{error}</div>
      </div>
    )
  }
  if (!plan || !meta) return null

  const unsyncedMuscles = blockMusclesUnion.filter((m) => !meta.muscle_tags.includes(m))
  const blockCount = plan.blocks.length
  const cover = mediaSrc(plan.cover_url)
  const warmupRows = activeBlock ? splitByWarmup(activeBlock.exercises).warmups : []
  const mainRows = activeBlock ? splitByWarmup(activeBlock.exercises).mains : []
  const activeBlockIndex = activeBlock
    ? orderedBlocks.findIndex((b) => b.id === activeBlock.id)
    : -1
  const showFillBlanks = !!activeBlock?.exercises.some(rowMissingPrescription)

  function renderNameCell(ex: AdminPlanExercise) {
    const thumb = mediaSrc(ex.thumb_url)
    const canPreviewThumb = !!(ex.demo_url || ex.highlight_url)
    return (
      <div className="ex-name">
        {thumb ? (
          canPreviewThumb ? (
            <button
              type="button"
              className="ex-thumb-btn"
              title="预览视频"
              onClick={() => openThumbPreview(ex)}
            >
              <img src={thumb} alt="" />
            </button>
          ) : (
            <img src={thumb} alt="" />
          )
        ) : (
          <span className="ph" />
        )}
        <div>
          <div className="ex-name-row">
            <strong>{ex.exercise_name || '（空槽位）'}</strong>
            {ex.demo_url ? (
              <button
                type="button"
                className="media-badge demo"
                onClick={() => openDemoPreview(ex)}
              >
                示范
              </button>
            ) : null}
            {ex.highlight_url ? (
              <button
                type="button"
                className="media-badge highlight"
                onClick={() => openHighlightPreview(ex)}
              >
                教学
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="link"
            onClick={() => {
              setPickerForExId(ex.id)
              setPickerQ(ex.exercise_name || '')
            }}
          >
            选 SKU / 改
          </button>
          {pickerForExId === ex.id ? (
            <div className="picker">
              <input
                value={pickerQ}
                onChange={(e) => setPickerQ(e.target.value)}
                placeholder="搜动作名"
                autoFocus
              />
              <button
                type="button"
                className="link"
                onClick={() =>
                  void patchExercise(ex, {
                    exercise_id: null,
                    exercise_name: null,
                  }).then(() => {
                    setPickerForExId(null)
                    setPickerQ('')
                  })
                }
              >
                清空为槽位
              </button>
              <ul>
                {pickerHits.map((hit) => (
                  <li key={hit.id}>
                    <button type="button" onClick={() => void pickSku(ex, hit)}>
                      {hit.name_zh}
                      <span>{hit.muscle}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  function renderSetsRepsWarmup(ex: AdminPlanExercise) {
    if (!plan || !activeBlock) return null
    const warmup = ex.role === 'warmup'
    return (
      <>
        <td>
          <input
            className="num tiny"
            type="number"
            placeholder={warmup ? '1' : '3'}
            value={ex.target_sets ?? ''}
            onChange={(e) =>
              setPlan(
                patchLocalExercise(plan, activeBlock.id, ex.id, {
                  target_sets: e.target.value ? Number(e.target.value) : null,
                }),
              )
            }
            onBlur={(e) =>
              void patchExercise(ex, {
                target_sets: e.target.value ? Number(e.target.value) : null,
              })
            }
          />
        </td>
        <td>
          <input
            className="tiny reps"
            placeholder={warmup ? '如 30秒 / 10次' : '如 8-12'}
            value={ex.target_reps || ''}
            onChange={(e) =>
              setPlan(
                patchLocalExercise(plan, activeBlock.id, ex.id, {
                  target_reps: e.target.value,
                }),
              )
            }
            onBlur={(e) => void patchExercise(ex, { target_reps: e.target.value || null })}
          />
        </td>
        <td>
          {warmup ? (
            <span className="dash">—</span>
          ) : (
            <input
              className="num tiny"
              type="number"
              min={0}
              value={ex.warmup_sets}
              onChange={(e) =>
                setPlan(
                  patchLocalExercise(plan, activeBlock.id, ex.id, {
                    warmup_sets: Number(e.target.value) || 0,
                  }),
                )
              }
              onBlur={(e) =>
                void patchExercise(ex, { warmup_sets: Number(e.target.value) || 0 })
              }
            />
          )}
        </td>
      </>
    )
  }

  function renderOrderCell(
    segment: 'warmup' | 'main' | 'all',
    ex: AdminPlanExercise,
    index: number,
    total: number,
  ) {
    return (
      <td className="order-col">
        <div className="order-cell">
          <button
            type="button"
            disabled={saving || index <= 0}
            onClick={() => void moveExerciseInSegment(segment, ex.id, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            disabled={saving || index >= total - 1}
            onClick={() => void moveExerciseInSegment(segment, ex.id, 1)}
          >
            ↓
          </button>
        </div>
      </td>
    )
  }

  function renderFixedRows(rows: AdminPlanExercise[], segment: 'warmup' | 'main', label?: string) {
    if (!rows.length) return null
    return (
      <>
        {label ? (
          <tr className="ex-section-row">
            <td colSpan={7}>{label}</td>
          </tr>
        ) : null}
        {rows.map((ex, index) => (
          <tr key={ex.id}>
            {renderOrderCell(segment, ex, index, rows.length)}
            <td className="ex-cell">{renderNameCell(ex)}</td>
            <td>
              <button
                type="button"
                className="role-toggle"
                disabled={saving}
                onClick={() => void toggleExerciseRole(ex)}
              >
                {ex.role === 'warmup' ? '热身 ⇄ 正式' : '正式 ⇄ 热身'}
              </button>
            </td>
            {renderSetsRepsWarmup(ex)}
            <td>
              <button type="button" className="danger" onClick={() => void removeExercise(ex)}>
                删
              </button>
            </td>
          </tr>
        ))}
      </>
    )
  }

  function renderFrameworkRows() {
    if (!activeBlock) return null
    const rows = sortedExercises(activeBlock.exercises)
    return rows.map((ex, index) => (
      <tr key={ex.id}>
        {renderOrderCell('all', ex, index, rows.length)}
        <td className="ex-cell">{renderNameCell(ex)}</td>
        <td>
          <select
            value={ex.target_muscle || ''}
            onChange={(e) =>
              void patchExercise(ex, {
                target_muscle: e.target.value || null,
              })
            }
          >
            <option value="">未设</option>
            {TARGET_MUSCLES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </td>
        <td>
          <select
            value={ex.role}
            onChange={(e) => void patchExercise(ex, { role: e.target.value })}
          >
            {PLAN_SLOT_ROLES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </td>
        <td>
          <select
            value={ex.lock_level}
            onChange={(e) => void patchExercise(ex, { lock_level: e.target.value })}
          >
            <option value="slot">可换</option>
            <option value="fixed">锁定</option>
          </select>
        </td>
        {renderSetsRepsWarmup(ex)}
        <td>
          <input
            key={`alt-${ex.id}-${(ex.alternatives || []).join('|')}`}
            className="alts"
            placeholder="备选，逗号分隔"
            defaultValue={(ex.alternatives || []).join(', ')}
            onBlur={(e) =>
              void patchExercise(ex, {
                alternatives: e.target.value
                  .split(/[,，]/)
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
          />
        </td>
        <td>
          <button type="button" className="danger" onClick={() => void removeExercise(ex)}>
            删
          </button>
        </td>
      </tr>
    ))
  }

  return (
    <div className="plan-detail">
      <div className="topbar">
        <div>
          <button type="button" className="back" onClick={() => navigate('/plans')}>
            ← 计划列表
          </button>
          <h1>{plan.title}</h1>
          <div className="sub">
            {plan.id} · {plan.template_type === 'fixed' ? '成品' : '框架'} ·{' '}
            {plan.is_published ? '已发布' : '未发布'}
          </div>
        </div>
        <div className="top-actions">
          <button type="button" className="primary" disabled={saving} onClick={() => void saveMeta()}>
            {saving ? '保存中…' : '保存主信息'}
          </button>
        </div>
      </div>

      {metaDirty ? (
        <div className="meta-dirty-bar" role="status">
          <span>主信息有未保存修改</span>
          <span className="grow" />
          <button type="button" className="primary" disabled={saving} onClick={() => void saveMeta()}>
            保存主信息
          </button>
          <button
            type="button"
            className="ghost"
            disabled={saving}
            onClick={() => setMeta(toMeta(plan))}
          >
            放弃
          </button>
        </div>
      ) : null}

      {error ? <div className="state error">{error}</div> : null}
      {notice ? <div className="state ok">{notice}</div> : null}

      <section className="meta-panel">
        <div className="cover-box">
          {cover ? <img src={cover} alt="" /> : <div className="cover-empty">无封面</div>}
          <button type="button" onClick={() => coverRef.current?.click()} disabled={saving}>
            上传横向封面
          </button>
          <input
            ref={coverRef}
            type="file"
            hidden
            accept="image/*"
            onChange={(e) => void onUploadCover(e.target.files?.[0] || null)}
          />
          <details className="cover-url-fold">
            <summary>使用图片外链</summary>
            <label className="cover-url">
              粘贴图片外链
              <div className="cover-url-row">
                <input
                  value={coverUrlDraft}
                  placeholder="https://cdn.xxx.com/cover.jpg"
                  onChange={(e) => setCoverUrlDraft(e.target.value)}
                />
                <button type="button" disabled={saving} onClick={() => void savePlanCoverUrl()}>
                  保存外链
                </button>
              </div>
            </label>
          </details>
        </div>

        <div className="meta-grid">
          <label>
            计划名称
            <input value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} />
          </label>
          <label>
            角标
            <input
              value={meta.badge_label}
              onChange={(e) => setMeta({ ...meta, badge_label: e.target.value })}
              placeholder="可选，卡面小标"
            />
            <span className="field-hint">H5 卡面左上角展示；填「工坊/框架」会自动隐藏</span>
          </label>
          <label>
            H5 展示栏目
            <input
              list="plan-scene-tag-options"
              value={meta.scene_tag}
              onChange={(e) => setMeta({ ...meta, scene_tag: e.target.value })}
              placeholder="选预设或输入新栏目名"
            />
            <datalist id="plan-scene-tag-options">
              {SCENE_TAGS.map((tag) => (
                <option key={tag} value={tag} />
              ))}
            </datalist>
            <span className="field-hint">仅用于前端展示分组，不影响 AI 识别；可自由输入新栏目</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={meta.is_published}
              onChange={(e) => setMeta({ ...meta, is_published: e.target.checked })}
            />
            已发布
          </label>
          <div className="span-all">
            <div className="field-label">训练目标（AI 识别）</div>
            <div className="chip-row">
              {PLAN_GOAL_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={meta.goal_tags.includes(tag) ? 'on' : ''}
                  onClick={() => setMeta({ ...meta, goal_tags: toggleTag(meta.goal_tags, tag) })}
                >
                  {tag}
                </button>
              ))}
            </div>
            <span className="field-hint">多选；AI 教练按此筛选，与上方展示栏目无关</span>
          </div>
          <label>
            适用人群（AI 识别）
            <select
              value={meta.audience}
              onChange={(e) => setMeta({ ...meta, audience: e.target.value })}
            >
              {PLAN_AUDIENCE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            <span className="field-hint">单选；性别互斥过滤走此字段</span>
          </label>
          <div className="meta-field">
            <label>
              每周天数
              <input
                className="num"
                type="number"
                min={1}
                max={7}
                value={meta.days_per_week}
                onChange={(e) => setMeta({ ...meta, days_per_week: Number(e.target.value) || 3 })}
              />
            </label>
            <div className="field-hint">
              当前共 <span className="num">{blockCount}</span> 个板块
              {blockCount >= 1 && meta.days_per_week !== blockCount ? (
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => setMeta({ ...meta, days_per_week: blockCount })}
                >
                  对齐为 {blockCount}
                </button>
              ) : null}
            </div>
          </div>
          <div className="span-all">
            <div className="field-label-row">
              <div className="field-label">部位标签</div>
              {unsyncedMuscles.length > 0 ? (
                <button
                  type="button"
                  className="text-btn"
                  onClick={() =>
                    setMeta({
                      ...meta,
                      muscle_tags: [...meta.muscle_tags, ...unsyncedMuscles],
                    })
                  }
                >
                  从板块同步（+{unsyncedMuscles.join('、')}）
                </button>
              ) : null}
            </div>
            <div className="chip-row">
              {MUSCLES.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={meta.muscle_tags.includes(m) ? 'on' : ''}
                  onClick={() => setMeta({ ...meta, muscle_tags: toggleTag(meta.muscle_tags, m) })}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <label className="span-all">
            简介
            <textarea
              rows={3}
              value={meta.description}
              onChange={(e) => setMeta({ ...meta, description: e.target.value })}
            />
          </label>

          <details className="meta-advanced span-all">
            <summary>更多设置</summary>
            <div className="meta-grid meta-advanced-grid">
              <label>
                难度
                <select value={meta.level} onChange={(e) => setMeta({ ...meta, level: e.target.value })}>
                  <option value="">未设</option>
                  <option value="beginner">新手</option>
                  <option value="intermediate">进阶</option>
                  <option value="advanced">强化</option>
                </select>
              </label>
              <label>
                分化短句
                <input
                  value={meta.split_summary}
                  onChange={(e) => setMeta({ ...meta, split_summary: e.target.value })}
                  placeholder="如：胸 · 背 · 腿"
                />
              </label>
              <label>
                时长 min
                <input
                  className="num"
                  value={meta.minutes_min}
                  onChange={(e) => setMeta({ ...meta, minutes_min: e.target.value })}
                />
              </label>
              <label>
                时长 max
                <input
                  className="num"
                  value={meta.minutes_max}
                  onChange={(e) => setMeta({ ...meta, minutes_max: e.target.value })}
                />
              </label>
              <label>
                类型
                <select
                  value={meta.template_type}
                  onChange={(e) => setMeta({ ...meta, template_type: e.target.value })}
                >
                  <option value="framework">框架型</option>
                  <option value="fixed">成品型</option>
                </select>
              </label>
              <label>
                排序
                <input
                  className="num"
                  type="number"
                  value={meta.sort_order}
                  onChange={(e) => setMeta({ ...meta, sort_order: Number(e.target.value) || 0 })}
                />
              </label>
              <div className="span-all">
                <div className="field-label">器械标签</div>
                <div className="chip-row">
                  {PLAN_GEAR_TAGS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={meta.gear_tags.includes(g) ? 'on' : ''}
                      onClick={() => setMeta({ ...meta, gear_tags: toggleTag(meta.gear_tags, g) })}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </details>
        </div>
      </section>

      <section className="editor">
        <div className="block-strip">
          <div className="block-tabs" role="tablist">
            {orderedBlocks.map((block) => (
              <button
                key={block.id}
                type="button"
                role="tab"
                aria-selected={block.id === activeBlockId}
                className={block.id === activeBlockId ? 'on' : ''}
                onClick={() => setActiveBlockId(block.id)}
              >
                <span>{block.title}</span>
                <span className="tab-count">{block.exercises.length}</span>
              </button>
            ))}
          </div>
          <button type="button" className="add-block" disabled={saving} onClick={() => void addBlock()}>
            + 新建板块
          </button>
        </div>

        <div className="exercise-panel">
          {!activeBlock ? (
            <div className="state">先新增一个板块</div>
          ) : (
            <>
              <div className="block-toolbar">
                <input
                  value={activeBlock.title}
                  aria-label="板块名称"
                  onChange={(e) =>
                    setPlan({
                      ...plan,
                      blocks: plan.blocks.map((b) =>
                        b.id === activeBlock.id ? { ...b, title: e.target.value } : b,
                      ),
                    })
                  }
                  onBlur={(e) => void saveBlock({ title: e.target.value })}
                />
                <input
                  placeholder="备注"
                  aria-label="板块备注"
                  value={activeBlock.note || ''}
                  onChange={(e) =>
                    setPlan({
                      ...plan,
                      blocks: plan.blocks.map((b) =>
                        b.id === activeBlock.id ? { ...b, note: e.target.value } : b,
                      ),
                    })
                  }
                  onBlur={(e) => void saveBlock({ note: e.target.value })}
                />
                <div className="block-tools">
                  <button
                    type="button"
                    disabled={saving || activeBlockIndex <= 0}
                    onClick={() => void moveBlock(activeBlock, -1)}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    disabled={saving || activeBlockIndex < 0 || activeBlockIndex >= orderedBlocks.length - 1}
                    onClick={() => void moveBlock(activeBlock, 1)}
                  >
                    →
                  </button>
                  {mergeCandidates.length > 0 ? (
                    <>
                      <select
                        aria-label="合并到其他板块"
                        value={mergeTargetId === '' ? '' : String(mergeTargetId)}
                        onChange={(e) =>
                          setMergeTargetId(e.target.value ? Number(e.target.value) : '')
                        }
                      >
                        <option value="">合并到…</option>
                        {mergeCandidates.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={saving || mergeTargetId === ''}
                        onClick={() => void mergeActiveBlock()}
                      >
                        合并
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="danger"
                    disabled={saving}
                    onClick={() => void removeBlock(activeBlock)}
                  >
                    删除板块
                  </button>
                </div>
              </div>
              <div className="chip-row">
                {MUSCLES.map((m) => {
                  const on = (activeBlock.muscles || []).includes(m)
                  return (
                    <button
                      key={m}
                      type="button"
                      className={on ? 'on' : ''}
                      onClick={() => {
                        const muscles = toggleTag(activeBlock.muscles || [], m)
                        setPlan({
                          ...plan,
                          blocks: plan.blocks.map((b) =>
                            b.id === activeBlock.id ? { ...b, muscles } : b,
                          ),
                        })
                        void saveBlock({ muscles })
                      }}
                    >
                      {m}
                    </button>
                  )
                })}
              </div>

              <div className="panel-head">
                <h2>动作行</h2>
                <div className="panel-actions">
                  {showFillBlanks ? (
                    <button type="button" disabled={saving} onClick={() => void fillBlankPrescription()}>
                      补齐空白组次
                    </button>
                  ) : null}
                  <button type="button" onClick={() => void addExercise()} disabled={saving}>
                    + 加一行
                  </button>
                </div>
              </div>

              <div className="ex-table-wrap">
                <table className={isFixed ? 'ex-table fixed' : 'ex-table framework'}>
                  <thead>
                    <tr>
                      <th className="order-col">顺序</th>
                      <th>动作</th>
                      {isFixed ? <th>段位</th> : null}
                      {!isFixed ? (
                        <>
                          <th>目标肌</th>
                          <th>角色</th>
                          <th>锁定</th>
                        </>
                      ) : null}
                      <th>组</th>
                      <th>次数 / 时长</th>
                      <th>热身组</th>
                      {!isFixed ? <th>备选</th> : null}
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {isFixed ? (
                      <>
                        {renderFixedRows(
                          warmupRows,
                          'warmup',
                          mainRows.length ? '热身激活' : undefined,
                        )}
                        {renderFixedRows(
                          mainRows,
                          'main',
                          warmupRows.length ? '正式训练' : undefined,
                        )}
                        {!activeBlock.exercises.length ? (
                          <tr>
                            <td colSpan={7} className="state">
                              暂无动作行
                            </td>
                          </tr>
                        ) : null}
                      </>
                    ) : (
                      renderFrameworkRows()
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </section>

      {mediaPreview ? (
        <div
          className="media-modal"
          role="dialog"
          aria-modal="true"
          onClick={() => setMediaPreview(null)}
        >
          <div className="media-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="media-modal-head">
              <strong>{mediaPreview.kind === 'demo' ? '示范预览' : '教学预览'}</strong>
              <button type="button" onClick={() => setMediaPreview(null)}>
                关闭
              </button>
            </div>
            {mediaPreview.kind === 'demo' ? (
              isLikelyImageMedia(mediaPreview.url) ? (
                <img src={mediaPreview.url} alt="" />
              ) : (
                <video src={mediaPreview.url} muted loop autoPlay playsInline controls />
              )
            ) : (
              <video src={mediaPreview.url} controls autoPlay playsInline />
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
