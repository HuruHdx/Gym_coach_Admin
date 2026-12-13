import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  addExerciseAlias,
  attachStudioDemo,
  attachStudioHighlight,
  confirmStudioPlan,
  continueStudioPipeline,
  deleteStudioTask,
  fetchAdminPlans,
  fetchExercises,
  fetchStudioCookies,
  fetchStudioDeps,
  fetchStudioTask,
  fetchStudioTasks,
  ingestStudioBatch,
  mediaSrc,
  previewStudioClip,
  purgeStudioTaskSource,
  quickCreateStudioExercise,
  reparseStudioTask,
  replaceStudioSource,
  retranscribeStudioTask,
  retryStudioDownload,
  saveStudioCookies,
  saveStudioDraft,
  skipStudioTranscribe,
  syncStudioPlan,
  uploadStudioFallback,
  uploadStudioTaskCover,
  verifyStudioTaskVlm,
  type AdminPlanListItem,
  type ExerciseListItem,
  type StudioCuePair,
  type StudioDraft,
  type StudioEvidenceLine,
  type StudioExerciseDraft,
  type StudioMatchCandidate,
  type StudioTask,
} from '../lib/api'
import { loading, toast } from '../feedback'
import './StudioPage.css'

/* ───────────── 常量 / 类型 ───────────── */

const IN_PROGRESS = ['queued', 'downloading', 'transcribing', 'parsing'] as const
const STEP_LABELS = ['已入库', '已下载', '字幕', '切动作', '发布'] as const
const DEMO_MIN_SEC = 2
const DEMO_MAX_SEC = 15
const HIGHLIGHT_MIN_SEC = 5
const HIGHLIGHT_WARN_SEC = 180
const HIGHLIGHT_MAX_SEC = 600
const HIGHLIGHT_DEFAULT_CAP = 600
/**
 * 微调窗口：选区大约只占中间 28%，左右留白。
 * 不再把窗口卡在 90s——选区一长就会铺满整条，两端贴边只能整段拖。
 */
function computeZoomView(range: { start: number; end: number }, dur: number) {
  const selDur = Math.max(0.5, range.end - range.start)
  const spanTarget = Math.max(20, selDur / 0.28)
  if (dur <= 0) {
    const start = Math.max(0, range.start - spanTarget * 0.36)
    return { start, end: start + spanTarget }
  }
  const span = Math.min(dur, spanTarget)
  const mid = (range.start + range.end) / 2
  let start = mid - span / 2
  let end = mid + span / 2
  if (start < 0) {
    end = Math.min(dur, end - start)
    start = 0
  }
  if (end > dur) {
    start = Math.max(0, start - (end - dur))
    end = dur
  }
  return { start, end }
}

type LiveInfo = {
  percent?: number
  size?: string
  speed?: string
  eta?: string
  stage?: string
  detail?: string
}
type Row = { ex: StudioExerciseDraft; block: number; n: number }
type ProducedItem = {
  id: string
  kind: 'demo' | 'cover' | 'highlight'
  label: string
  start?: number
  end?: number
  url?: string
  /** 本次切片钉住的封面/示范，区别于库内旧示范回填 */
  fromSession?: boolean
  /** demo 产出对应草稿行，便于清除 */
  rowId?: string
}
type CookieState = {
  source: 'paste' | 'browser'
  browser: string
  bilibili: string
  douyin: string
  youtube: string
  bilibili_set?: boolean
  douyin_set?: boolean
  youtube_set?: boolean
}
type PlatformHit = { platform: 'bilibili' | 'douyin' | 'youtube' | 'direct'; label: string; id?: string }
type IngestKind = 'share' | 'direct' | 'file'
type ProcessDegree = 'standard' | 'transcript' | 'assets'
type IngestMode = 'plan_single' | 'plan_merge' | 'exercise_only'
type Traffic = 'red' | 'amber' | 'green'
type Sel = { start: number; end: number } | null

const PROCESS_LS_KEY = 'studio.processDegree'
const BROWSER_LS_KEY = 'studio.cookieBrowser'

const SOURCE_CARDS: Array<{ id: IngestKind; title: string; desc: string }> = [
  {
    id: 'share',
    title: '贴链接',
    desc: 'B站 / 抖音 / YouTube 视频页地址，或分享口令',
  },
  {
    id: 'direct',
    title: '贴直链',
    desc: 'm3u8 / mp4 直链，绕开平台风控',
  },
  {
    id: 'file',
    title: '本地文件',
    desc: '已下载好的 MP4，或网页录屏',
  },
]

const DEGREE_CARDS: Array<{ id: ProcessDegree; title: string; desc: string }> = [
  {
    id: 'standard',
    title: '标准',
    desc: '转字幕 + 切动作 + 抽要点，不自动切素材',
  },
  {
    id: 'transcript',
    title: '只转字幕',
    desc: '先看文字，动作我自己填',
  },
  {
    id: 'assets',
    title: '连素材一起',
    desc: '每个动作按锚点附近自动切一段（会费时间）',
  },
]

const DEGREE_LABEL: Record<ProcessDegree, string> = {
  standard: '标准',
  transcript: '只转字幕',
  assets: '连素材一起',
}

function readStoredDegree(): ProcessDegree {
  try {
    const v = localStorage.getItem(PROCESS_LS_KEY)
    if (v === 'standard' || v === 'transcript' || v === 'assets') return v
  } catch {
    /* ignore */
  }
  return 'standard'
}

function readStoredBrowser(): string {
  try {
    return localStorage.getItem(BROWSER_LS_KEY) || 'chrome'
  } catch {
    return 'chrome'
  }
}

function degreeToMode(degree: ProcessDegree, merge: boolean): IngestMode {
  if (degree === 'assets') return 'exercise_only'
  if (merge) return 'plan_merge'
  return 'plan_single'
}

function detectPlatform(text: string, kind: IngestKind): PlatformHit | null {
  const raw = text.trim()
  if (!raw) return null
  if (kind === 'direct') return { platform: 'direct', label: '直链' }
  if (kind === 'file') return null
  const bv = raw.match(/BV[\w]+/i)?.[0]
  if (/bilibili\.com|b23\.tv/i.test(raw) || bv) {
    return { platform: 'bilibili', label: bv ? `B站 · ${bv}` : 'B站', id: bv }
  }
  if (/douyin\.com|iesdouyin\.com|v\.douyin/i.test(raw) || /复制此链接|抖音/i.test(raw)) {
    return { platform: 'douyin', label: '抖音' }
  }
  if (/youtube\.com|youtu\.be/i.test(raw)) {
    const id = raw.match(/(?:v=|youtu\.be\/)([\w-]{6,})/)?.[1]
    return { platform: 'youtube', label: id ? `YouTube · ${id}` : 'YouTube', id }
  }
  if (/^https?:\/\//i.test(raw) && /\.(m3u8|mp4)(\?|$)/i.test(raw)) {
    return { platform: 'direct', label: '直链' }
  }
  return null
}

function cookieReadyFor(
  platform: PlatformHit | null,
  cookies: CookieState,
  browserReady: boolean,
): boolean {
  if (browserReady && cookies.source === 'browser') return true
  if (!platform || platform.platform === 'direct') {
    return Boolean(cookies.bilibili_set || cookies.douyin_set || cookies.youtube_set)
  }
  if (platform.platform === 'bilibili') return Boolean(cookies.bilibili_set || cookies.bilibili.trim())
  if (platform.platform === 'douyin') return Boolean(cookies.douyin_set || cookies.douyin.trim())
  if (platform.platform === 'youtube') return Boolean(cookies.youtube_set || cookies.youtube.trim())
  return false
}

/* ───────────── 纯函数 ───────────── */

/** 绑库后示范状态：本计划已切 > SKU 真有示范 > 待切。禁止无脑标「库有示范」。 */
function skuHasDemo(hit: StudioMatchCandidate | ExerciseListItem | undefined): boolean | undefined {
  if (!hit) return undefined
  if ('has_demo' in hit && hit.has_demo != null) return Boolean(hit.has_demo)
  if ('slots' in hit && hit.slots && typeof hit.slots === 'object') {
    return Boolean((hit.slots as Record<string, boolean>).demo)
  }
  return undefined
}

function skuHasHighlight(hit: StudioMatchCandidate | ExerciseListItem | undefined): boolean | undefined {
  if (!hit) return undefined
  if ('has_highlight' in hit && hit.has_highlight != null) return Boolean(hit.has_highlight)
  if ('slots' in hit && hit.slots && typeof hit.slots === 'object') {
    return Boolean((hit.slots as Record<string, boolean>).highlight_video)
  }
  return undefined
}

function mediaStatusAfterBind(
  ex: StudioExerciseDraft,
  hasDemo?: boolean | undefined,
): NonNullable<StudioExerciseDraft['media_status']> {
  if (ex.media_status === 'clipped' || ex.demo_url) return 'clipped'
  if (hasDemo === true) return 'library'
  return 'uncut'
}

/** 纠正历史误标：library 仅在候选明确 has_demo 时保留 */
function normalizeMediaStatus(ex: StudioExerciseDraft): StudioExerciseDraft {
  if (ex.demo_url || ex.media_status === 'clipped') {
    return ex.media_status === 'clipped' ? ex : { ...ex, media_status: 'clipped' }
  }
  if (!ex.exercise_id) {
    if (ex.media_status === 'pending_sku' || ex.media_status === 'uncut') return ex
    return { ...ex, media_status: 'pending_sku' }
  }
  const hit = (ex.candidates || []).find((c) => String(c.id) === String(ex.exercise_id))
  const known = skuHasDemo(hit)
  if (ex.media_status === 'library' && known !== true) {
    return { ...ex, media_status: 'uncut' }
  }
  if (known === true && ex.media_status !== 'library') {
    return { ...ex, media_status: 'library' }
  }
  return ex
}

/** ≥90 且非含糊：自动预填主命中（后端通常已写；前端兜底） */
function withAutoBind(ex: StudioExerciseDraft): StudioExerciseDraft {
  if (ex.exercise_id) {
    const base = ex.traffic === 'green' ? ex : { ...ex, traffic: 'green' as const }
    return normalizeMediaStatus(base)
  }
  const top = [...(ex.candidates || [])].sort((a, b) => Number(b.score || 0) - Number(a.score || 0))[0]
  if (!top || Number(top.score) < 90) return normalizeMediaStatus(ex)
  return normalizeMediaStatus({
    ...ex,
    exercise_id: top.id,
    exercise_name: top.name_zh,
    gear: top.gear || ex.gear,
    target_muscle: top.muscle || ex.target_muscle,
    match_score: Number(top.score),
    match_confidence: Number(top.score) / 100,
    traffic: 'green',
    media_status: mediaStatusAfterBind(ex, skuHasDemo(top)),
  })
}

function asDraft(raw: StudioTask['draft_json']): StudioDraft {
  const d = (raw || {}) as StudioDraft
  const blocks = (Array.isArray(d.blocks) ? d.blocks : []).map((b) => ({
    ...b,
    exercises: (b.exercises || []).map(withAutoBind),
  }))
  return {
    plan_title: d.plan_title || '',
    scene_tag: d.scene_tag || '热门计划',
    cover_url: d.cover_url || '',
    mode: d.mode,
    blocks,
  }
}

function statusLabel(s: string) {
  const map: Record<string, string> = {
    queued: '排队中',
    downloading: '下载中',
    awaiting_confirm: '待确认',
    transcribing: '转字幕',
    parsing: '拆计划',
    done: '待审核',
    needs_manual_upload: '需补传',
    failed: '失败',
  }
  return map[s] || s
}

function taskPublished(t: StudioTask) {
  const ref = t.result_ref || {}
  if (t.review_state === 'published') return true
  if (ref.published === true) return true
  if (typeof ref.plan_id === 'string' && ref.plan_id && ref.published !== false) return true
  return false
}

function taskComposeLabel(t: StudioTask) {
  const d = (t.draft_json || {}) as StudioDraft
  const title = (d.plan_title || '').trim()
  if (title) return title
  const src = (t.source_text || t.source_url || '').trim()
  if (src) return src.length > 28 ? `${src.slice(0, 28)}…` : src
  return `任务 #${t.id}`
}

/** 仅作提示：没切也能发，只是 H5 可能没图 */
function exerciseHasPlanDemo(ex: StudioExerciseDraft) {
  return Boolean(ex.demo_url || ex.media_status === 'clipped')
}

function taskUncutDemoCount(t: StudioTask) {
  const d = (t.draft_json || {}) as StudioDraft
  let n = 0
  for (const b of d.blocks || []) {
    for (const ex of b.exercises || []) {
      if (!exerciseHasPlanDemo(ex)) n += 1
    }
  }
  return n
}

/** 可勾进「多条合成」：已拆完、未发布即可（示范可切可不切） */
function taskCanCompose(t: StudioTask) {
  if (t.status !== 'done') return false
  if (taskPublished(t)) return false
  if (t.mode === 'exercise_only') return false
  const d = (t.draft_json || {}) as StudioDraft
  if (d.mode === 'exercise_only') return false
  return (d.blocks || []).some((b) => (b.exercises || []).length > 0)
}

/** 队列上的状态文案：没字幕 / 没拆出动作时不要谎称「已解析」 */
function taskHasLocalVideo(t: StudioTask) {
  return Boolean(t.play_url || t.stored_path)
}

function taskQueueLabel(t: StudioTask): { label: string; tone: 'ok' | 'amber' | 'red' | 'run' } {
  if (t.status === 'failed') {
    return {
      label: taskHasLocalVideo(t) ? '转字幕失败' : '抓不到',
      tone: 'red',
    }
  }
  if (t.status === 'needs_manual_upload') {
    return { label: statusLabel(t.status), tone: 'red' }
  }
  if (t.status === 'awaiting_confirm') return { label: '待确认', tone: 'amber' }
  if ((IN_PROGRESS as readonly string[]).includes(t.status)) {
    return { label: statusLabel(t.status), tone: 'run' }
  }
  if (t.status === 'done') {
    if (taskPublished(t)) {
      return { label: '已发布', tone: 'ok' }
    }
    if (t.review_state === 'drafted') {
      return { label: '已存草稿', tone: 'ok' }
    }
    const segs = t.transcript_json?.segments || []
    const warn = Boolean(t.transcript_json?.warning)
    const n = Number(t.exercise_count ?? t.score?.total ?? 0)
    if (!segs.length || warn) return { label: '缺字幕', tone: 'amber' }
    if (n <= 0) return { label: '未拆出动作', tone: 'amber' }
    const draft = (t.draft_json || {}) as StudioDraft
    const unbound = (draft.blocks || []).some((b) =>
      (b.exercises || []).some((ex) => ex.source_kind !== 'missing' && ex.spoken_name !== '待人工补充' && !ex.exercise_id),
    )
    if (unbound) return { label: `待绑定 · ${n}`, tone: 'amber' }
    return { label: `可发布 · ${n}`, tone: 'ok' }
  }
  return { label: statusLabel(t.status), tone: 'run' }
}

function highlightMetaFromDraft(d: StudioDraft): Record<string, { highlight?: string; cover?: string }> {
  const out: Record<string, { highlight?: string; cover?: string }> = {}
  for (const b of d.blocks || []) {
    for (const ex of b.exercises || []) {
      const highlight = mediaSrc(ex.highlight_url || null) || undefined
      const cover = mediaSrc(ex.highlight_cover_url || null) || undefined
      if (highlight || cover) out[ex.id] = { highlight, cover }
    }
  }
  return out
}

function clipMetaFromDraft(d: StudioDraft): Record<string, { demo?: string; cover?: string }> {
  const out: Record<string, { demo?: string; cover?: string }> = {}
  for (const b of d.blocks || []) {
    for (const ex of b.exercises || []) {
      const demo = mediaSrc(ex.demo_url || null) || undefined
      const cover = mediaSrc(ex.demo_cover_url || null) || undefined
      if (demo || cover) out[ex.id] = { demo, cover }
    }
  }
  return out
}

/** 合并示范缓存：草稿有值优先；本次切片钉住的行不被旧缓存盖掉 */
function mergeClipMeta(
  fromDraft: Record<string, { demo?: string; cover?: string }>,
  prev: Record<string, { demo?: string; cover?: string }>,
  pins: Record<string, { demo?: string; cover?: string }>,
): Record<string, { demo?: string; cover?: string }> {
  const ids = new Set([...Object.keys(fromDraft), ...Object.keys(prev), ...Object.keys(pins)])
  const out: Record<string, { demo?: string; cover?: string }> = {}
  for (const id of ids) {
    const pin = pins[id]
    if (pin?.demo || pin?.cover) {
      out[id] = { demo: pin.demo, cover: pin.cover }
      continue
    }
    const d = fromDraft[id]
    const p = prev[id]
    const demo = d?.demo || p?.demo
    const cover = d?.cover || p?.cover
    if (demo || cover) out[id] = { demo, cover }
  }
  return out
}

function stageLabel(stage?: string) {
  const map: Record<string, string> = {
    downloading: '下载中',
    merging: '合流阶段',
    merge: '合流阶段',
    awaiting_confirm: '等你确认',
    extract_audio: '抽音轨',
    load_model: '加载模型',
    transcribing: '转字幕',
    parsing: '拆计划',
  }
  return stage ? map[stage] || stage : ''
}

function fmtMmss(sec: number | undefined | null) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function fmtPrecise(sec: number) {
  const v = Math.max(0, sec)
  const m = Math.floor(v / 60)
  const s = v - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`
}

function anchorOf(ex: StudioExerciseDraft): number | undefined {
  const v = ex.spoken_at ?? ex.snippet?.spoken_at
  return typeof v === 'number' ? v : undefined
}

function trafficOf(ex: StudioExerciseDraft): Traffic {
  // 12 §3.1：有 exercise_id 即绿；有候选未绑=黄；否则红
  if (ex.exercise_id) return 'green'
  if (ex.traffic === 'amber' || (ex.candidates && ex.candidates.length)) return 'amber'
  if (ex.traffic === 'red' || ex.traffic === 'amber' || ex.traffic === 'green') return ex.traffic
  return 'red'
}

function suspectReasonText(reason: string | null | undefined) {
  switch (reason) {
    case 'fallback_heuristic':
      return '启发式兜底'
    case 'missing_evidence':
      return '缺支撑原话'
    case 'no_teach_clue':
      return '疑似闲聊提及'
    case 'overlap_or_out_of_order':
      return '选区重叠'
    default:
      return reason ? '需复核' : '可疑'
  }
}

/** 清单里只提了名、无组次/要领：默认折叠，不当正式动作 */
function isChattySuspect(ex: StudioExerciseDraft) {
  return Boolean(ex.suspect) && String(ex.suspect_reason || '') === 'no_teach_clue'
}

/** 名字归一：去空白、小写，用于同名查重（展示仍用原文 + 部位/器械/编号区分） */
function normExerciseName(name: string | null | undefined) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
}

type RowActionState = 'clipped' | 'ready' | 'check' | 'nodemo' | 'unverified'

function hasValidSnippet(ex: StudioExerciseDraft) {
  const start = Number(ex.snippet?.start)
  const end = Number(ex.snippet?.end)
  return Number.isFinite(start) && Number.isFinite(end) && start < end
}

/** 清单行互斥状态：每行只归一档，绝不叠多套彩色标签 */
function rowActionState(ex: StudioExerciseDraft): RowActionState {
  const clipped = ex.media_status === 'clipped' || Boolean(ex.demo_url)
  if (clipped) return 'clipped'
  const suspect = Boolean(ex.suspect)
  const verdict = ex.vlm_verdict
  if (!suspect && verdict === 'green' && hasValidSnippet(ex)) return 'ready'
  if (verdict === 'yellow' || suspect || (verdict === 'green' && !hasValidSnippet(ex))) return 'check'
  if (verdict === 'red') return 'nodemo'
  return 'unverified'
}

function rowActionMeta(ex: StudioExerciseDraft): { state: RowActionState; label: string; cls: string; title: string } {
  const state = rowActionState(ex)
  const tips = [
    (ex.vlm_reason || '').trim(),
    ex.suspect ? suspectReasonText(ex.suspect_reason) : '',
  ].filter(Boolean)
  const tip = tips.join(' · ')
  switch (state) {
    case 'clipped':
      return { state, label: '✓ 已切片', cls: 'clipped', title: tip || '示范已挂本计划' }
    case 'ready':
      return { state, label: '待切片', cls: 'ready', title: tip || '视觉通过，可一键切' }
    case 'check':
      return { state, label: '! 需确认', cls: 'check', title: tip || '需人工复核后再切' }
    case 'nodemo':
      return { state, label: '无示范', cls: 'nodemo', title: tip || '视觉判定无标准示范' }
    default:
      return { state, label: '未校验', cls: 'unverified', title: tip || '尚未跑 VLM' }
  }
}

function setsText(ex: StudioExerciseDraft) {
  const sets = ex.target_sets ?? '?'
  const reps = ex.target_reps || '?'
  return `${sets}×${reps}`
}

function taskSourceLabel(t: StudioTask) {
  const path = (t.stored_path || t.source_url || t.source_text || '').split(/[\\/]/).pop() || ''
  const clean = path.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > 22 ? `${clean.slice(0, 22)}…` : clean
}

function taskTitle(t: StudioTask) {
  const d = (t.draft_json || {}) as StudioDraft
  if (d.plan_title) return d.plan_title
  const text = (t.source_text || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim()
  if (text) return text.length > 16 ? `${text.slice(0, 16)}…` : text
  const path = taskSourceLabel(t)
  if (path) return path
  return `任务 #${t.id}`
}

function liveOf(t: StudioTask | null): LiveInfo {
  const raw = t?.result_ref?.live
  return raw && typeof raw === 'object' ? (raw as LiveInfo) : {}
}

function percentOf(t: StudioTask) {
  const live = liveOf(t)
  const p = Number(live.percent ?? t.progress ?? 0)
  return Math.max(0, Math.min(100, Number.isFinite(p) ? p : 0))
}

function isPlaceholderRow(ex: StudioExerciseDraft) {
  return ex.source_kind === 'missing' || ex.spoken_name === '待人工补充'
}

function flatRows(d: StudioDraft): Row[] {
  const rows: Row[] = []
  d.blocks.forEach((b, bi) => {
    for (const ex of b.exercises || []) {
      if (isPlaceholderRow(ex)) continue
      rows.push({ ex, block: bi, n: rows.length + 1 })
    }
  })
  return rows
}

function mapRows(d: StudioDraft, rowId: string, patch: Partial<StudioExerciseDraft>): StudioDraft {
  return {
    ...d,
    blocks: d.blocks.map((b) => ({
      ...b,
      exercises: (b.exercises || []).map((ex) => (ex.id === rowId ? { ...ex, ...patch } : ex)),
    })),
  }
}

/** 伪波形：仅作定位参考，不是真实音频解码 */
function fauxBars(seed: number, n = 120) {
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const a = Math.abs(Math.sin((i + 1) * 12.9898 + seed * 78.233))
    const env = 0.55 + 0.45 * Math.sin(i / 9 + seed)
    out.push(Math.max(0.12, Math.min(1, a * env + 0.1)))
  }
  return out
}

/* ───────────── 页面 ───────────── */

export function StudioPage() {
  const navigate = useNavigate()
  const fileRef = useRef<HTMLInputElement>(null)
  const fallbackRef = useRef<HTMLInputElement>(null)
  const coverRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const waveRef = useRef<HTMLDivElement>(null)
  const zoomWaveRef = useRef<HTMLDivElement>(null)
  const waveWrapRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    mode: 'start' | 'end' | 'new' | 'move'
    anchor: number
    moved: boolean
    surface: 'overview' | 'zoom'
    /** move 模式：按下时选区起点 */
    moveStart0?: number
    moveEnd0?: number
  } | null>(null)
  const playUntilRef = useRef<number | null>(null)
  const playRangeRef = useRef<{ start: number; end: number } | null>(null)
  const selLoopRef = useRef(false)
  const ignorePauseRef = useRef(false)
  const taskRef = useRef<StudioTask | null>(null)
  const draftRef = useRef<StudioDraft>({ plan_title: '', blocks: [] })
  /** 本次切片成功后钉住该行封面/示范，防止轮询旧缓存或库内旧图盖住 */
  const clipPinsRef = useRef<Record<string, { demo?: string; cover?: string }>>({})
  const highlightPinsRef = useRef<Record<string, { highlight?: string; cover?: string }>>({})

  const [tasks, setTasks] = useState<StudioTask[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [task, setTask] = useState<StudioTask | null>(null)
  const [draft, setDraft] = useState<StudioDraft>({ plan_title: '', blocks: [] })
  const [busy, setBusy] = useState(false)

  // 弹窗
  const [showIngest, setShowIngest] = useState(false)
  const [showRelink, setShowRelink] = useState(false)
  const [relinkText, setRelinkText] = useState('')

  // 新建任务
  const [ingestKind, setIngestKind] = useState<IngestKind>('share')
  const [processDegree, setProcessDegree] = useState<ProcessDegree>(() => readStoredDegree())
  const [mergePlans, setMergePlans] = useState(false)
  const [ingestText, setIngestText] = useState('')
  const [ingestFiles, setIngestFiles] = useState<File[]>([])
  const [planTitle, setPlanTitle] = useState('')
  const [cookieBusy, setCookieBusy] = useState(false)
  const [cookieBrowserReady, setCookieBrowserReady] = useState(false)
  const [showDepsHelp, setShowDepsHelp] = useState(false)

  // Cookie / 环境（只读展示 + 就地读浏览器）
  const [deps, setDeps] = useState<{
    yt_dlp: boolean
    ffmpeg: boolean
    faster_whisper: boolean
    whisper_model?: string | null
    llm?: boolean
    llm_model?: string | null
    vlm?: boolean
    vlm_model?: string | null
  } | null>(null)
  const [cookies, setCookies] = useState<CookieState>({
    source: 'browser',
    browser: readStoredBrowser(),
    bilibili: '',
    douyin: '',
    youtube: '',
  })

  // 工作台
  const [clipMode, setClipMode] = useState<'demo' | 'highlight'>('demo')
  const [sel, setSel] = useState<Sel>(null)
  /** 微调轴窗口（相对总长放大）；拖微调时不随选区抖动重算 */
  const [zoomView, setZoomView] = useState<{ start: number; end: number } | null>(null)
  const [duration, setDuration] = useState(0)
  const [curTime, setCurTime] = useState(0)
  const [activeRowId, setActiveRowId] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  /** 示范产出：缩略图用 cover，预览用 demo；与 clipPinsRef 同步的钉住行 */
  const [clipMeta, setClipMeta] = useState<Record<string, { demo?: string; cover?: string }>>({})
  const [clipPins, setClipPins] = useState<Record<string, { demo?: string; cover?: string }>>({})
  const [highlightPins, setHighlightPins] = useState<Record<string, { highlight?: string; cover?: string }>>({})
  const [highlightPickOpen, setHighlightPickOpen] = useState(false)
  const [pickRowId, setPickRowId] = useState<string>('')
  const [pickSwapOpen, setPickSwapOpen] = useState(false)
  const [pickSearchQ, setPickSearchQ] = useState('')
  const [pickSearchHits, setPickSearchHits] = useState<ExerciseListItem[]>([])
  const [syncModalOpen, setSyncModalOpen] = useState(false)
  const [syncMode, setSyncMode] = useState<'media_only' | 'overwrite'>('media_only')
  const [showTranscript, setShowTranscript] = useState(false)
  const [planInfoOpen, setPlanInfoOpen] = useState(false)
  const [activeBlockIdx, setActiveBlockIdx] = useState(-1)
  /** 清单状态筛选；unverified 只出现在「全部」 */
  type ListFilter = 'all' | 'check' | 'ready' | 'nodemo' | 'clipped'
  const [listFilter, setListFilter] = useState<ListFilter>('all')
  /** 一键切 / 切出示范：缺示范时顺手补库（不盖已有） */
  const [autoFillLibrary, setAutoFillLibrary] = useState(true)
  const [batchClipProgress, setBatchClipProgress] = useState<{ done: number; total: number } | null>(null)
  const [clippingRows, setClippingRows] = useState<Record<string, { start: number; end: number; startedAt: number }>>({})
  const [, setClipTick] = useState(0)
  const [selLooping, setSelLooping] = useState(false)
  const [rightMoreOpen, setRightMoreOpen] = useState(false)
  const [selMoreOpen, setSelMoreOpen] = useState(false)
  /** 默认折叠「疑似闲聊提及」；展开后才进清单 */
  const [showChattySuspects, setShowChattySuspects] = useState(false)
  const [appendPlanId, setAppendPlanId] = useState('')
  const [appendMode, setAppendMode] = useState<'new' | 'append' | 'compose'>('new')
  /** 多条合成：勾选的其它可发布任务 */
  const [composeTaskIds, setComposeTaskIds] = useState<number[]>([])
  /** 发布成功后删原始大视频；默认开，只保留已切片段和封面 */
  const [purgeSourceOnPublish, setPurgeSourceOnPublish] = useState(true)
  const [mobileHintOpen, setMobileHintOpen] = useState(false)
  const [vlmBusy, setVlmBusy] = useState(false)
  const [planPickQ, setPlanPickQ] = useState('')
  const [planPickItems, setPlanPickItems] = useState<AdminPlanListItem[]>([])
  const [planPickBusy, setPlanPickBusy] = useState(false)
  const [skipSubtitle, setSkipSubtitle] = useState<Record<number, boolean>>({})
  const [showWhisperHelp, setShowWhisperHelp] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  /** 动作详情抽屉（与左侧队列 drawer 分开） */
  const [cueDrawerRowId, setCueDrawerRowId] = useState<string | null>(null)
  const [cuePairs, setCuePairs] = useState<StudioCuePair[]>([])

  // 抽屉内：已绑则收起；点「不对，重选」再展开相关列表
  const [bindFilter, setBindFilter] = useState('')
  const [bindHits, setBindHits] = useState<ExerciseListItem[]>([])
  const [bindPickerOpen, setBindPickerOpen] = useState(false)
  /** 绑 SKU 时若口播词 ≠ 库名，顺手把口播词写成别名 */
  const [addSpokenAsAlias, setAddSpokenAsAlias] = useState(true)

  useEffect(() => {
    taskRef.current = task
  }, [task])

  useEffect(() => {
    draftRef.current = draft
  }, [draft])

  useEffect(() => {
    clipPinsRef.current = clipPins
  }, [clipPins])

  useEffect(() => {
    highlightPinsRef.current = highlightPins
  }, [highlightPins])

  /** 视频已能播但 React duration 被清成 0 时（同 src 不重挂载、loadedmetadata 不再触发）把总长捞回来 */
  function syncDurationFromVideo(el: HTMLVideoElement | null | undefined) {
    const d = el?.duration
    if (d && Number.isFinite(d) && d > 0) {
      setDuration((prev) => (Math.abs(prev - d) > 0.05 ? d : prev))
    }
  }

  /* ── 数据加载 ── */

  const reloadList = useCallback(async () => {
    const res = await fetchStudioTasks(80)
    setTasks(res.items)
    return res.items
  }, [])

  const selectTask = useCallback(async (id: number) => {
    const detail = await fetchStudioTask(id)
    const nextDraft = asDraft(detail.draft_json)
    setActiveId(id)
    setTask(detail)
    setDraft(nextDraft)
    setActiveBlockIdx(-1)
    setSel(null)
    setZoomView(null)
    setDuration(0)
    setCurTime(0)
    setActiveRowId(null)
    setPreviewUrl(null)
    clipPinsRef.current = {}
    setClipPins({})
    setClipMeta(clipMetaFromDraft(nextDraft))
    const hlMeta = highlightMetaFromDraft(nextDraft)
    highlightPinsRef.current = hlMeta
    setHighlightPins(hlMeta)
    setBindFilter('')
    setBindHits([])
    setBindPickerOpen(false)
    setAppendMode('new')
    setAppendPlanId('')
    setComposeTaskIds([])
    setPlanPickQ('')
  }, [])

  const loadPlanPicker = useCallback(async (q: string) => {
    setPlanPickBusy(true)
    try {
      const res = await fetchAdminPlans({ q: q.trim() || undefined, page: 1, page_size: 40 })
      setPlanPickItems(res.items)
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '计划列表加载失败')
    } finally {
      setPlanPickBusy(false)
    }
  }, [])

  /** 轮询刷新：只在状态变化 / 仍在处理中时覆盖草稿，避免吞掉人工编辑 */
  const refreshActive = useCallback(async (id: number) => {
    const detail = await fetchStudioTask(id)
    const prev = taskRef.current
    setTask(detail)
    if (!prev || prev.id !== id || prev.status !== detail.status || prev.status !== 'done') {
      const nextDraft = asDraft(detail.draft_json)
      setDraft(nextDraft)
      setClipMeta((prevMeta) =>
        mergeClipMeta(clipMetaFromDraft(nextDraft), prevMeta, clipPinsRef.current),
      )
    }
  }, [])

  useEffect(() => {
    let alive = true
    reloadList()
      .then((items) => {
        if (!alive || !items.length) return
        void selectTask(items[0].id)
      })
      .catch((err: unknown) => {
        if (alive) toast.err(err instanceof Error ? err.message : '加载失败')
      })
    fetchStudioDeps()
      .then((d) => {
        if (alive) setDeps(d)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const ticking = tasks.some((t) => (IN_PROGRESS as readonly string[]).includes(t.status))

  // 每 2 秒轮询进行中任务
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => {
      void reloadList()
        .then((items) => {
          if (activeId == null) return
          const hit = items.find((t) => t.id === activeId)
          const prev = taskRef.current
          if (!hit) return
          if (
            (IN_PROGRESS as readonly string[]).includes(hit.status) ||
            !prev ||
            prev.status !== hit.status
          ) {
            void refreshActive(activeId)
          }
        })
        .catch(() => undefined)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [ticking, activeId, reloadList, refreshActive])

  // 抽屉绑定时拉相关库动作
  useEffect(() => {
    if (!cueDrawerRowId) {
      setBindHits([])
      return
    }
    const q = bindFilter.trim()
    if (!q) {
      setBindHits([])
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      fetchExercises({ q, page: 1, page_size: 12 })
        .then((res) => {
          if (alive) setBindHits(res.items)
        })
        .catch(() => {
          if (alive) setBindHits([])
        })
    }, 180)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [bindFilter, cueDrawerRowId])

  // 教学视频弹窗：原地搜库换绑
  useEffect(() => {
    if (!highlightPickOpen || !pickSwapOpen) {
      setPickSearchHits([])
      return
    }
    const q = pickSearchQ.trim()
    if (!q) {
      setPickSearchHits([])
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      fetchExercises({ q, page: 1, page_size: 8 })
        .then((res) => {
          if (alive) setPickSearchHits(res.items)
        })
        .catch(() => {
          if (alive) setPickSearchHits([])
        })
    }, 180)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [highlightPickOpen, pickSwapOpen, pickSearchQ])

  /* ── 派生数据 ── */

  const rows = useMemo(() => flatRows(draft), [draft])

  useEffect(() => {
    if (!highlightPickOpen || !activeRowId) return
    const t = window.setTimeout(() => {
      document
        .querySelector<HTMLElement>(`[data-highlight-pick-id="${activeRowId}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }, 40)
    return () => window.clearTimeout(t)
  }, [highlightPickOpen, activeRowId])

  const blockRows = useMemo(
    () => (activeBlockIdx < 0 ? rows : rows.filter((r) => r.block === activeBlockIdx)),
    [rows, activeBlockIdx],
  )
  const chattyRows = useMemo(() => blockRows.filter((r) => isChattySuspect(r.ex)), [blockRows])
  const chattySuspectCount = chattyRows.length
  /** 当前板块主清单（排除闲聊折叠）；状态筛选在此之上再滤 */
  const blockListRows = useMemo(
    () => blockRows.filter((r) => !isChattySuspect(r.ex)),
    [blockRows],
  )
  const statusCounts = useMemo(() => {
    const counts = { all: blockListRows.length, check: 0, ready: 0, nodemo: 0, clipped: 0, unverified: 0 }
    for (const r of blockListRows) {
      const st = rowActionState(r.ex)
      if (st === 'check') counts.check += 1
      else if (st === 'ready') counts.ready += 1
      else if (st === 'nodemo') counts.nodemo += 1
      else if (st === 'clipped') counts.clipped += 1
      else counts.unverified += 1
    }
    return counts
  }, [blockListRows])
  const visibleRows = useMemo(() => {
    if (listFilter === 'all') return blockListRows
    return blockListRows.filter((r) => rowActionState(r.ex) === listFilter)
  }, [blockListRows, listFilter])
  /** 一键切目标：板块全部 ready，不受状态 pill 影响 */
  const readyClipRows = useMemo(
    () => blockListRows.filter((r) => rowActionState(r.ex) === 'ready'),
    [blockListRows],
  )
  const pendingAll = useMemo(() => rows.filter((r) => trafficOf(r.ex) !== 'green').length, [rows])
  const clippedCount = useMemo(
    () => rows.filter((r) => r.ex.media_status === 'clipped' || Boolean(r.ex.demo_url)).length,
    [rows],
  )

  const isExerciseOnly = task?.mode === 'exercise_only' || draft.mode === 'exercise_only'
  const composeCandidates = useMemo(
    () =>
      tasks.filter(
        (t) => activeId != null && t.id !== activeId && taskCanCompose(t),
      ),
    [tasks, activeId],
  )

  useEffect(() => {
    if (!planInfoOpen || appendMode !== 'append' || isExerciseOnly) return
    const t = window.setTimeout(() => {
      void loadPlanPicker(planPickQ)
    }, 200)
    return () => window.clearTimeout(t)
  }, [planInfoOpen, appendMode, planPickQ, loadPlanPicker, isExerciseOnly])
  const segments = task?.transcript_json?.segments || []
  const playSrc = mediaSrc(task?.play_url || task?.stored_path)
  const status = task?.status || ''
  const failedState = status === 'failed' || status === 'needs_manual_upload'
  const sourcePurged = Boolean(task && !playSrc && task.result_ref?.source_purged_at)
  const workbench = Boolean(
    task &&
      (playSrc || (sourcePurged && status === 'done')) &&
      !failedState &&
      status !== 'queued' &&
      status !== 'downloading',
  )
  const canPurgeSource = Boolean(
    task?.stored_path &&
      status !== 'downloading' &&
      status !== 'transcribing' &&
      status !== 'parsing',
  )

  // 切任务 / 存草稿后若 duration 被清掉，视频同 src 不会再派 loadedmetadata，这里兜底同步
  useEffect(() => {
    if (!playSrc) {
      setDuration(0)
      return
    }
    const el = videoRef.current
    syncDurationFromVideo(el)
    if (!el) return
    const onMeta = () => syncDurationFromVideo(el)
    el.addEventListener('loadedmetadata', onMeta)
    el.addEventListener('durationchange', onMeta)
    return () => {
      el.removeEventListener('loadedmetadata', onMeta)
      el.removeEventListener('durationchange', onMeta)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playSrc, activeId, workbench])
  const missingSub = Boolean(
    task && workbench && status === 'done' && segments.length === 0,
  )
  const showSubBanner = missingSub && !(task && skipSubtitle[task.id])
  const amberCount = useMemo(() => rows.filter((r) => trafficOf(r.ex) === 'amber').length, [rows])
  const redCount = useMemo(() => rows.filter((r) => trafficOf(r.ex) === 'red').length, [rows])
  const bars = useMemo(() => fauxBars(task?.id || 1), [task?.id])
  const platformHit = useMemo(
    () => (ingestKind === 'file' ? null : detectPlatform(ingestText, ingestKind)),
    [ingestText, ingestKind],
  )
  const cookieOk = cookieReadyFor(platformHit, cookies, cookieBrowserReady)
  const producedItems = useMemo(() => {
    const items: ProducedItem[] = []
    if (draft.cover_url) {
      items.push({
        id: 'cover',
        kind: 'cover',
        label: '计划封面',
        url: mediaSrc(draft.cover_url) || undefined,
      })
    }
    for (const r of rows) {
      if (r.ex.media_status !== 'clipped') continue
      const start = Number(r.ex.snippet?.start ?? 0)
      const end = Number(r.ex.snippet?.end ?? start)
      const pin = clipPins[r.ex.id]
      const meta = clipMeta[r.ex.id]
      const draftCover = mediaSrc(r.ex.demo_cover_url || null) || undefined
      // 本次钉住 > 缓存 > 草稿行；有钉住/草稿 demo_url 视为本次片段
      const cover = pin?.cover || meta?.cover || draftCover
      const fromSession = Boolean(pin?.cover || pin?.demo || r.ex.demo_url)
      items.push({
        id: `demo-${r.ex.id}`,
        kind: 'demo',
        label: r.ex.spoken_name || r.ex.exercise_name || `示范 ${r.n}`,
        start,
        end,
        // 必须用封面图；demo 是 mp4，塞进 <img> 会裂图
        url: cover,
        fromSession,
        rowId: r.ex.id,
      })
    }
  for (const r of rows) {
    if (!r.ex.highlight_url && !r.ex.attach_highlight) continue
    const hs = r.ex.highlight_snippet
    const start = Number(hs?.start ?? r.ex.snippet?.start ?? 0)
    const end = Number(hs?.end ?? r.ex.snippet?.end ?? start)
    const pin = highlightPins[r.ex.id]
    const draftCover = mediaSrc(r.ex.highlight_cover_url || null) || undefined
    const cover = pin?.cover || draftCover
    const fromSession = Boolean(pin?.highlight || pin?.cover || r.ex.highlight_url)
    items.push({
      id: `highlight-${r.ex.id}`,
      kind: 'highlight',
      label: r.ex.spoken_name || r.ex.exercise_name || `教学 ${r.n}`,
      start,
      end,
      url: cover,
      fromSession,
      rowId: r.ex.id,
    })
  }
    return items
  }, [draft.cover_url, rows, clipMeta, clipPins, highlightPins])

  const anchors = useMemo(
    () =>
      rows
        .map((r) => ({ r, at: anchorOf(r.ex) }))
        .filter((a): a is { r: Row; at: number } => a.at !== undefined)
        .sort((a, b) => a.at - b.at),
    [rows],
  )

  /* ── 操作：草稿 ── */

  function patchExercise(rowId: string, patch: Partial<StudioExerciseDraft>) {
    setDraft((prev) => mapRows(prev, rowId, patch))
  }

  function syncSelToActiveRow(range: { start: number; end: number } | null, rowId: string | null = activeRowId) {
    if (!range || !rowId) return
    const target = flatRows(draftRef.current).find((r) => r.ex.id === rowId)?.ex
    if (!target) return
    const start = Number(range.start.toFixed(2))
    const end = Number(range.end.toFixed(2))
    if (clipMode === 'highlight') {
      const prevHl = target.highlight_snippet || {}
      if (prevHl.start === start && prevHl.end === end) return
      patchExercise(rowId, { highlight_snippet: { ...prevHl, start, end } })
      return
    }
    const prevSnip = target.snippet || {}
    if (prevSnip.start === start && prevSnip.end === end) return
    patchExercise(rowId, { snippet: { ...prevSnip, start, end } })
  }

  useEffect(() => {
    if (!Object.keys(clippingRows).length) return
    const timer = window.setInterval(() => setClipTick((n) => n + 1), 500)
    return () => window.clearInterval(timer)
  }, [clippingRows])

  function removeExerciseRow(rowId: string) {
    const row = rows.find((r) => r.ex.id === rowId)?.ex
    const label = row?.spoken_name || row?.exercise_name || '这一项'
    if (!window.confirm(`从本任务清单删除「${label}」？只改工坊草稿，不会删除动作库 SKU。`)) return
    setDraft((prev) => ({
      ...prev,
      blocks: (prev.blocks || []).map((b) => ({
        ...b,
        exercises: (b.exercises || []).filter((ex) => ex.id !== rowId),
      })),
    }))
    if (activeRowId === rowId) setActiveRowId(null)
    toast.ok(`已从清单移除「${label}」。点「存草稿」固化；SKU 若还在库里，可到动作库页下架。`)
  }

  function removeChattySuspectRows() {
    const n = chattySuspectCount
    if (!n) return
    if (!window.confirm(`从清单移除 ${n} 条「疑似闲聊提及」？只改草稿，不删动作库。`)) return
    const drop = new Set(rows.filter((r) => isChattySuspect(r.ex)).map((r) => r.ex.id))
    setDraft((prev) => ({
      ...prev,
      blocks: (prev.blocks || []).map((b) => ({
        ...b,
        exercises: (b.exercises || []).filter((ex) => !drop.has(ex.id)),
      })),
    }))
    if (activeRowId && drop.has(activeRowId)) setActiveRowId(null)
    if (cueDrawerRowId && drop.has(cueDrawerRowId)) closeCueDrawer()
    setShowChattySuspects(false)
    toast.ok(`已移除 ${n} 条闲聊提及，记得存草稿`)
  }

  function clearRowDemo(rowId: string, opts?: { quiet?: boolean }) {
    const row = rows.find((r) => r.ex.id === rowId)?.ex
    if (!row) return
    const hadLibrary = Boolean(
      row.exercise_id &&
        (row.candidates || []).some(
          (c) => String(c.id) === String(row.exercise_id) && skuHasDemo(c) === true,
        ),
    )
    patchExercise(rowId, {
      demo_url: null,
      demo_cover_url: null,
      media_status: hadLibrary ? 'library' : row.exercise_id ? 'uncut' : 'pending_sku',
      attach_demo: false,
      replace_demo: false,
      write_library: false,
    })
    clipPinsRef.current = { ...clipPinsRef.current }
    delete clipPinsRef.current[rowId]
    setClipPins((prev) => {
      const next = { ...prev }
      delete next[rowId]
      return next
    })
    setClipMeta((prev) => {
      const next = { ...prev }
      delete next[rowId]
      return next
    })
    setPreviewUrl((prev) => {
      if (!prev) return prev
      const demo = mediaSrc(row.demo_url || null)
      if (demo && prev.startsWith(demo)) return null
      return prev
    })
    if (!opts?.quiet) {
      const label = row.spoken_name || row.exercise_name || '该动作'
      toast.ok(`已清除「${label}」示范，记得存草稿`)
    }
  }

  function clearProducedItem(item: ProducedItem) {
    if (item.kind === 'cover') {
      if (!window.confirm('清除计划封面？')) return
      setDraft((prev) => ({ ...prev, cover_url: null }))
      toast.ok('已清除计划封面，记得存草稿')
      return
    }
    if (!item.rowId) return
    const label = item.label || (item.kind === 'highlight' ? '该教学' : '该示范')
    if (item.kind === 'highlight') {
      if (!window.confirm(`清除「${label}」的教学视频切片？只改本任务草稿。`)) return
      clearRowHighlight(item.rowId)
      return
    }
    if (!window.confirm(`清除「${label}」的示范切片？只改本任务草稿。`)) return
    clearRowDemo(item.rowId)
  }

  function seekTo(sec: number) {
    const el = videoRef.current
    if (el) el.currentTime = Math.max(0, sec)
    setCurTime(Math.max(0, sec))
  }

  function stopSelLoop() {
    selLoopRef.current = false
    playUntilRef.current = null
    playRangeRef.current = null
    setSelLooping(false)
  }

  function lockZoomAround(range: { start: number; end: number }) {
    setZoomView(computeZoomView(range, duration > 0 ? duration : range.end + 30))
  }

  /** 点清单：视频 + 波形选区一起定位，并滚到波形 */
  function focusWaveAt(range: { start: number; end: number }) {
    const start = Math.max(0, range.start)
    const end = Math.max(start + 0.3, range.end)
    const next = { start, end }
    setSel(next)
    lockZoomAround(next)
    seekTo(start)
    requestAnimationFrame(() => {
      waveWrapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    })
  }

  function nudgeSel(edge: 'start' | 'end' | 'both', delta: number) {
    if (!sel || duration <= 0) return
    let next: { start: number; end: number } | null = null
    if (edge === 'both') {
      const len = sel.end - sel.start
      let start = sel.start + delta
      let end = sel.end + delta
      if (start < 0) {
        end = len
        start = 0
      }
      if (end > duration) {
        end = duration
        start = Math.max(0, end - len)
      }
      if (end - start >= 0.3) {
        next = { start, end }
        lockZoomAround(next)
        seekTo(start)
      }
    } else if (edge === 'start') {
      const start = Math.max(0, Math.min(sel.end - 0.3, sel.start + delta))
      next = { start, end: sel.end }
    } else {
      const end = Math.min(duration, Math.max(sel.start + 0.3, sel.end + delta))
      next = { start: sel.start, end }
    }
    if (!next) return
    setSel(next)
    syncSelToActiveRow(next)
  }

  function defaultSelAround(at: number): { start: number; end: number } {
    const dur = duration > 0 ? duration : at + 8
    const start = Math.max(0, at - 0.5)
    const end = Math.min(dur, start + Math.max(DEMO_MIN_SEC, 4))
    return { start, end: Math.max(start + DEMO_MIN_SEC, end) }
  }

  function rangeForRow(ex: StudioExerciseDraft, mode: 'demo' | 'highlight' = clipMode): { start: number; end: number } | null {
    if (mode === 'highlight') {
      if (ex.highlight_snippet?.start != null && ex.highlight_snippet?.end != null) {
        const s = Number(ex.highlight_snippet.start)
        const e = Number(ex.highlight_snippet.end)
        if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
          return { start: Math.max(0, s), end: Math.max(s + 0.3, e) }
        }
      }
      return defaultHighlightSelFor(ex)
    }
    if (ex.snippet?.start != null && ex.snippet?.end != null) {
      const s = Number(ex.snippet.start)
      const e = Number(ex.snippet.end)
      if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
        return { start: Math.max(0, s), end: Math.max(s + 0.3, e) }
      }
    }
    const at = anchorOf(ex)
    if (at !== undefined) return defaultSelAround(Math.max(0, at))
    return null
  }

  function switchClipMode(nextMode: 'demo' | 'highlight') {
    if (nextMode === clipMode) return
    stopSelLoop()
    videoRef.current?.pause()
    setClipMode(nextMode)
    const activeEx = activeRowId ? flatRows(draftRef.current).find((r) => r.ex.id === activeRowId)?.ex : undefined
    if (!activeEx) return
    const nextRange = rangeForRow(activeEx, nextMode)
    if (nextRange) {
      setSel(nextRange)
      lockZoomAround(nextRange)
      seekTo(nextRange.start)
    }
  }

  /** 点清单 / 锚点：定位视频+波形（动图模式自动循环，完整讲解模式定位起播） */
  function focusRow(ex: StudioExerciseDraft) {
    setActiveRowId(ex.id)
    const next = rangeForRow(ex, clipMode)
    if (!next) return
    setSel(next)
    lockZoomAround(next)
    playSelection(next, { loop: clipMode === 'demo' })
  }

  function openRowDetail(ex: StudioExerciseDraft) {
    setActiveRowId(ex.id)
    void openCueDrawer(ex)
  }

  function addManualRow() {
    const ex: StudioExerciseDraft = {
      id: `manual-${Date.now()}`,
      spoken_name: '新动作',
      target_sets: 3,
      target_reps: '8-12',
      role: 'compound',
      traffic: 'red',
      media_status: 'pending_sku',
      source_kind: 'manual',
      cues: [],
      mistakes: [],
    }
    setDraft((prev) => {
      if (!prev.blocks.length) {
        return { ...prev, blocks: [{ title: '手动填写', muscles: [], exercises: [ex] }] }
      }
      const blocks = prev.blocks.slice()
      const last = blocks[blocks.length - 1]
      blocks[blocks.length - 1] = { ...last, exercises: [...(last.exercises || []), ex] }
      return { ...prev, blocks }
    })
    setActiveRowId(ex.id)
  }

  /* ── 操作：任务 ── */

  async function onIngest() {
    setBusy(true)
    try {
      await loading.wrap('提交任务…', async () => {
        const mode = degreeToMode(processDegree, mergePlans)
        try {
          localStorage.setItem(PROCESS_LS_KEY, processDegree)
        } catch {
          /* ignore */
        }
        const res = await ingestStudioBatch({
          text: ingestKind === 'file' ? '' : ingestText,
          mode,
          merge_into_one_plan: mode === 'plan_merge',
          plan_title: planTitle || undefined,
          files: ingestKind === 'file' ? ingestFiles : [],
          pause_for_confirm: false,
          source_kind: ingestKind,
        })
        setShowIngest(false)
        setIngestText('')
        setPlanTitle('')
        setIngestFiles([])
        setMergePlans(false)
        if (fileRef.current) fileRef.current.value = ''
        await reloadList()
        if (res.items[0]) await selectTask(res.items[0].id)
        toast.ok(`已提交 ${res.items.length} 个任务 · ${DEGREE_LABEL[processDegree]}`)
      })
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '入库失败')
    } finally {
      setBusy(false)
    }
  }

  async function openIngest() {
    setProcessDegree(readStoredDegree())
    setShowDepsHelp(false)
    setShowIngest(true)
    try {
      const data = await fetchStudioCookies()
      setCookies({
        source: data.source === 'paste' ? 'paste' : 'browser',
        browser: data.browser || readStoredBrowser(),
        bilibili: data.bilibili || '',
        douyin: data.douyin || '',
        youtube: data.youtube || '',
        bilibili_set: data.bilibili_set,
        douyin_set: data.douyin_set,
        youtube_set: data.youtube_set,
      })
      setCookieBrowserReady(data.source === 'browser' && Boolean(data.updated_at))
    } catch {
      setCookieBrowserReady(false)
    }
    fetchStudioDeps()
      .then(setDeps)
      .catch(() => undefined)
  }

  async function onReadCookiesFromBrowser() {
    setCookieBusy(true)
    try {
      const browser = cookies.browser || 'chrome'
      await saveStudioCookies({ source: 'browser', browser })
      try {
        localStorage.setItem(BROWSER_LS_KEY, browser)
      } catch {
        /* ignore */
      }
      const data = await fetchStudioCookies()
      setCookies({
        source: data.source === 'paste' ? 'paste' : 'browser',
        browser: data.browser || browser,
        bilibili: data.bilibili || '',
        douyin: data.douyin || '',
        youtube: data.youtube || '',
        bilibili_set: data.bilibili_set,
        douyin_set: data.douyin_set,
        youtube_set: data.youtube_set,
      })
      setCookieBrowserReady(true)
      toast.ok(`已改为从 ${browser} 读 Cookie（请完全退出浏览器后再下载）`)
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '读取 Cookie 失败')
    } finally {
      setCookieBusy(false)
    }
  }

  async function reloadActive(id: number) {
    await reloadList()
    await selectTask(id)
  }

  async function onFallback(file: File | null) {
    if (!file || activeId == null) return
    setBusy(true)
    try {
      await uploadStudioFallback(activeId, file)
      await reloadActive(activeId)
      toast.ok('已补传，流水线继续')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '补传失败')
    } finally {
      setBusy(false)
      if (fallbackRef.current) fallbackRef.current.value = ''
    }
  }

  async function onRetryDownload() {
    if (activeId == null) return
    setBusy(true)
    try {
      await retryStudioDownload(activeId)
      await reloadActive(activeId)
      toast.ok('已重新排队下载（Cookie 可在「新建任务」里从浏览器读取）')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '重新下载失败')
    } finally {
      setBusy(false)
    }
  }

  async function onReplaceSource() {
    if (activeId == null || !relinkText.trim()) return
    setBusy(true)
    try {
      await replaceStudioSource(activeId, relinkText.trim())
      setShowRelink(false)
      setRelinkText('')
      await reloadActive(activeId)
      toast.ok('已更换链接并重新排队下载')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '更换链接失败')
    } finally {
      setBusy(false)
    }
  }

  function openRelink() {
    if (!task) return
    setRelinkText(task.source_url || task.source_text || '')
    setShowRelink(true)
  }

  async function onContinue() {
    if (activeId == null) return
    setBusy(true)
    try {
      await continueStudioPipeline(activeId)
      await reloadActive(activeId)
      toast.ok('已继续：转字幕 → 拆计划')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '继续失败')
    } finally {
      setBusy(false)
    }
  }

  async function onPurgeSource() {
    if (activeId == null || !task?.stored_path) return
    if (
      !window.confirm(
        '清理原始大视频？已切出的示范片段与封面会保留。之后要重切，需要重新上传源视频。',
      )
    ) {
      return
    }
    setBusy(true)
    try {
      const res = await purgeStudioTaskSource(activeId)
      await reloadList()
      await refreshActive(activeId)
      toast.ok(`已清理源视频，已释放 ${res.freed_mb ?? 0} MB`)
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '清理源视频失败')
    } finally {
      setBusy(false)
    }
  }

  async function onRetranscribe() {
    if (activeId == null) return
    if (
      !window.confirm(
        '用当前语音模型重新转字幕并拆动作？本地视频保留，旧字幕/动作清单会被清掉重跑。',
      )
    ) {
      return
    }
    setBusy(true)
    try {
      await retranscribeStudioTask(activeId)
      setSkipSubtitle((prev) => ({ ...prev, [activeId]: false }))
      await reloadActive(activeId)
      toast.ok('已开始重跑字幕')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '重跑字幕失败')
    } finally {
      setBusy(false)
    }
  }

  async function onDeleteTask(taskId: number, title: string) {
    if (
      !window.confirm(
        `删除任务「${title}」#${taskId}？本地视频会一并删掉；已发布的计划/动作库不会回滚。`,
      )
    ) {
      return
    }
    setBusy(true)
    try {
      await deleteStudioTask(taskId)
      if (activeId === taskId) {
        setActiveId(null)
        setTask(null)
        setDraft({ plan_title: '', blocks: [] })
      }
      await reloadList()
      toast.ok('任务已删除')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  async function onSkipTranscribe() {
    if (activeId == null) return
    if (!window.confirm('跳过自动字幕，直接进工作台手填动作？视频还在，之后仍可点「重跑字幕」。')) return
    setBusy(true)
    try {
      const next = await skipStudioTranscribe(activeId)
      const nextDraft = asDraft(next.draft_json)
      setTask(next)
      setDraft(nextDraft)
      clipPinsRef.current = {}
      setClipPins({})
      setClipMeta(clipMetaFromDraft(nextDraft))
      setSkipSubtitle((prev) => ({ ...prev, [activeId]: true }))
      await reloadList()
      toast.ok('已跳过字幕，可在右栏手填动作')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '跳过失败')
    } finally {
      setBusy(false)
    }
  }

  async function onVlmVerify() {
    if (activeId == null) return
    setBusy(true)
    setVlmBusy(true)
    try {
      const res = await verifyStudioTaskVlm(activeId)
      setTask(res.task)
      setDraft(asDraft(res.task.draft_json))
      toast.ok(`校验完成：绿 ${res.green} · 黄 ${res.yellow} · 红 ${res.red}`)
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : 'VLM 校验失败')
    } finally {
      setVlmBusy(false)
      setBusy(false)
    }
  }

  async function copyMobileUploadPath() {
    const path = '/studio/mobile-upload'
    try {
      await navigator.clipboard.writeText(path)
      toast.ok('已复制路径')
    } catch {
      toast.err('复制失败，请手动选择路径')
    }
  }

  async function onReparse() {
    if (activeId == null) return
    setBusy(true)
    try {
      await loading.wrap('解析中…', async () => {
        const next = await reparseStudioTask(activeId)
        setTask(next)
        setDraft(asDraft(next.draft_json))
        const engine = (next.draft_json as StudioDraft | undefined)?.parse_engine
        toast.ok(
          engine === 'llm'
            ? `AI 已重新拆出 ${next.exercise_count ?? next.score?.total ?? 0} 个动作`
            : `启发式兜底 · ${next.exercise_count ?? next.score?.total ?? 0} 个动作（检查 LLM 配置）`,
        )
      })
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '重新拆动作失败')
    } finally {
      setBusy(false)
    }
  }

  async function onSaveDraft(next: StudioDraft = draft, quiet = false) {
    if (activeId == null) return
    setBusy(true)
    try {
      const saved = await saveStudioDraft(activeId, next)
      setTask(saved)
      // 已发布时服务端会用 PlanTemplate 标题盖回，避免补示范后仍显示发布前短名
      const serverDraft = asDraft(saved.draft_json)
      if (serverDraft.plan_title && serverDraft.plan_title !== (next.plan_title || '')) {
        setDraft({ ...next, plan_title: serverDraft.plan_title })
      }
      void reloadList().catch(() => undefined)
      if (!quiet) toast.ok('草稿已保存')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function onUploadCover(file: File | null) {
    if (!file || activeId == null) return
    setBusy(true)
    try {
      const next = await uploadStudioTaskCover(activeId, file)
      setTask(next)
      setDraft(asDraft(next.draft_json))
      toast.ok('封面已上传')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '封面上传失败')
    } finally {
      setBusy(false)
      if (coverRef.current) coverRef.current.value = ''
    }
  }

  /* ── 操作：选区 → 示范片段 ── */
  function selDurationSec(range: { start: number; end: number } | null = sel) {
    if (!range) return 0
    return range.end - range.start
  }

  function assertDemoDuration(range: { start: number; end: number } | null = sel): boolean {
    const dur = selDurationSec(range)
    if (dur < DEMO_MIN_SEC) {
      toast.err(`示范太短：至少 ${DEMO_MIN_SEC} 秒（现在 ${(dur).toFixed(1)}s）`)
      return false
    }
    if (dur > DEMO_MAX_SEC) {
      toast.err(`示范太长：最多 ${DEMO_MAX_SEC} 秒，请缩短选区（现在 ${(dur).toFixed(1)}s）`)
      return false
    }
    return true
  }

  /** 示范落点：未绑/失效不能写库；已绑要区分库里有没有示范 */
  function demoRowLibState(ex: StudioExerciseDraft): {
    kind: 'unbound' | 'stale' | 'bound'
    skuName?: string
    hasDemo?: boolean
  } {
    // 失效只看「无有效 id」；重绑后即使旧标还在，有 exercise_id 就算已对应
    if (!ex.exercise_id) {
      return ex.sku_missing
        ? { kind: 'stale', skuName: ex.exercise_name || undefined }
        : { kind: 'unbound' }
    }
    const hit = (ex.candidates || []).find((c) => String(c.id) === String(ex.exercise_id))
    const known = skuHasDemo(hit)
    const hasDemo = ex.media_status === 'library' ? true : known
    return {
      kind: 'bound',
      skuName: ex.exercise_name || `ID ${ex.exercise_id}`,
      hasDemo: hasDemo === true ? true : hasDemo === false ? false : undefined,
    }
  }

  function assertHighlightDuration(range: { start: number; end: number } | null = sel): boolean {
    const dur = selDurationSec(range)
    if (dur < HIGHLIGHT_MIN_SEC) {
      toast.err(`教学视频太短：至少 ${HIGHLIGHT_MIN_SEC} 秒（现在 ${dur.toFixed(1)}s）`)
      return false
    }
    if (dur > HIGHLIGHT_MAX_SEC) {
      toast.err(`教学视频太长：最多 ${HIGHLIGHT_MAX_SEC} 秒，请缩短选区（现在 ${dur.toFixed(1)}s）`)
      return false
    }
    return true
  }

  function defaultHighlightSelFor(ex: StudioExerciseDraft): { start: number; end: number } | null {
    const evidenceStart =
      ex.evidence?.start != null && Number.isFinite(Number(ex.evidence.start))
        ? Number(ex.evidence.start)
        : undefined
    const at = anchorOf(ex) ?? evidenceStart
    if (at === undefined) return null
    const start = Math.max(0, at - 0.2)
    const ordered = [...anchors].sort((a, b) => a.at - b.at)
    const idx = ordered.findIndex(({ r }) => r.ex.id === ex.id)
    let end = start + HIGHLIGHT_DEFAULT_CAP
    if (idx >= 0 && idx < ordered.length - 1) {
      end = Math.min(end, ordered[idx + 1].at - 0.15)
    }
    if (duration > 0) end = Math.min(end, duration)
    end = Math.max(start + HIGHLIGHT_MIN_SEC, end)
    if (duration > 0 && end > duration) {
      end = duration
      if (end - start < HIGHLIGHT_MIN_SEC) return null
    }
    if (end - start > HIGHLIGHT_DEFAULT_CAP) end = start + HIGHLIGHT_DEFAULT_CAP
    if (end - start < HIGHLIGHT_MIN_SEC) return null
    return { start, end }
  }

  /** 教学选区：示范长度过短时先按锚点拉长，再校验上下限 */
  function ensureHighlightSel(): { start: number; end: number } | null {
    let range = sel
    const dur = range ? selDurationSec(range) : 0
  if (!range || dur < HIGHLIGHT_MIN_SEC) {
    const prefer =
        rows.find((r) => r.ex.id === activeRowId) || rows.find((r) => anchorOf(r.ex) != null) || rows[0]
      if (!prefer) {
        if (!range) toast.err('先在波形上拖一段选区，或点动作锚点')
        return null
      }
      const next = defaultHighlightSelFor(prefer.ex)
      if (!next) {
        if (!range) toast.err('需要动作锚点才能默认拉长教学选区')
        return null
      }
      range = next
      setSel(next)
      lockZoomAround(next)
      seekTo(next.start)
    }
    if (!assertHighlightDuration(range)) return null
    return range
  }

  function openHighlightPick() {
    if (!rows.length) {
      toast.err('还没有动作清单')
      return
    }
    if (!ensureHighlightSel()) return
    const target = rows.find((r) => r.ex.id === activeRowId) || rows[0]
    setPickRowId(target.ex.id)
    setPickSwapOpen(false)
    setPickSearchQ(target.ex.spoken_name || target.ex.exercise_name || '')
    setHighlightPickOpen(true)
  }

  function highlightRowLibState(ex: StudioExerciseDraft): {
    kind: 'unbound' | 'stale' | 'bound'
    skuName?: string
    hasHighlight?: boolean
  } {
    if (!ex.exercise_id) {
      return ex.sku_missing
        ? { kind: 'stale', skuName: ex.exercise_name || undefined }
        : { kind: 'unbound' }
    }
    const hit = (ex.candidates || []).find((c) => String(c.id) === String(ex.exercise_id))
    const known = skuHasHighlight(hit)
    const hasHighlight = known
    return {
      kind: 'bound',
      skuName: ex.exercise_name || `ID ${ex.exercise_id}`,
      hasHighlight: hasHighlight === true ? true : hasHighlight === false ? false : undefined,
    }
  }

  async function attachHighlightToRow(r: Row, writeToLibrary: boolean) {
    const range = ensureHighlightSel()
    if (!range) return
    const lib = highlightRowLibState(r.ex)
    const toLibrary = Boolean(isExerciseOnly || writeToLibrary)
    if (toLibrary && !isExerciseOnly) {
      if (lib.kind === 'stale') {
        toast.err('原绑定已失效，请在清单重新绑到库里的动作')
        return
      }
      if (lib.kind === 'unbound') {
        toast.err('还没对应库动作。先绑已有 SKU，或到详情新建，再写入库')
        return
      }
    }
    setHighlightPickOpen(false)
    setActiveRowId(r.ex.id)
    await onAttachHighlightNow(
      {
        ...r.ex,
        highlight_snippet: { start: range.start, end: range.end },
        attach_highlight: true,
      },
      { writeToLibrary: toLibrary, skuHasHighlight: lib.kind === 'bound' ? lib.hasHighlight : undefined },
    )
  }

  async function quickBindAndAttach(r: Row, mode: 'candidate' | 'create') {
    const range = ensureHighlightSel()
    if (!range || !assertHighlightDuration(range)) return
    let boundPatch: Partial<StudioExerciseDraft> | null = null
    if (mode === 'candidate') {
      const top = r.ex.candidates?.[0]
      if (!top) return
      adoptCandidate(r.ex, top)
      boundPatch = {
        exercise_id: String(top.id),
        exercise_name: top.name_zh,
        sku_missing: false,
      }
    } else {
      const name = (r.ex.spoken_name || r.ex.exercise_name || '').trim() || '新动作'
      const created = await onQuickCreate({ ...r.ex, media_status: 'uncut' }, name)
      if (!created?.exercise_id) return
      boundPatch = created
    }
    const mergedEx: StudioExerciseDraft = { ...r.ex, ...boundPatch }
    setActiveRowId(r.ex.id)
    setHighlightPickOpen(false)
    await onAttachHighlightNow(
      {
        ...mergedEx,
        highlight_snippet: { start: range.start, end: range.end },
        attach_highlight: true,
      },
      { writeToLibrary: true, skuHasHighlight: mode === 'create' ? false : skuHasHighlight(r.ex.candidates?.[0]) },
    )
  }

  async function bindAndAttachExercise(r: Row, hit: StudioMatchCandidate | ExerciseListItem) {
    const range = ensureHighlightSel()
    if (!range || !assertHighlightDuration(range)) return
    adoptCandidate(r.ex, hit)
    const mergedEx: StudioExerciseDraft = {
      ...r.ex,
      exercise_id: String(hit.id),
      exercise_name: hit.name_zh,
      sku_missing: false,
    }
    setActiveRowId(r.ex.id)
    setPickSwapOpen(false)
    setHighlightPickOpen(false)
    await onAttachHighlightNow(
      {
        ...mergedEx,
        highlight_snippet: { start: range.start, end: range.end },
        attach_highlight: true,
      },
      { writeToLibrary: true, skuHasHighlight: skuHasHighlight(hit) },
    )
  }

  function mergeBlocksToSingle() {
    if (draft.blocks.length <= 1) return
    const allEx = draft.blocks.flatMap((b) => b.exercises || [])
    const counts: Record<string, number> = {}
    for (const ex of allEx) {
      if (ex.role === 'warmup') continue
      const m = (ex.target_muscle || '').trim()
      if (m && m !== '全身') counts[m] = (counts[m] || 0) + 1
    }
    const dom = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || ''
    const mainBlock = draft.blocks.find((b) => !['热身', '热身激活', '激活'].includes((b.title || '').trim())) || draft.blocks[0]
    const nextDraft: StudioDraft = {
      ...draft,
      blocks: [
        {
          ...mainBlock,
          title: mainBlock.title || (dom ? `${dom}训练` : '当日训练'),
          muscles: dom ? [dom] : mainBlock.muscles,
          exercises: allEx,
        },
      ],
    }
    setDraft(nextDraft)
    setActiveBlockIdx(-1)
    void onSaveDraft(nextDraft, true)
    toast.ok('已合并为单板块（热身与正式动作均保留）')
  }

  async function onSyncPublishedPlan() {
    if (activeId == null) return
    setBusy(true)
    try {
      const res = await loading.wrap('正在同步到已发布计划…', () =>
        syncStudioPlan(activeId, { draft, mode: syncMode }),
      )
      setTask(res.task)
      setDraft(asDraft(res.task.draft_json))
      setSyncModalOpen(false)
      await reloadList()
      toast.ok(`已同步更新 ${res.updated_rows} 条动作到计划`)
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '同步失败')
    } finally {
      setBusy(false)
    }
  }

  function markSelPoint(edge: 'start' | 'end') {
    if (!duration) return
    const v = videoRef.current
    const t = Math.max(0, Math.min(duration, v ? v.currentTime : curTime))
    let next: { start: number; end: number }
    if (edge === 'start') {
      const curEnd = sel?.end ?? Math.min(duration, t + 5)
      next = curEnd > t + 0.5 ? { start: t, end: curEnd } : { start: t, end: Math.min(duration, t + 5) }
    } else {
      const curStart = sel?.start ?? Math.max(0, t - 5)
      next = t > curStart + 0.5 ? { start: curStart, end: t } : { start: Math.max(0, t - 5), end: t }
    }
    setSel(next)
    lockZoomAround(next)
    syncSelToActiveRow(next)
    toast.ok(edge === 'start' ? `起点设为 ${fmtPrecise(next.start)}` : `终点设为 ${fmtPrecise(next.end)}`)
  }

  function clearRowHighlight(rowId: string, opts?: { quiet?: boolean }) {
    const row = rows.find((r) => r.ex.id === rowId)?.ex
    if (!row) return
    patchExercise(rowId, {
      highlight_url: null,
      highlight_cover_url: null,
      highlight_snippet: null,
      attach_highlight: false,
      write_highlight_library: false,
    })
    highlightPinsRef.current = { ...highlightPinsRef.current }
    delete highlightPinsRef.current[rowId]
    setHighlightPins((prev) => {
      const next = { ...prev }
      delete next[rowId]
      return next
    })
    if (!opts?.quiet) {
      const label = row.spoken_name || row.exercise_name || '该动作'
      toast.ok(`已清除「${label}」教学视频，记得存草稿`)
    }
  }

  async function onSetPlanCover() {
    if (activeId == null || !sel) {
      toast.err('先在波形上拖一段选区')
      return
    }
    setBusy(true)
    try {
      const res = await previewStudioClip(activeId, sel.start, sel.end)
      setDraft((prev) => ({ ...prev, cover_url: res.cover_url }))
      setPlanInfoOpen(true)
      toast.ok('已设为计划封面，记得存草稿')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '设置计划封面失败（需 ffmpeg）')
    } finally {
      setBusy(false)
    }
  }

  function playSelection(range?: { start: number; end: number } | null, opts?: { loop?: boolean }) {
    const el = videoRef.current
    const target = range ?? sel
    if (!el || !target) return
    const next = { start: target.start, end: target.end }
    playRangeRef.current = next
    playUntilRef.current = next.end
    const looping = opts?.loop !== false
    selLoopRef.current = looping
    setSelLooping(looping)
    ignorePauseRef.current = true
    el.muted = true
    el.currentTime = next.start
    setCurTime(next.start)
    void el.play()
      .catch(() => undefined)
      .finally(() => {
        window.setTimeout(() => {
          ignorePauseRef.current = false
        }, 80)
      })
  }

  /* ── 波形拖拽（总览 + 微调轴） ── */

  function posToSecOverview(clientX: number) {
    const el = waveRef.current
    if (!el || !duration) return 0
    const rect = el.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return ratio * duration
  }

  function posToSecZoom(clientX: number) {
    const el = zoomWaveRef.current
    const zv = zoomView
    if (!el || !zv || zv.end <= zv.start) return 0
    const rect = el.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return zv.start + ratio * (zv.end - zv.start)
  }

  function relocateSelTo(t: number, len: number) {
    const L = Math.max(0.3, len)
    let start = Math.max(0, Math.min(duration - L, t))
    let end = start + L
    if (end > duration) {
      end = duration
      start = Math.max(0, end - L)
    }
    const next = { start, end }
    setSel(next)
    lockZoomAround(next)
    syncSelToActiveRow(next)
    seekTo(start)
    playSelection(next)
    return next
  }

  /** 清空总览选区，再拖即为全新自由选区（不残留旧长度/位置） */
  function resetSelection() {
    stopSelLoop()
    videoRef.current?.pause()
    setSel(null)
    setZoomView(null)
  }

  function onWaveDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!duration || !waveRef.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    stopSelLoop()
    videoRef.current?.pause()
    const t = posToSecOverview(e.clientX)
    const width = waveRef.current.getBoundingClientRect().width
    // 总览短选区：仅按在绿条附近才整段挪（收窄命中，减少误触）；两端精修交给微调轴
    if (sel) {
      const selPx = ((sel.end - sel.start) / duration) * width
      const mid = (sel.start + sel.end) / 2
      const nearBlob =
        (Math.abs(t - mid) / duration) * width < Math.max(10, selPx / 2 + 4)
      if (selPx < 56 && nearBlob) {
        dragRef.current = {
          mode: 'move',
          anchor: t,
          moved: false,
          surface: 'overview',
          moveStart0: sel.start,
          moveEnd0: sel.end,
        }
        return
      }
      const hitPx = 16
      const near = (sec: number) => (Math.abs(t - sec) / duration) * width < hitPx
      if (selPx >= 56 && near(sel.start) && Math.abs(t - sel.start) <= Math.abs(t - sel.end)) {
        dragRef.current = { mode: 'start', anchor: t, moved: false, surface: 'overview' }
        return
      }
      if (selPx >= 56 && near(sel.end)) {
        dragRef.current = { mode: 'end', anchor: t, moved: false, surface: 'overview' }
        return
      }
    }
    dragRef.current = { mode: 'new', anchor: t, moved: false, surface: 'overview' }
  }

  function onZoomDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!duration || !zoomView || !sel) return
    e.currentTarget.setPointerCapture(e.pointerId)
    e.stopPropagation()
    stopSelLoop()
    videoRef.current?.pause()
    const t = posToSecZoom(e.clientX)
    const width = e.currentTarget.getBoundingClientRect().width
    const span = Math.max(0.001, zoomView.end - zoomView.start)
    const px = (sec: number) => ((sec - zoomView.start) / span) * width
    const distStart = Math.abs(px(sel.start) - (e.clientX - e.currentTarget.getBoundingClientRect().left))
    const distEnd = Math.abs(px(sel.end) - (e.clientX - e.currentTarget.getBoundingClientRect().left))
    const hit = 28
    // 短选区：左半改起点、右半改终点；中间拖 = 整段平移（字幕偏早就往后拖）
    const inside = t >= sel.start && t <= sel.end
    const mid = (sel.start + sel.end) / 2
    if (distStart <= hit && distStart <= distEnd) {
      dragRef.current = { mode: 'start', anchor: t, moved: false, surface: 'zoom' }
    } else if (distEnd <= hit) {
      dragRef.current = { mode: 'end', anchor: t, moved: false, surface: 'zoom' }
    } else if (inside) {
      dragRef.current = {
        mode: 'move',
        anchor: t,
        moved: false,
        surface: 'zoom',
        moveStart0: sel.start,
        moveEnd0: sel.end,
      }
    } else if (t < mid) {
      dragRef.current = { mode: 'start', anchor: t, moved: false, surface: 'zoom' }
    } else {
      dragRef.current = { mode: 'end', anchor: t, moved: false, surface: 'zoom' }
    }
  }

  function onWaveMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current
    if (!d || !duration || d.surface !== 'overview') return
    const t = posToSecOverview(e.clientX)
    if (Math.abs(t - d.anchor) / duration > 0.003) d.moved = true
    if (!d.moved) return
    if (d.mode === 'move' && d.moveStart0 != null && d.moveEnd0 != null) {
      const len = d.moveEnd0 - d.moveStart0
      let start = d.moveStart0 + (t - d.anchor)
      let end = start + len
      if (start < 0) {
        start = 0
        end = len
      }
      if (end > duration) {
        end = duration
        start = Math.max(0, end - len)
      }
      setSel({ start, end })
      seekTo(start)
      return
    }
    seekTo(t)
    if (d.mode === 'new') {
      setSel({ start: Math.min(d.anchor, t), end: Math.max(d.anchor, t) })
    } else if (d.mode === 'start') {
      setSel((prev) => (prev ? { start: Math.min(t, prev.end - 0.3), end: prev.end } : prev))
    } else if (d.mode === 'end') {
      setSel((prev) => (prev ? { start: prev.start, end: Math.max(t, prev.start + 0.3) } : prev))
    }
  }

  function onZoomMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current
    if (!d || !duration || d.surface !== 'zoom' || !zoomView) return
    const t = posToSecZoom(e.clientX)
    const span = Math.max(0.001, zoomView.end - zoomView.start)
    if (Math.abs(t - d.anchor) / span > 0.002) d.moved = true
    if (!d.moved) return
    if (d.mode === 'move' && d.moveStart0 != null && d.moveEnd0 != null) {
      const len = d.moveEnd0 - d.moveStart0
      let start = d.moveStart0 + (t - d.anchor)
      let end = start + len
      if (start < 0) {
        start = 0
        end = len
      }
      if (end > duration) {
        end = duration
        start = Math.max(0, end - len)
      }
      setSel({ start, end })
      seekTo(start)
      return
    }
    seekTo(t)
    if (d.mode === 'new') {
      setSel({ start: Math.min(d.anchor, t), end: Math.max(d.anchor, t) })
    } else if (d.mode === 'start') {
      setSel((prev) => (prev ? { start: Math.min(t, prev.end - 0.3), end: prev.end } : prev))
    } else if (d.mode === 'end') {
      setSel((prev) => (prev ? { start: prev.start, end: Math.max(t, prev.start + 0.3) } : prev))
    }
  }

  function finishWaveDrag(e: ReactPointerEvent<HTMLDivElement>, surface: 'overview' | 'zoom') {
    const d = dragRef.current
    if (!d || d.surface !== surface) return
    dragRef.current = null
    const readSec = surface === 'zoom' ? posToSecZoom : posToSecOverview
    const t = readSec(e.clientX)
    if (!d.moved) {
      // 总览单击空白：整段跳到这里（长度不变）——偏了整窗时靠这个，不靠下面 ±0.5s
      if (surface === 'overview' && sel) {
        const pad = 0.15
        if (t < sel.start - pad || t > sel.end + pad) {
          relocateSelTo(t, sel.end - sel.start)
          return
        }
      }
      seekTo(t)
      return
    }
    if (d.mode === 'new') {
      setSel((prev) => {
        if (!prev || prev.end - prev.start < 0.5) {
          setZoomView(null)
          return null
        }
        lockZoomAround(prev)
        syncSelToActiveRow(prev)
        playSelection(prev)
        return prev
      })
      return
    }
    setSel((prev) => {
      if (prev) {
        lockZoomAround(prev)
        syncSelToActiveRow(prev)
        playSelection(prev)
      }
      return prev
    })
  }

  function onWaveUp(e: ReactPointerEvent<HTMLDivElement>) {
    finishWaveDrag(e, 'overview')
  }

  function onZoomUp(e: ReactPointerEvent<HTMLDivElement>) {
    finishWaveDrag(e, 'zoom')
  }

  /* ── 操作：动作库 ── */

  const isFemalePlan = (draft.scene_tag || '') === '女性专项'

  async function onQuickCreate(ex: StudioExerciseDraft, preferredName?: string) {
    if (activeId == null) return null
    const name = (preferredName || ex.spoken_name || ex.exercise_name || '').trim() || '新动作'
    const key = normExerciseName(name)
    setBusy(true)
    try {
      // 新建前查重：同名 / 别名命中则提示直接绑定，避免再造一条
      try {
        const found = await fetchExercises({ q: name, page: 1, page_size: 20 })
        const hit = found.items.find((item) => {
          if (normExerciseName(item.name_zh) === key) return true
          return (item.aliases || []).some((a) => normExerciseName(a) === key)
        })
        if (hit) {
          const bind = window.confirm(`库里已有「${hit.name_zh}」#${hit.id}，直接绑定？`)
          if (bind) {
            adoptCandidate(ex, hit)
            setBindPickerOpen(false)
            return {
              exercise_id: hit.id,
              exercise_name: hit.name_zh,
              traffic: 'green' as const,
            }
          }
          return null
        }
      } catch {
        // 查重失败不拦新建
      }
      const clipped = ex.media_status === 'clipped'
      const res = await quickCreateStudioExercise({
        task_id: activeId,
        spoken_name: name,
        muscle: ex.target_muscle || '胸',
        gear: ex.gear || undefined,
        role: ex.role || 'isolation',
        start: clipped ? ex.snippet?.start : undefined,
        end: clipped ? ex.snippet?.end : undefined,
        attach_demo: clipped,
      })
      const patch: Partial<StudioExerciseDraft> = {
        exercise_id: res.exercise.id,
        exercise_name: res.exercise.name_zh,
        traffic: 'green',
        match_confidence: 1,
        sku_missing: false,
        // 新建 SKU 默认无示范；只有本计划已切才标 clipped
        media_status: clipped ? 'clipped' : 'uncut',
      }
      patchExercise(ex.id, patch)
      toast.ok(`已新建 · ${res.exercise.name_zh}`)
      return patch
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '新建失败')
      return null
    } finally {
      setBusy(false)
    }
  }

  function clipHighlightRangeFor(ex: StudioExerciseDraft): { start: number; end: number } | null {
    if (sel && sel.end - sel.start >= HIGHLIGHT_MIN_SEC - 0.01) return sel
    if (ex.highlight_snippet?.start != null && ex.highlight_snippet?.end != null) {
      const start = Number(ex.highlight_snippet.start)
      const end = Number(ex.highlight_snippet.end)
      if (end > start) return { start, end }
    }
    return ensureHighlightSel()
  }

  /**
   * 切示范共用入口。须显式传入 range，避免批量时被全局 sel 污染。
   * 成功后把 range 写回本地 snippet，供「覆盖库示范」复用。
   */
  async function runAttachDemo(
    ex: StudioExerciseDraft,
    range: { start: number; end: number },
    opts?: {
      writeToLibrary?: boolean
      fillLibraryIfMissing?: boolean
      skuHasDemo?: boolean
      confirmOverwrite?: boolean
      quietToast?: boolean
      manageBusy?: boolean
    },
  ): Promise<{ ok: boolean; wroteToLibrary?: boolean }> {
    if (activeId == null) return { ok: false }
    const writeToLibrary = Boolean(opts?.writeToLibrary) || isExerciseOnly
    const fillLibraryIfMissing = !writeToLibrary && Boolean(opts?.fillLibraryIfMissing)
    let exerciseId = ex.exercise_id
    if (writeToLibrary) {
      if (!exerciseId) {
        if (!isExerciseOnly) {
          toast.err('写入动作库前请先绑已有动作，或点详情新建')
          return { ok: false }
        }
        const created = await onQuickCreate({ ...ex, media_status: 'uncut' })
        exerciseId = created?.exercise_id || null
        if (!exerciseId) return { ok: false }
      }
      if (ex.sku_missing) {
        toast.err('原绑定已失效，请重新绑库后再写入库')
        return { ok: false }
      }
    }
    if (!assertDemoDuration(range)) return { ok: false }
    if (writeToLibrary && opts?.confirmOverwrite !== false) {
      const label = ex.exercise_name || ex.spoken_name || '该动作'
      const hasDemo = opts?.skuHasDemo
      const ok = window.confirm(
        hasDemo === true
          ? `「${label}」动作库已有示范，用这段替换？`
          : hasDemo === false
            ? `「${label}」库里还没有示范，把这段补进去？`
            : `把「${label}」的示范写入动作库？若 SKU 已有示范会被盖掉。`,
      )
      if (!ok) return { ok: false }
    }
    const manageBusy = opts?.manageBusy !== false
    if (manageBusy) setBusy(true)
    const clippedRange = { start: Number(range.start.toFixed(2)), end: Number(range.end.toFixed(2)) }
    // 切片前立即固化该行选区，切走再回来也不会弹回旧位置
    patchExercise(ex.id, { snippet: { ...ex.snippet, ...clippedRange } })
    setClippingRows((prev) => ({
      ...prev,
      [ex.id]: { start: clippedRange.start, end: clippedRange.end, startedAt: Date.now() },
    }))
    try {
      const cover = ex.cover_sec
      const coverSec =
        cover != null && Number.isFinite(Number(cover)) && Number(cover) >= range.start && Number(cover) <= range.end
          ? Number(cover)
          : undefined
      const res = await attachStudioDemo({
        task_id: activeId,
        exercise_id: exerciseId || undefined,
        start: range.start,
        end: range.end,
        row_id: ex.id,
        write_to_library: writeToLibrary,
        ...(fillLibraryIfMissing ? { fill_library_if_missing: true } : {}),
        ...(coverSec != null ? { cover_sec: coverSec } : {}),
      })
      const demoUrl = mediaSrc(res.demo?.demo_url || null) || undefined
      const coverUrl = mediaSrc(res.demo?.cover_url || null) || undefined
      if (!demoUrl && !coverUrl) {
        throw new Error('切片成功但没返回文件地址，请检查 ffmpeg / 存储')
      }
      const wroteToLibrary = Boolean(res.wrote_to_library) || writeToLibrary
      const pin = { demo: demoUrl, cover: coverUrl }
      const patch: Partial<StudioExerciseDraft> = {
        ...(exerciseId ? { exercise_id: exerciseId } : {}),
        attach_demo: true,
        replace_demo: writeToLibrary,
        write_library: writeToLibrary || wroteToLibrary,
        media_status: 'clipped',
        demo_url: res.demo?.demo_url || null,
        demo_cover_url: res.demo?.cover_url || null,
        snippet: { ...ex.snippet, start: range.start, end: range.end },
      }
      const patched = mapRows(draftRef.current, ex.id, patch)
      setDraft(patched)
      clipPinsRef.current = { ...clipPinsRef.current, [ex.id]: pin }
      setClipPins((p) => ({ ...p, [ex.id]: pin }))
      setClipMeta((p) => ({ ...p, [ex.id]: pin }))
      if (demoUrl) setPreviewUrl(`${demoUrl}${demoUrl.includes('?') ? '&' : '?'}v=${Date.now()}`)
      await onSaveDraft(patched, true)
      if (!opts?.quietToast) {
        toast.ok(
          writeToLibrary
            ? `「${ex.spoken_name || ex.exercise_name || '该动作'}」已写入动作库`
            : wroteToLibrary
              ? `「${ex.spoken_name || ex.exercise_name || '该动作'}」已挂本计划，并顺手补入动作库`
              : `「${ex.spoken_name || ex.exercise_name || '该动作'}」示范已挂到本计划`,
        )
      }
      return { ok: true, wroteToLibrary }
    } catch (err: unknown) {
      if (!opts?.quietToast) toast.err(err instanceof Error ? err.message : '写入示范失败')
      return { ok: false }
    } finally {
      setClippingRows((prev) => {
        if (!(ex.id in prev)) return prev
        const next = { ...prev }
        delete next[ex.id]
        return next
      })
      if (manageBusy) setBusy(false)
    }
  }

  async function onClipActiveRow() {
    if (!sel) {
      toast.err('先在波形上拖一段选区')
      return
    }
    if (!assertDemoDuration(sel)) return
    const target = rows.find((r) => r.ex.id === activeRowId)
    if (!target) {
      toast.err('请先在右侧点选一行动作')
      return
    }
    await runAttachDemo(target.ex, sel, {
      writeToLibrary: false,
      fillLibraryIfMissing: autoFillLibrary,
    })
  }

  async function onBatchClipReady() {
    const targets = readyClipRows
    if (!targets.length) {
      toast.err('当前没有待切片动作')
      return
    }
    if (activeId == null) return
    setBusy(true)
    setBatchClipProgress({ done: 0, total: targets.length })
    let okN = 0
    let fillN = 0
    let failN = 0
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const r = targets[i]
        // 取最新草稿行（前面成功可能已改 draft）
        const fresh =
          flatRows(draftRef.current).find((x) => x.ex.id === r.ex.id)?.ex || r.ex
        const start = Number(fresh.snippet?.start)
        const end = Number(fresh.snippet?.end)
        if (!(Number.isFinite(start) && Number.isFinite(end) && start < end)) {
          failN += 1
          setBatchClipProgress({ done: i + 1, total: targets.length })
          continue
        }
        const res = await runAttachDemo(
          fresh,
          { start, end },
          {
            writeToLibrary: false,
            fillLibraryIfMissing: autoFillLibrary,
            quietToast: true,
            manageBusy: false,
          },
        )
        if (res.ok) {
          okN += 1
          if (res.wroteToLibrary) fillN += 1
        } else failN += 1
        setBatchClipProgress({ done: i + 1, total: targets.length })
      }
      const fillPart = fillN ? `（顺手补入动作库 ${fillN} 条）` : ''
      const failPart = failN ? `，失败 ${failN} 条` : ''
      toast.ok(`已切 ${okN}/${targets.length} 条${fillPart}${failPart}`)
    } finally {
      setBatchClipProgress(null)
      setBusy(false)
    }
  }

  async function onAttachHighlightNow(
    ex: StudioExerciseDraft,
    opts?: { writeToLibrary?: boolean; skuHasHighlight?: boolean },
  ) {
    if (activeId == null) return
    const writeToLibrary = opts?.writeToLibrary ?? isExerciseOnly
    let exerciseId = ex.exercise_id
    if (writeToLibrary) {
      if (!exerciseId) {
        if (!isExerciseOnly) {
          toast.err('写入动作库前请先绑已有动作，或点行内新建')
          return
        }
        const created = await onQuickCreate({ ...ex, media_status: 'uncut' })
        exerciseId = created?.exercise_id || null
        if (!exerciseId) return
      }
      if (ex.sku_missing) {
        toast.err('原绑定已失效，请重新绑库后再写入库')
        return
      }
    }
    const range = clipHighlightRangeFor(ex)
    if (!range) {
      toast.err(`请先拖出 ${HIGHLIGHT_MIN_SEC}～${HIGHLIGHT_MAX_SEC} 秒选区`)
      return
    }
    if (!assertHighlightDuration(range)) return
    if (writeToLibrary) {
      const label = ex.exercise_name || ex.spoken_name || '该动作'
      const hasHighlight = opts?.skuHasHighlight
      const ok = window.confirm(
        hasHighlight === true
          ? `「${label}」动作库已有教学视频，用这段替换？`
          : hasHighlight === false
            ? `「${label}」库里还没有教学视频，把这段补进去？`
            : `把「${label}」的教学视频写入动作库 highlight_video？若已有会被盖掉。`,
      )
      if (!ok) return
    }
    const clippedRange = { start: Number(range.start.toFixed(2)), end: Number(range.end.toFixed(2)) }
    patchExercise(ex.id, { highlight_snippet: clippedRange })
    setClippingRows((prev) => ({
      ...prev,
      [ex.id]: { start: clippedRange.start, end: clippedRange.end, startedAt: Date.now() },
    }))
    setBusy(true)
    try {
      const res = await attachStudioHighlight({
        task_id: activeId,
        exercise_id: exerciseId || undefined,
        start: clippedRange.start,
        end: clippedRange.end,
        row_id: ex.id,
        write_to_library: writeToLibrary,
      })
      const highlightUrl = mediaSrc(res.highlight?.highlight_url || null) || undefined
      const coverUrl = mediaSrc(res.highlight?.cover_url || null) || undefined
      if (!highlightUrl && !coverUrl) {
        throw new Error('切片成功但没返回文件地址，请检查 ffmpeg / 存储')
      }
      const pin = { highlight: highlightUrl, cover: coverUrl }
      const patch: Partial<StudioExerciseDraft> = {
        ...(exerciseId ? { exercise_id: exerciseId } : {}),
        attach_highlight: true,
        write_highlight_library: writeToLibrary,
        highlight_url: res.highlight?.highlight_url || null,
        highlight_cover_url: res.highlight?.cover_url || null,
        highlight_snippet: { start: range.start, end: range.end },
      }
      const patched = mapRows(draftRef.current, ex.id, patch)
      setDraft(patched)
      highlightPinsRef.current = { ...highlightPinsRef.current, [ex.id]: pin }
      setHighlightPins((p) => ({ ...p, [ex.id]: pin }))
      if (highlightUrl) setPreviewUrl(`${highlightUrl}${highlightUrl.includes('?') ? '&' : '?'}v=${Date.now()}`)
      await onSaveDraft(patched, true)
      toast.ok(
        writeToLibrary
          ? `「${ex.spoken_name || ex.exercise_name || '该动作'}」教学视频已写入动作库`
          : `「${ex.spoken_name || ex.exercise_name || '该动作'}」教学视频已挂到本计划`,
      )
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '写入教学视频失败')
    } finally {
      setClippingRows((prev) => {
        if (!(ex.id in prev)) return prev
        const next = { ...prev }
        delete next[ex.id]
        return next
      })
      setBusy(false)
    }
  }

  async function onClipHighlightActiveRow() {
    if (!sel) {
      toast.err('先在波形上拖一段选区')
      return
    }
    if (!assertHighlightDuration(sel)) return
    const target = rows.find((r) => r.ex.id === activeRowId)
    if (!target) {
      toast.err('请先在右侧点选一行动作')
      return
    }
    const lib = highlightRowLibState(target.ex)
    const writeToLibrary = Boolean(isExerciseOnly || (lib.kind === 'bound' && target.ex.exercise_id && !target.ex.sku_missing))
    await onAttachHighlightNow(
      {
        ...target.ex,
        highlight_snippet: { start: sel.start, end: sel.end },
        attach_highlight: true,
      },
      { writeToLibrary, skuHasHighlight: lib.kind === 'bound' ? lib.hasHighlight : undefined },
    )
  }

  function adoptCandidate(ex: StudioExerciseDraft, hit: StudioMatchCandidate | ExerciseListItem) {
    const score = 'score' in hit && hit.score != null ? Number(hit.score) : 100
    const hitId = String(hit.id)
    const status = mediaStatusAfterBind(ex, skuHasDemo(hit))
    const next: StudioExerciseDraft = {
      ...ex,
      exercise_id: hitId,
      exercise_name: hit.name_zh,
      gear: hit.gear || ex.gear,
      target_muscle: hit.muscle || ex.target_muscle,
      match_score: score,
      match_confidence: score / 100,
      traffic: 'green',
      media_status: status,
      sku_missing: false,
    }
    const nextDraft = mapRows(draft, ex.id, {
      exercise_id: next.exercise_id,
      exercise_name: next.exercise_name,
      gear: next.gear,
      target_muscle: next.target_muscle,
      match_score: next.match_score,
      match_confidence: next.match_confidence,
      traffic: 'green',
      media_status: next.media_status,
      sku_missing: false,
    })
    setDraft(nextDraft)
    setBindPickerOpen(false)
    toast.ok(`已对应：${hit.name_zh}`)
    // 立刻落盘，避免写要领时服务端仍显示未绑定
    if (activeId != null) {
      void saveStudioDraft(activeId, nextDraft)
        .then((saved) => setTask(saved))
        .catch((err: unknown) => {
          toast.err(err instanceof Error ? err.message : '绑定未保存到服务器')
        })
    }
    // 口播词与库名不一致时，可选沉淀为别名并热重载
    const spoken = (ex.spoken_name || '').trim()
    const official = (hit.name_zh || '').trim()
    const spokenKey = spoken.replace(/\s+/g, '').toLowerCase()
    const officialKey = official.replace(/\s+/g, '').toLowerCase()
    if (addSpokenAsAlias && spoken && spokenKey !== officialKey) {
      void addExerciseAlias(hitId, spoken)
        .then((res) => {
          if (!res.skipped) toast.ok(`已加别名「${spoken}」`)
        })
        .catch((err: unknown) => {
          toast.err(err instanceof Error ? err.message : '别名未写入')
        })
    }
    if (cueDrawerRowId === ex.id) setBindPickerOpen(false)
  }

  function unbindExercise(ex: StudioExerciseDraft) {
    if (!ex.exercise_id) return
    if (!window.confirm(`解除「${ex.exercise_name || ex.spoken_name || '该动作'}」与动作库的关联？`)) return
    patchExercise(ex.id, {
      exercise_id: null,
      exercise_name: null,
      traffic: 'red',
      match_score: undefined,
      match_confidence: undefined,
      sku_missing: false,
      media_status: ex.media_status === 'clipped' || ex.demo_url ? 'clipped' : 'pending_sku',
    })
    setBindPickerOpen(false)
    toast.ok('已解除关联')
  }

  function draftCuePreviewPairs(ex: StudioExerciseDraft): StudioCuePair[] {
    const out: StudioCuePair[] = []
    for (const item of ex.cues || []) {
      const text = (typeof item === 'string' ? item : item?.text || '').trim()
      if (!text) continue
      out.push({
        library_cue: null,
        draft_cue: text,
        relation: 'add',
        reason: '视频抽出（未绑库）',
        kind: 'cue',
      })
    }
    for (const item of ex.mistakes || []) {
      const text = (typeof item === 'string' ? item : item?.text || '').trim()
      if (!text) continue
      out.push({
        library_cue: null,
        draft_cue: text,
        relation: 'add',
        reason: '视频抽出（未绑库）',
        kind: 'mistake',
      })
    }
    return out
  }

  function cueTextsFromPairs(kind: 'cue' | 'mistake'): StudioEvidenceLine[] {
    const out: StudioEvidenceLine[] = []
    for (const p of cuePairs) {
      const k = String(p.kind || 'cue') === 'mistake' ? 'mistake' : 'cue'
      if (k !== kind) continue
      const text = String(p.draft_cue || '').trim()
      if (!text) continue
      out.push({ text: text.slice(0, 120) })
    }
    return out
  }

  async function saveCues(ex: StudioExerciseDraft) {
    if (activeId == null) return
    const nextCues = cueTextsFromPairs('cue')
    const nextMistakes = cueTextsFromPairs('mistake')
    setBusy(true)
    try {
      const nextDraft = mapRows(draft, ex.id, {
        cues: nextCues,
        mistakes: nextMistakes,
        cue_mode: 'plan',
      })
      setDraft(nextDraft)
      const saved = await saveStudioDraft(activeId, nextDraft)
      setTask(saved)
      toast.ok('已保存到本计划')
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function openCueDrawer(ex: StudioExerciseDraft) {
    setCueDrawerRowId(ex.id)
    setActiveRowId(ex.id)
    setBindFilter(ex.spoken_name || ex.exercise_name || '')
    setBindPickerOpen(!ex.exercise_id)
    setCuePairs(draftCuePreviewPairs(ex))
  }

  function closeCueDrawer() {
    setCueDrawerRowId(null)
    setCuePairs([])
    setBindPickerOpen(false)
  }

  async function onConfirm(publish: boolean) {
    if (activeId == null) return
    if (!isExerciseOnly && !draft.cover_url?.trim()) {
      setPlanInfoOpen(true)
      if (
        !window.confirm(
          '还没设计划封面。可在选区点「设为计划封面」，或在计划信息里上传。仍要继续吗？',
        )
      ) {
        return
      }
    }
    const allEx = rows.map((r) => r.ex)
    const demoN = allEx.filter(
      (e) => e.media_status === 'clipped' || e.attach_demo || e.replace_demo || e.demo_url,
    ).length
    const cueRows = allEx.filter(
      (e) => (e.cues && e.cues.length > 0) || (e.mistakes && e.mistakes.length > 0),
    ).length
    const unbound = allEx.filter((e) => !e.exercise_id).length
    const nameless = allEx.filter(
      (e) => !e.exercise_id && !(e.exercise_name || e.spoken_name || '').trim(),
    ).length
    const lines = [
      isExerciseOnly
        ? `将写入动作库：示范约 ${demoN} 条（不建计划）。要领仍须在抽屉里单独写进库。`
        : publish
          ? [
              '将发布计划上线。',
              cueRows
                ? `口播要点约 ${cueRows} 个动作 → 只写入本计划（不用逐个开抽屉）。`
                : '草稿里暂无口播要点（拆课时视频没抽出）。',
              `示范已切 ${demoN} 个。`,
              '不会自动改动作库要领；要盖 SKU 须在抽屉里显式选「写入」。',
            ].join('')
          : '将存为草稿计划。',
      isExerciseOnly
        ? unbound
          ? `仍有 ${unbound} 个未绑定，素材模式不能发布。`
          : '动作均已绑定。'
        : unbound
          ? `有 ${unbound} 个未绑库（热身/一次性可跟计划走）。`
          : '动作均已绑定。',
    ]
    if (isExerciseOnly && unbound) {
      toast.err(`还有 ${unbound} 个未绑定`)
      return
    }
    if (!isExerciseOnly && nameless) {
      toast.err(`还有 ${nameless} 个既没名称也没绑库`)
      return
    }
    const appendId =
      !isExerciseOnly && appendMode === 'append' ? appendPlanId.trim() || null : null
    const mergeIds =
      !isExerciseOnly && appendMode === 'compose'
        ? composeTaskIds.filter((id) => id !== activeId)
        : []
    if (!isExerciseOnly && appendMode === 'append' && !appendId) {
      toast.err('请先选择要并入的计划')
      return
    }
    if (!isExerciseOnly && appendMode === 'compose') {
      if (!mergeIds.length) {
        toast.err('请至少勾选一条其它任务')
        return
      }
      if (!draft.plan_title?.trim()) {
        toast.err('请填写合成后的计划名')
        setPlanInfoOpen(true)
        return
      }
    }
    if (appendMode === 'compose' && publish) {
      lines.push(`将与另外 ${mergeIds.length} 条一起定稿，合成一套《${(draft.plan_title || '').trim()}》。`)
      const uncutBits: string[] = []
      const selfUncut = rows.filter((r) => !exerciseHasPlanDemo(r.ex)).length
      if (selfUncut) uncutBits.push(`当前 ${selfUncut} 个未切`)
      for (const id of mergeIds) {
        const t = tasks.find((x) => x.id === id)
        if (!t) continue
        const n = taskUncutDemoCount(t)
        if (n) uncutBits.push(`${taskComposeLabel(t)} ${n} 个未切`)
      }
      if (uncutBits.length) {
        lines.push(`提示：${uncutBits.join('；')}——仍可发布，只是 H5 可能没示范图。`)
      }
    }
    if (
      !isExerciseOnly &&
      (appendMode === 'append' || appendMode === 'compose') &&
      draft.blocks.length > 1
    ) {
      const names = draft.blocks
        .map((b, i) => (b.title || '').trim() || `板块${i + 1}`)
        .join('、')
      const n = draft.blocks.length
      lines.push(
        `当前草稿含 ${n} 个板块（${names}），将新增 ${n} 个训练日。如属同一场训练，请先「合并为单板块」。`,
      )
    }
    if (!window.confirm(lines.join('\n'))) return
    setBusy(true)
    try {
      const appendTitle =
        appendId != null
          ? planPickItems.find((p) => p.id === appendId)?.title || appendId
          : draft.plan_title || '未命名计划'
      const res = await confirmStudioPlan({
        task_id: activeId,
        draft: { ...draft, mode: isExerciseOnly ? 'exercise_only' : draft.mode },
        append_to_plan_id: appendId,
        merge_task_ids: mergeIds.length ? mergeIds : null,
        publish: isExerciseOnly ? false : publish,
        ...(publish && !isExerciseOnly ? { purge_source: purgeSourceOnPublish } : {}),
      })
      const freedMb = Number(res.purged_source_mb || 0)
      const freedTip = freedMb > 0 ? `，已释放 ${freedMb} MB 源视频空间` : ''
      if (isExerciseOnly) {
        toast.ok(`已写入示范 ${res.attached ?? 0} 条`)
      } else if (res.plan_id) {
        const blockN = res.block_ids?.length ?? 0
        toast.ok(
          (appendId
            ? `已作为新板块并入《${appendTitle}》`
            : mergeIds.length
              ? `已合成《${appendTitle}》· ${blockN || mergeIds.length + 1} 个板块`
              : `已创建《${appendTitle}》${blockN ? ` · ${blockN} 个板块` : ''}`) + freedTip,
        )
        setComposeTaskIds([])
        await reloadList().catch(() => undefined)
        if (activeId != null) await selectTask(activeId).catch(() => undefined)
        navigate(`/plans/${encodeURIComponent(res.plan_id)}`)
      }
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '发布失败')
    } finally {
      setBusy(false)
    }
  }

  /* ───────────── 渲染片段 ───────────── */

  function renderStepper() {
    let cur = -1
    let kind: 'ok' | 'warn' | 'err' = 'ok'
    let suffix = ''
    if (task) {
      if (failedState) {
        cur = 1
        kind = 'err'
      } else if (status === 'queued' || status === 'downloading') cur = 1
      else if (status === 'awaiting_confirm') {
        cur = 2
        suffix = '待确认'
      } else if (status === 'transcribing') cur = 2
      else if (status === 'parsing') cur = 3
      else if (status === 'done') {
        if (taskPublished(task)) {
          // 全部打勾：当前步停在「发布」且标完成态
          cur = 4
          suffix = '已发布'
        } else if (missingSub) {
          cur = 2
          kind = 'warn'
        } else if (rows.length > 0 && pendingAll === 0) cur = 4
        else {
          cur = 3
          suffix = `${rows.length} 个动作`
        }
      } else cur = 1
    }
    const publishedDone = Boolean(task && status === 'done' && taskPublished(task))
    return (
      <ol className="stepper" aria-label="流水线进度">
        {STEP_LABELS.map((label, i) => {
          const state =
            cur < 0
              ? 'todo'
              : i < cur
                ? 'done'
                : i === cur
                  ? publishedDone
                    ? 'done'
                    : kind
                  : 'todo'
          const cls = i === cur && state === 'ok' ? 'cur' : state
          return (
            <li key={label} className={`step ${cls}`}>
              <span className="step-dot">
                {state === 'done' ? '✓' : state === 'warn' || state === 'err' ? '!' : i + 1}
              </span>
              <span className="step-label">
                {label}
                {i === cur && suffix ? ` · ${suffix}` : ''}
              </span>
              {i < STEP_LABELS.length - 1 ? <i className="step-line" /> : null}
            </li>
          )
        })}
      </ol>
    )
  }

  function renderRoleTag(kind: 'readonly' | 'ops') {
    return (
      <span className={`role-tag ${kind === 'readonly' ? 'readonly' : 'ops'}`}>
        {kind === 'readonly' ? '只读' : '操作区'}
      </span>
    )
  }

  function renderQueue() {
    return (
      <aside className="col queue">
        <div className="col-head">
          <span className="col-head-title">
            任务队列
            {renderRoleTag('readonly')}
          </span>
          <span className="num">{tasks.length}</span>
        </div>
        <ul className="queue-list">
          {tasks.map((t) => {
            const running = (IN_PROGRESS as readonly string[]).includes(t.status)
            const bad = t.status === 'failed' || t.status === 'needs_manual_upload'
            const live = liveOf(t)
            const q = taskQueueLabel(t)
            const title = taskTitle(t)
            return (
              <li key={t.id}>
                <button
                  type="button"
                  className={`qcard${t.id === activeId ? ' on' : ''}${bad ? ' bad' : ''}`}
                  onClick={() => void selectTask(t.id)}
                >
                  <span className="qcard-title">
                    <strong>{title}</strong>
                    <em className="num">#{t.id}</em>
                  </span>
                    <span className="qcard-meta">
                      <span className={`tag ${q.tone}`}>{q.label}</span>
                      <span className="qcard-sub num">
                        {bad
                          ? t.status === 'failed'
                            ? '抓取失败'
                            : '等你补传'
                          : running
                            ? `${percentOf(t)}%${live.speed ? ` · ${live.speed}` : ''}`
                            : taskPublished(t)
                              ? typeof t.result_ref?.plan_id === 'string'
                                ? `计划 ${t.result_ref.plan_id}`
                                : '示范已写入库'
                              : t.status === 'done' && (t.transcript_json?.segments || []).length
                                ? `${t.exercise_count ?? t.score?.total ?? 0} 个动作`
                                : t.status === 'done'
                                  ? '装 whisper 后重跑'
                                  : ''}
                        {!running && !bad && taskSourceLabel(t)
                          ? ` · ${taskSourceLabel(t)}`
                          : ''}
                      </span>
                    </span>
                  {running ? (
                    <span className="mini-bar">
                      <i style={{ transform: `scaleX(${percentOf(t) / 100})` }} />
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
          {!tasks.length ? <li className="empty-note">暂无任务，点下方「＋ 新建任务」</li> : null}
        </ul>
        <div className="queue-foot">
          <button type="button" className="btn sm queue-new" onClick={() => void openIngest()}>
            ＋ 新建任务
          </button>
        </div>
      </aside>
    )
  }

  function renderProgressCard(t: StudioTask) {
    const live = liveOf(t)
    const pct = percentOf(t)
    const stage = stageLabel(live.stage) || statusLabel(t.status)
    const meta = [
      live.detail,
      live.size && !live.detail?.includes('句') ? `约 ${live.size}` : '',
      live.speed,
      live.eta && `剩余约 ${live.eta}`,
      !live.detail ? stage : '',
    ].filter(Boolean)
    const hint =
      t.status === 'transcribing'
        ? '正在转字幕…'
        : t.status === 'parsing'
          ? '正在拆动作…'
          : t.status === 'queued'
            ? '排队中…'
            : t.status === 'downloading'
              ? '正在下载视频…'
              : ''
    const canRetrySub =
      (t.status === 'transcribing' || t.status === 'parsing' || t.status === 'queued') && taskHasLocalVideo(t)
    return (
      <div className="card prog" aria-live="polite">
        <div className="card-title">
          <span className="icon-sq accent">↓</span>
          <strong>
            <span className="num">#{t.id}</span> {t.status === 'downloading' ? '正在下载' : statusLabel(t.status)}
            {stage ? ` · ${stage}` : ''}
          </strong>
        </div>
        {hint ? <p className="muted">{hint}</p> : null}
        <div className="prog-row">
          <div className="bar">
            <i style={{ transform: `scaleX(${Math.max(0.02, pct / 100)})` }} />
          </div>
          <span className="num prog-pct">{pct}%</span>
        </div>
        <p className="prog-meta num">{meta.length ? meta.join(' · ') : '正在连接并拉取视频…'}</p>
        {canRetrySub ? (
          <div className="btn-row" style={{ marginTop: 12 }}>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void onRetranscribe()}>
              重新转字幕
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void onSkipTranscribe()}>
              跳过，手填动作
            </button>
          </div>
        ) : null}
      </div>
    )
  }

  function renderFailedCard(t: StudioTask) {
    const hasVideo = taskHasLocalVideo(t)
    const subtitleFail = hasVideo && t.status === 'failed'
    return (
      <div className="card fail">
        <div className="card-title">
          <span className="icon-sq red">!</span>
          <strong>
            <span className="num">#{t.id}</span>{' '}
            {t.status === 'needs_manual_upload'
              ? '需要补传素材'
              : subtitleFail
                ? '转字幕失败（视频还在）'
                : '抓不到素材'}
          </strong>
        </div>
        <p className="fail-text">{t.error || (subtitleFail ? '转字幕出错' : '下载失败，原因未知。')}</p>
        <p className="muted">
          {subtitleFail ? '视频还在，点「重跑字幕」再试。' : '换直链或上传本地文件后继续。'}
        </p>
        <div className="btn-row">
          {subtitleFail ? (
            <button type="button" className="btn primary" disabled={busy} onClick={() => void onRetranscribe()}>
              重跑字幕
            </button>
          ) : null}
          <button type="button" className="btn" disabled={busy || !t.source_url} onClick={() => void onRetryDownload()}>
            重试下载
          </button>
          <button type="button" className="btn" disabled={busy} onClick={openRelink}>
            贴直链
          </button>
          <button
            type="button"
            className={`btn${subtitleFail ? '' : ' primary'}`}
            disabled={busy}
            onClick={() => fallbackRef.current?.click()}
          >
            传文件 / 录屏
          </button>
        </div>
      </div>
    )
  }

  function renderWave() {
    const selLeft = sel && duration ? (sel.start / duration) * 100 : 0
    const selWidth = sel && duration ? ((sel.end - sel.start) / duration) * 100 : 0
    const headLeft = duration ? (curTime / duration) * 100 : 0
    const zv =
      sel && duration
        ? zoomView && zoomView.end > zoomView.start
          ? zoomView
          : computeZoomView(sel, duration)
        : null
    const zSpan = zv ? zv.end - zv.start : 0
    const zSelLeft = sel && zv && zSpan > 0 ? ((sel.start - zv.start) / zSpan) * 100 : 0
    const zSelWidth = sel && zv && zSpan > 0 ? ((sel.end - sel.start) / zSpan) * 100 : 0
    const zHeadLeft = zv && zSpan > 0 ? ((curTime - zv.start) / zSpan) * 100 : 0
    // 总览只有约 120 根柱，切 90s 只剩几根，拉满后像一整条绿块。微调单独画密一点。
    const zoomBars = zv
      ? fauxBars((task?.id || 1) + Math.round(zv.start), 96)
      : []
    return (
      <div className="wave-wrap" ref={waveWrapRef}>
        <div className="wave-head">
          <div className="clip-mode-switch" role="tablist" aria-label="切片模式">
            <button
              type="button"
              role="tab"
              aria-selected={clipMode === 'demo'}
              className={`clip-mode-btn${clipMode === 'demo' ? ' on' : ''}`}
              onClick={() => switchClipMode('demo')}
            >
              示范动图
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={clipMode === 'highlight'}
              className={`clip-mode-btn${clipMode === 'highlight' ? ' on' : ''}`}
              onClick={() => switchClipMode('highlight')}
            >
              完整讲解
            </button>
          </div>
          <span className="wave-head-actions">
            <button
              type="button"
              className="btn sm"
              disabled={!sel}
              onClick={resetSelection}
              title="清空选区，再在总览上拖一段新的"
            >
              重置选区
            </button>
            <span className="num">{duration ? `${fmtMmss(duration)} 总长` : '加载中…'}</span>
          </span>
        </div>
        <div
          ref={waveRef}
          className={`wave${duration ? '' : ' disabled'}`}
          onPointerDown={onWaveDown}
          onPointerMove={onWaveMove}
          onPointerUp={onWaveUp}
          onPointerCancel={onWaveUp}
        >
          <div className="bars" aria-hidden="true">
            {bars.map((h, i) => (
              <i key={i} style={{ transform: `scaleY(${h})` }} />
            ))}
          </div>
          {anchors.map(({ r, at }) =>
            duration ? (
              <i
                key={r.ex.id}
                className={`wave-anchor ${trafficOf(r.ex)}`}
                style={{ left: `${Math.min(100, (at / duration) * 100)}%` }}
              />
            ) : null,
          )}
          {sel && duration ? (
            <div className="sel" style={{ left: `${selLeft}%`, width: `${Math.max(selWidth, 0.35)}%` }}>
              <b className="handle l" />
              <b className="handle r" />
            </div>
          ) : null}
          {duration ? <i className="playhead" style={{ left: `${headLeft}%` }} /> : null}
          {missingSub ? <div className="wave-note">有波形但无字幕段</div> : null}
        </div>

        {sel && zv && duration ? (
          <div className="wave-zoom">
            <div className="wave-zoom-head">
              <span>
                微调 · 选区 {(sel.end - sel.start).toFixed(1)}s
                <em>
                  （窗口 {fmtPrecise(zv.start)}–{fmtPrecise(zv.end)} · 拖「起」改开头、「止」改结尾；整段挪位置用上面总览）
                </em>
              </span>
              <button type="button" className="link" onClick={() => lockZoomAround(sel)}>
                对齐选区
              </button>
            </div>
            <div
              ref={zoomWaveRef}
              className="wave zoom"
              onPointerDown={onZoomDown}
              onPointerMove={onZoomMove}
              onPointerUp={onZoomUp}
              onPointerCancel={onZoomUp}
            >
              <div className="bars" aria-hidden="true">
                {zoomBars.map((h, i) => (
                  <i key={i} style={{ transform: `scaleY(${h})` }} />
                ))}
              </div>
              {zSelLeft > 0.4 ? (
                <div className="zoom-shade" style={{ left: 0, width: `${zSelLeft}%` }} />
              ) : null}
              <div
                className="sel"
                style={{ left: `${zSelLeft}%`, width: `${Math.max(zSelWidth, 2)}%` }}
              >
                <b className="handle l">起</b>
                <b className="handle r">止</b>
              </div>
              {zSelLeft + Math.max(zSelWidth, 2) < 99.6 ? (
                <div
                  className="zoom-shade"
                  style={{ left: `${zSelLeft + Math.max(zSelWidth, 2)}%`, right: 0 }}
                />
              ) : null}
              {curTime >= zv.start && curTime <= zv.end ? (
                <i className="playhead" style={{ left: `${Math.max(0, Math.min(100, zHeadLeft))}%` }} />
              ) : null}
            </div>
            <div className="wave-nudge">
              <span className="muted">整段大跳</span>
              <button type="button" className="btn sm" onClick={() => nudgeSel('both', -5)}>
                ← 5s
              </button>
              <button type="button" className="btn sm accent-outline" onClick={() => nudgeSel('both', 5)}>
                5s →
              </button>
              <button type="button" className="btn sm" onClick={() => nudgeSel('both', -0.5)}>
                ← 0.5
              </button>
              <button type="button" className="btn sm" onClick={() => nudgeSel('both', 0.5)}>
                0.5 →
              </button>
              <span className="muted nudge-gap">起点</span>
              <button type="button" className="btn sm" onClick={() => nudgeSel('start', -0.5)}>
                −0.5
              </button>
              <button type="button" className="btn sm" onClick={() => nudgeSel('start', 0.5)}>
                +0.5
              </button>
              <span className="muted nudge-gap">终点</span>
              <button type="button" className="btn sm" onClick={() => nudgeSel('end', -0.5)}>
                −0.5
              </button>
              <button type="button" className="btn sm" onClick={() => nudgeSel('end', 0.5)}>
                +0.5
              </button>
            </div>
          </div>
        ) : null}

        {(() => {
          const activeEx = rows.find((r) => r.ex.id === activeRowId)?.ex
          const reasonBits = activeEx
            ? [(activeEx.vlm_reason || '').trim(), activeEx.suspect ? suspectReasonText(activeEx.suspect_reason) : '']
                .filter(Boolean)
            : []
          return reasonBits.length ? (
            <p className="sel-reason muted" title={reasonBits.join(' · ')}>
              {reasonBits.join(' · ')}
            </p>
          ) : null
        })()}

        <div className="selbar">
          <div className="selbar-info num">
            {sel ? (
              <>
                {clipMode === 'highlight' ? '讲解' : '示范'} {fmtPrecise(sel.start)} → {fmtPrecise(sel.end)}
                <span
                  className={`pill${
                    clipMode === 'highlight'
                      ? selDurationSec(sel) > HIGHLIGHT_MAX_SEC || selDurationSec(sel) < HIGHLIGHT_MIN_SEC
                        ? ' warn'
                        : selDurationSec(sel) > HIGHLIGHT_WARN_SEC
                          ? ' soft-warn'
                          : ''
                      : selDurationSec(sel) > DEMO_MAX_SEC || selDurationSec(sel) < DEMO_MIN_SEC
                        ? ' warn'
                        : ''
                  }`}
                  title={
                    clipMode === 'highlight' && selDurationSec(sel) > HIGHLIGHT_WARN_SEC && selDurationSec(sel) <= HIGHLIGHT_MAX_SEC
                      ? '超过 3 分钟偏长，可掐头去尾'
                      : undefined
                  }
                >
                  {(sel.end - sel.start).toFixed(1)}s
                  {clipMode === 'highlight' && selDurationSec(sel) > HIGHLIGHT_WARN_SEC && selDurationSec(sel) <= HIGHLIGHT_MAX_SEC
                    ? ' · 偏长'
                    : ''}
                </span>
              </>
            ) : (
              <span className="muted">在波形上拖一段</span>
            )}
          </div>
          <div className="selbar-actions">
            <button
              type="button"
              className="btn sm"
              disabled={!duration}
              onClick={() => markSelPoint('start')}
              title="把当前视频播放时刻设为起点"
            >
              设起点
            </button>
            <button
              type="button"
              className="btn sm"
              disabled={!duration}
              onClick={() => markSelPoint('end')}
              title="把当前视频播放时刻设为终点"
            >
              设终点
            </button>
            <button
              type="button"
              className="btn sm sel-secondary"
              disabled={!sel}
              onClick={() => {
                if (selLooping) {
                  stopSelLoop()
                  videoRef.current?.pause()
                } else {
                  playSelection(sel, { loop: true })
                }
              }}
              title={selLooping ? '暂停选区循环' : '循环试播当前选区'}
            >
              {selLooping ? '⏸ 暂停' : '▶ 试播'}
            </button>
            {(() => {
              const activeClip = activeRowId ? clippingRows[activeRowId] : undefined
              const elapsedSec = activeClip ? Math.max(0, Math.floor((Date.now() - activeClip.startedAt) / 1000)) : 0
              return (
                <button
                  type="button"
                  className="btn sm sel-primary"
                  disabled={!sel || Boolean(activeClip) || Boolean(batchClipProgress)}
                  onClick={() => void (clipMode === 'highlight' ? onClipHighlightActiveRow() : onClipActiveRow())}
                >
                  {activeClip ? `切片中 ${elapsedSec}s…` : clipMode === 'highlight' ? '切出讲解视频' : '切出示范'}
                </button>
              )
            })()}
            <div className="more-wrap">
              <button
                type="button"
                className="btn sm more-btn"
                aria-expanded={selMoreOpen}
                aria-haspopup="menu"
                onClick={() => setSelMoreOpen((v) => !v)}
              >
                ···
              </button>
              {selMoreOpen ? (
                <div className="more-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="more-item"
                    disabled={busy}
                    onClick={() => {
                      setSelMoreOpen(false)
                      openHighlightPick()
                    }}
                  >
                    做成教学视频
                  </button>
                  {!isExerciseOnly ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="more-item"
                      disabled={!sel || busy}
                      onClick={() => {
                        setSelMoreOpen(false)
                        void onSetPlanCover()
                      }}
                    >
                      设为计划封面
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
        {producedItems.length ? (
          <div className="produced-strip" aria-label="本次产出">
            <span className="produced-label">
              本次产出 · {producedItems.length} 条
              <span className="role-tag produce">产出</span>
            </span>
            <div className="produced-list">
              {producedItems.map((item) => (
                <div key={item.id} className={`produced-chip-wrap ${item.kind}`}>
                  <button
                    type="button"
                    className={`produced-chip ${item.kind}`}
                    onClick={() => {
                      if (item.start != null && item.end != null) {
                        focusWaveAt({ start: item.start, end: item.end })
                      }
                    }}
                    title={item.label}
                  >
                    {item.url ? (
                      <img src={item.url} alt="" />
                    ) : (
                      <span className="produced-ico">
                        {item.kind === 'cover' ? '封面' : item.kind === 'highlight' ? '教学' : '示范'}
                      </span>
                    )}
                    <em>
                      {item.kind === 'cover'
                        ? '计划封面'
                        : item.kind === 'highlight'
                          ? `${
                              item.fromSession
                                ? isExerciseOnly
                                  ? '本次教学 · '
                                  : '本计划教学 · '
                                : '库内教学 · '
                            }${item.label}${
                              item.start != null && item.end != null
                                ? ` · ${(item.end - item.start).toFixed(0)}s`
                                : ''
                            }`
                          : `${
                              item.fromSession
                                ? isExerciseOnly
                                  ? '本次 · '
                                  : '本计划 · '
                                : '库内 · '
                            }${item.label}${
                              item.start != null && item.end != null
                                ? ` · ${(item.end - item.start).toFixed(0)}s`
                                : ''
                            }`}
                    </em>
                  </button>
                  <button
                    type="button"
                    className="produced-chip-del"
                    title={
                      item.kind === 'cover'
                        ? '清除计划封面'
                        : item.kind === 'highlight'
                          ? '清除此教学视频'
                          : '清除此示范'
                    }
                    aria-label={
                      item.kind === 'cover'
                        ? '清除计划封面'
                        : item.kind === 'highlight'
                          ? `清除 ${item.label} 教学`
                          : `清除 ${item.label}`
                    }
                    onClick={(e) => {
                      e.stopPropagation()
                      clearProducedItem(item)
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {previewUrl ? (
          <video className="clip-preview" src={previewUrl} muted loop autoPlay playsInline />
        ) : null}
      </div>
    )
  }

  function renderTranscript() {
    return (
      <div className={`drawer${showTranscript ? ' open' : ''}`}>
        <button type="button" className="drawer-head transcript-toggle" onClick={() => setShowTranscript((v) => !v)}>
          <span className="transcript-title">
            字幕原文
            {segments.length ? <span className="num"> · {segments.length} 段</span> : null}
          </span>
          <span className="caret">{showTranscript ? '收起' : '展开'}</span>
        </button>
        {showTranscript ? (
          segments.length ? (
            <ul className="drawer-list">
              {segments.map((seg, i) => {
                const on = curTime >= seg.start && curTime < seg.end
                return (
                  <li key={`${seg.start}-${i}`}>
                    <button
                      type="button"
                      className={on ? 'on' : ''}
                      onClick={() => {
                        setSel({ start: seg.start, end: Math.max(seg.end, seg.start + 3) })
                        seekTo(seg.start)
                      }}
                    >
                      <span className="num">{fmtMmss(seg.start)}</span>
                      <span>{seg.text}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <div className="drawer-empty">
              <strong>还没有字幕</strong>
              <span>{task?.transcript_json?.warning || '装 faster-whisper 后点「重跑字幕」，或者在右栏直接手填动作。'}</span>
            </div>
          )
        ) : null}
      </div>
    )
  }

  function renderCenter() {
    if (!task) {
      return <div className="empty-block">从左侧选择任务，或点右上「＋ 新建任务」</div>
    }
    if (!workbench) {
      return (
        <>
          {failedState ? renderFailedCard(task) : renderProgressCard(task)}
          <div className="placeholder-block">
            <strong>{failedState ? '等补传的素材' : '下载完成前，这里空着'}</strong>
            <span>不用在这里点，等素材进来会自动出视频。</span>
          </div>
        </>
      )
    }
    return (
      <>
        {status === 'transcribing' || status === 'parsing' ? renderProgressCard(task) : null}
        {status === 'awaiting_confirm' ? (
          <div className="card hold">
            <div className="card-title">
              <span className="icon-sq amber">⏸</span>
              <strong>素材已就绪，先停在这</strong>
            </div>
            <p className="muted">你选了「先停住等我确认」。看一眼画面没问题，再继续转字幕 → 拆计划。</p>
            <div className="btn-row">
              <button type="button" className="btn" disabled={busy} onClick={openRelink}>
                换视频链接
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => fallbackRef.current?.click()}>
                换成本地视频
              </button>
              <button type="button" className="btn primary" disabled={busy} onClick={() => void onContinue()}>
                确认并继续
              </button>
            </div>
          </div>
        ) : null}
        <div className="video-card">
          <div className="panel-head">
            <span className="video-head-title">
              <span>视频预览</span>
              {(() => {
                const activeRow = rows.find((r) => r.ex.id === activeRowId)
                if (!activeRow) return null
                const activeName = (activeRow.ex.spoken_name || activeRow.ex.exercise_name || '未命名').trim()
                return (
                  <span className="active-row-pill" title={activeName}>
                    <em className="num">#{activeRow.n}</em> {activeName}
                  </span>
                )
              })()}
            </span>
            <span className="panel-head-actions">
              <span className="num">
                {duration ? `${fmtMmss(duration)} · ` : ''}
                {sourcePurged
                  ? '源视频已清理'
                  : task.source_type === 'upload' || !task.source_url
                    ? '本地视频'
                    : '已下载'}
              </span>
            </span>
          </div>
          <div className={`video-box${playSrc ? '' : ' purged'}`}>
            {playSrc ? (
            <video
              key={playSrc || 'none'}
              ref={videoRef}
              src={playSrc || undefined}
              controls
              muted
              playsInline
              onLoadedMetadata={(e) => {
                e.currentTarget.muted = true
                syncDurationFromVideo(e.currentTarget)
              }}
              onDurationChange={(e) => syncDurationFromVideo(e.currentTarget)}
              onPause={() => {
                if (ignorePauseRef.current) return
                // 用户点暂停 = 结束循环
                if (selLoopRef.current) stopSelLoop()
              }}
              onSeeking={(e) => {
                if (ignorePauseRef.current) return
                const t = e.currentTarget.currentTime
                setCurTime(t)
                const range = playRangeRef.current
                if (selLoopRef.current && (!range || t < range.start - 0.15 || t > range.end + 0.15)) {
                  stopSelLoop()
                }
              }}
              onTimeUpdate={(e) => {
                const el = e.currentTarget
                // 总长丢了时靠播放进度捞回，避免波形一直「加载中…」点不动
                if (!duration) syncDurationFromVideo(el)
                const t = el.currentTime
                setCurTime(t)
                const until = playUntilRef.current
                const range = playRangeRef.current
                if (until == null || t < until - 0.02) return
                if (selLoopRef.current && range) {
                  ignorePauseRef.current = true
                  el.currentTime = range.start
                  setCurTime(range.start)
                  window.setTimeout(() => {
                    ignorePauseRef.current = false
                  }, 80)
                  return
                }
                el.pause()
                stopSelLoop()
              }}
            />
            ) : (
              <div className="placeholder-block small source-purged">
                原始大视频已清理，已切出的示范片段与封面均已保留；如需重切可重新上传源视频。
              </div>
            )}
          </div>
        </div>
        {renderWave()}
        {renderTranscript()}
      </>
    )
  }

  function renderBindBlock(ex: StudioExerciseDraft, variant: 'card' | 'drawer' = 'card') {
    const cands = (ex.candidates || []).slice(0, 5)
    type BindOpt = {
      id: string
      name_zh: string
      muscle?: string | null
      gear?: string | null
      score?: number
      is_female_variant?: boolean
      has_female_variant?: boolean
      prefer_derive_female?: boolean
      reason?: string
    }
    const options: BindOpt[] = []
    const seen = new Set<string>()
    const pushOpt = (o: BindOpt & { id: string | number }) => {
      const id = String(o.id || '').trim()
      if (!id || seen.has(id)) return
      options.push({
        id,
        name_zh: o.name_zh,
        muscle: o.muscle,
        gear: o.gear,
        score: o.score,
        is_female_variant: o.is_female_variant,
        has_female_variant: o.has_female_variant,
        prefer_derive_female: o.prefer_derive_female,
        reason: o.reason,
      })
      seen.add(id)
    }
    // 搜库结果 + 自动候选 + 当前绑定；同 id 只留一条。同名不同 id 并列，靠部位/器械/编号区分
    for (const h of bindHits)
      pushOpt({
        id: h.id,
        name_zh: h.name_zh,
        muscle: h.muscle,
        gear: h.gear,
        is_female_variant: h.is_female_variant,
        has_female_variant: h.has_female_variant,
        prefer_derive_female: isFemalePlan && !h.is_female_variant && !h.has_female_variant,
      })
    for (const c of cands) pushOpt(c)
    if (ex.exercise_id) {
      pushOpt({
        id: ex.exercise_id,
        name_zh: ex.exercise_name || String(ex.exercise_id),
        muscle: ex.target_muscle,
        gear: ex.gear,
      })
    }
    if (isFemalePlan) {
      options.sort((a, b) => Number(Boolean(b.is_female_variant)) - Number(Boolean(a.is_female_variant)))
    }
    const boundId = ex.exercise_id ? String(ex.exercise_id) : ''
    const bound = Boolean(boundId)
    // 抽屉未绑时始终展开列表；卡片 / 已绑收起后点重选再展开
    const showPicker = variant === 'drawer' ? !bound || bindPickerOpen : !bound || bindPickerOpen

    if (!showPicker) {
      return (
        <div className="action-card-block bind-sku">
          <div className="bind-sku-current">
            <div className="bind-sku-current-text">
              <strong>已关联：{ex.exercise_name || boundId}</strong>
              <span className="muted num">#{boundId}</span>
            </div>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setBindFilter(ex.spoken_name || ex.exercise_name || '')
                setBindPickerOpen(true)
              }}
            >
              换绑
            </button>
          </div>
        </div>
      )
    }

    return (
      <div className="action-card-block bind-sku">
        <div className="action-card-k">
          {variant === 'drawer' ? '关联库动作 / 新建入库' : '库动作'}
          {bound ? (
            <button type="button" className="link bind-sku-cancel" onClick={() => setBindPickerOpen(false)}>
              收起
            </button>
          ) : null}
        </div>
        {variant === 'card' || variant === 'drawer' ? (
          <input
            className="bind-sku-filter"
            value={bindFilter}
            onChange={(e) => setBindFilter(e.target.value)}
            placeholder="搜库动作"
            autoFocus={bound || variant === 'drawer'}
          />
        ) : null}
        {(ex.spoken_name || '').trim() ? (
          <label className="bind-alias-check">
            <input
              type="checkbox"
              checked={addSpokenAsAlias}
              onChange={(e) => setAddSpokenAsAlias(e.target.checked)}
            />
            <span>同时把口播「{(ex.spoken_name || '').trim()}」加为别名</span>
          </label>
        ) : null}
        <ul className="bind-sku-list">
          {!options.length ? <li className="muted pad">无匹配</li> : null}
          {options.map((c) => {
            const on = c.id === boundId
            const meta = [c.muscle, c.gear].filter(Boolean).join(' · ')
            return (
              <li key={c.id} className="bind-sku-row">
                <button
                  type="button"
                  className={`bind-sku-item${on ? ' on' : ''}`}
                  onClick={() => {
                    if (on) {
                      setBindPickerOpen(false)
                      return
                    }
                    const hit =
                      bindHits.find((h) => String(h.id) === c.id) ||
                      cands.find((h) => String(h.id) === c.id) ||
                      c
                    adoptCandidate(ex, hit as StudioMatchCandidate | ExerciseListItem)
                  }}
                >
                  <span className="bind-sku-name">
                    {c.name_zh}
                    {on ? <em> · 当前</em> : null}
                  </span>
                  <span className="bind-sku-meta muted">
                    {meta || '—'}
                    <span className="num"> · {c.id}</span>
                  </span>
                </button>
              </li>
            )
          })}
          <li>
            <button
              type="button"
              className="bind-sku-item create"
              disabled={busy}
              onClick={() => {
                const candidateName = bindFilter.trim() || undefined
                void onQuickCreate(ex, candidateName).then((patch) => {
                  if (patch) setBindPickerOpen(false)
                })
              }}
            >
              新建「{bindFilter.trim() || ex.spoken_name || ex.exercise_name || '新动作'}」
            </button>
          </li>
        </ul>
      </div>
    )
  }

  function renderListRow(r: Row) {
    const action = rowActionMeta(r.ex)
    const clipping = clippingRows[r.ex.id]
    const clipSec = clipping ? Math.max(0, Math.floor((Date.now() - clipping.startedAt) / 1000)) : 0
    const on = r.ex.id === activeRowId
    const chatty = isChattySuspect(r.ex)
    const name = (r.ex.spoken_name || r.ex.exercise_name || '').trim() || (chatty ? '未命名提及' : '未命名')
    return (
      <li key={r.ex.id} className={`arow${on ? ' on' : ''}${action.state === 'check' ? ' check' : ''}`}>
        <button type="button" className="arow-btn" onClick={() => focusRow(r.ex)} title="定位到视频与波形">
          <span className="arow-mainline">
            <span className="arow-n num">{r.n}</span>
            <span className="arow-name" title={name}>
              {name}
            </span>
            <span
              className={`arow-state ${clipping ? 'clipping' : action.cls}`}
              title={clipping ? `正在切出 ${fmtPrecise(clipping.start)}–${fmtPrecise(clipping.end)}` : action.title}
            >
              {clipping ? `⏳ 切片中 ${clipSec}s` : action.label}
            </span>
          </span>
          <span className="arow-subline">
            {setsText(r.ex)} · {r.ex.exercise_id ? '已关联库' : '仅本计划'}
          </span>
        </button>
        <button
          type="button"
          className="arow-open"
          title="动作详情"
          onClick={(e) => {
            e.stopPropagation()
            openRowDetail(r.ex)
          }}
        >
          详情
        </button>
        <button
          type="button"
          className="arow-del"
          title="从清单删除"
          aria-label={`删除 ${r.ex.spoken_name || r.ex.exercise_name || '本行'}`}
          onClick={(e) => {
            e.stopPropagation()
            removeExerciseRow(r.ex.id)
            if (cueDrawerRowId === r.ex.id) closeCueDrawer()
            if (activeRowId === r.ex.id) setActiveRowId(null)
          }}
        >
          ×
        </button>
      </li>
    )
  }

  function renderPlanInfo() {
    const coverSrc = mediaSrc(draft.cover_url)
    return (
      <div className={`plan-info${planInfoOpen ? ' open' : ''}${draft.cover_url ? ' has-cover' : ''}`}>
        <button type="button" className="plan-info-head" onClick={() => setPlanInfoOpen((v) => !v)}>
          {coverSrc ? <img className="plan-info-thumb" src={coverSrc} alt="" /> : <span className="plan-info-thumb empty">背景</span>}
          <span>计划信息</span>
          <span className="muted">
            {draft.plan_title || '未命名计划'} · {draft.scene_tag || '热门计划'}
            {draft.cover_url ? ' · 已设背景' : ' · 未设背景图'}
          </span>
          <span className="caret">{planInfoOpen ? '收起' : '展开'}</span>
        </button>
        {planInfoOpen ? (
          <div className="plan-info-body">
            <label className="field">
              计划名
              <input value={draft.plan_title || ''} onChange={(e) => setDraft({ ...draft, plan_title: e.target.value })} />
            </label>
            <label className="field">
              分类
              <select value={draft.scene_tag || ''} onChange={(e) => setDraft({ ...draft, scene_tag: e.target.value })}>
                <option value="热门计划">热门计划</option>
                <option value="女性专项">女性专项</option>
                <option value="新手入门">新手入门</option>
                <option value="进阶强化">进阶强化</option>
                <option value="居家训练">居家训练</option>
                <option value="增肌专项">增肌专项</option>
                <option value="减脂塑形">减脂塑形</option>
                <option value="博主同款">博主同款</option>
              </select>
            </label>
            <div className="field">
              计划背景图（H5 计划详情顶图）
              <p className="field-hint muted">选区点「设为计划封面」，或直接上传本地图。</p>
              <div className="cover-row">
                <input
                  value={draft.cover_url || ''}
                  onChange={(e) => setDraft({ ...draft, cover_url: e.target.value })}
                  placeholder="https://… 或上传 / 选区「设为计划封面」"
                />
                <button type="button" className="btn sm" disabled={busy} onClick={() => coverRef.current?.click()}>
                  上传
                </button>
                <input ref={coverRef} type="file" hidden accept="image/*" onChange={(e) => void onUploadCover(e.target.files?.[0] || null)} />
              </div>
              {coverSrc ? <img className="cover-preview" src={coverSrc} alt="" /> : null}
            </div>
            <div className="field">
              发布去向
              <div className="choice-grid" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className={`choice sm${appendMode === 'new' ? ' on' : ''}`}
                  onClick={() => {
                    setAppendMode('new')
                    setAppendPlanId('')
                    setComposeTaskIds([])
                  }}
                >
                  <strong>新建一套</strong>
                  <span>只发当前这条</span>
                </button>
                <button
                  type="button"
                  className={`choice sm${appendMode === 'append' ? ' on' : ''}`}
                  onClick={() => {
                    setAppendMode('append')
                    setComposeTaskIds([])
                  }}
                >
                  <strong>并入已有</strong>
                  <span>挂到已有计划下</span>
                </button>
                <button
                  type="button"
                  className={`choice sm${appendMode === 'compose' ? ' on' : ''}`}
                  onClick={() => {
                    setAppendMode('compose')
                    setAppendPlanId('')
                  }}
                >
                  <strong>多条合成</strong>
                  <span>勾选队列任务成一套</span>
                </button>
              </div>
            </div>
            {appendMode === 'append' ? (
              <div className="field">
                选择计划
                <input
                  value={planPickQ}
                  onChange={(e) => setPlanPickQ(e.target.value)}
                  placeholder="搜标题…"
                />
                <p className="field-hint muted">
                  {planPickBusy
                    ? '加载中…'
                    : appendPlanId
                      ? `已选：${planPickItems.find((p) => p.id === appendPlanId)?.title || appendPlanId}`
                      : '点下面一项并入'}
                </p>
                <ul className="plan-pick-list">
                  {planPickItems.length === 0 && !planPickBusy ? (
                    <li className="muted">没有匹配的计划</li>
                  ) : (
                    planPickItems.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          className={`plan-pick-item${appendPlanId === p.id ? ' on' : ''}`}
                          onClick={() => setAppendPlanId(p.id)}
                        >
                          <strong>{p.title}</strong>
                          <span className="muted">
                            {p.block_count} 板块
                            {p.scene_tag ? ` · ${p.scene_tag}` : ''}
                            {p.is_published ? '' : ' · 草稿'}
                          </span>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            ) : null}
            {appendMode === 'compose' ? (
              <div className="field">
                勾选要一起发布的任务
                <p className="field-hint muted">
                  勾上的会和当前这条一起定稿。示范可切可不切（不切只是可能没图）。
                  {composeTaskIds.length ? ` 已勾 ${composeTaskIds.length} 条` : ''}
                </p>
                <ul className="plan-pick-list compose-task-list">
                  {composeCandidates.length === 0 ? (
                    <li className="muted">队列里暂无其它可合成任务</li>
                  ) : (
                    composeCandidates.map((t) => {
                      const on = composeTaskIds.includes(t.id)
                      const n = Number(t.exercise_count || 0)
                      const uncut = taskUncutDemoCount(t)
                      return (
                        <li key={t.id}>
                          <label className={`plan-pick-item compose-task-item${on ? ' on' : ''}`}>
                            <input
                              type="checkbox"
                              checked={on}
                              onChange={() => {
                                setComposeTaskIds((prev) =>
                                  on ? prev.filter((id) => id !== t.id) : [...prev, t.id],
                                )
                              }}
                            />
                            <span className="compose-task-text">
                              <strong>{taskComposeLabel(t)}</strong>
                              <span className="muted">
                                #{t.id}
                                {n ? ` · ${n} 动作` : ''}
                                {uncut ? ` · ${uncut} 个未切（可发）` : ' · 示范齐全'}
                              </span>
                            </span>
                          </label>
                        </li>
                      )
                    })
                  )}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  function renderRightPlaceholder() {
    const others = tasks.filter((t) => t.id !== activeId)
    const running = others.filter((t) => (IN_PROGRESS as readonly string[]).includes(t.status)).length
    const bad = others.filter((t) => t.status === 'failed' || t.status === 'needs_manual_upload').length
    return (
      <div className="right-body">
        <div className="dashed-note">
          <strong>等待素材</strong>
          <span>还没解析，先等素材进来。</span>
        </div>
        {failedState ? (
          <div className="side-note">
            <h4>其他任务不受影响</h4>
            <p>
              一条失败不会把队列卡住，后面的任务照常跑；失败的这条挂着等补传。
              {others.length ? ` 当前其余 ${others.length} 条：${running} 条处理中${bad ? `、${bad} 条同样待补传` : ''}。` : ''}
            </p>
          </div>
        ) : null}
      </div>
    )
  }

  function renderFooter() {
    const empty = rows.length === 0
    const published = Boolean(task && taskPublished(task))
    const planId = typeof task?.result_ref?.plan_id === 'string' ? String(task.result_ref.plan_id) : ''
    const unsynced = Boolean(draft.unsynced_changes)
    const primaryLabel = published
      ? planId
        ? '同步更新到计划'
        : '已写入'
      : isExerciseOnly
        ? '写入动作库'
        : '发布'
    const statusText = published
      ? planId
        ? unsynced
          ? '⚠ 有未同步改动，点「同步更新到计划」生效'
          : '已发布并已同步到计划'
        : '示范已写入动作库'
      : empty
        ? '还没有动作'
        : pendingAll
          ? `${amberCount} 个待绑定 · ${redCount} 个库外 / 修完才能发布`
          : '都绑好了，可以发布'
    return (
      <div className="right-foot">
        <p className={`foot-status${published && unsynced ? ' warn' : ''}`}>{statusText}</p>
        {!isExerciseOnly && !published ? (
          <label className="purge-publish">
            <input
              type="checkbox"
              checked={purgeSourceOnPublish}
              onChange={(e) => setPurgeSourceOnPublish(e.target.checked)}
            />
            发布后自动清理原始大视频（保留已切小片段与封面）
          </label>
        ) : null}
        <div className="foot-actions">
          <button type="button" className="btn" disabled={busy || !task} onClick={() => void onSaveDraft()}>
            存草稿
          </button>
          {published && planId ? (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => navigate(`/plans/${encodeURIComponent(planId)}`)}
            >
              查看计划 ↗
            </button>
          ) : null}
          <button
            type="button"
            className="btn primary"
            disabled={busy || empty || (published && !planId)}
            onClick={() => {
              if (published && planId) {
                setSyncMode('media_only')
                setSyncModalOpen(true)
                return
              }
              void onConfirm(true)
            }}
          >
            {primaryLabel}
          </button>
        </div>
      </div>
    )
  }

  function renderRight() {
    if (!task) return <div className="right-body"><div className="dashed-note"><span>选择任务</span></div></div>
    if (!workbench || status === 'awaiting_confirm') {
      if (status !== 'awaiting_confirm') return renderRightPlaceholder()
      return (
        <div className="right-body">
          <div className="dashed-note">
            <strong>等你确认</strong>
            <span>点中栏「确认并继续」后才会转字幕、拆计划。</span>
          </div>
        </div>
      )
    }
    if (status !== 'done') {
      return (
        <div className="right-body">
          <div className="dashed-note">
            <strong>处理中</strong>
            <span>{statusLabel(status)}完成后，这里会出现动作清单。</span>
          </div>
        </div>
      )
    }

    const hasTranscript = segments.length > 0 || Boolean(task?.transcript_json?.text)
    const hasLocalVideo = taskHasLocalVideo(task)
    const vlmOn = Boolean(deps?.vlm)
    const toolMore = (
      <div className="more-wrap">
        <button
          type="button"
          className="btn sm more-btn"
          aria-expanded={rightMoreOpen}
          aria-haspopup="menu"
          title="维护工具"
          onClick={() => setRightMoreOpen((v) => !v)}
        >
          ···
        </button>
        {rightMoreOpen ? (
          <div className="more-menu right" role="menu">
            {hasLocalVideo ? (
              <button
                type="button"
                role="menuitem"
                className="more-item"
                disabled={busy}
                onClick={() => {
                  setRightMoreOpen(false)
                  void onRetranscribe()
                }}
              >
                重跑字幕
              </button>
            ) : null}
            {hasTranscript ? (
              <button
                type="button"
                role="menuitem"
                className="more-item"
                disabled={busy}
                onClick={() => {
                  setRightMoreOpen(false)
                  void onReparse()
                }}
              >
                重新拆动作
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              className="more-item"
              disabled={busy || !hasLocalVideo || !vlmOn}
              title={
                vlmOn
                  ? hasLocalVideo
                    ? '用抽帧拼图核对标准示范时段'
                    : '还没有本地源视频'
                  : '需在后端 .env 开启 VLM_ENABLED 并配置 VLM_API_KEY'
              }
              onClick={() => {
                setRightMoreOpen(false)
                void onVlmVerify()
              }}
            >
              {vlmBusy ? '校验中…' : 'VLM 校验'}
            </button>
            {canPurgeSource ? (
              <button
                type="button"
                role="menuitem"
                className="more-item"
                disabled={busy}
                onClick={() => {
                  setRightMoreOpen(false)
                  void onPurgeSource()
                }}
              >
                清理源视频
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    )
    const filterBar = (
      <div className="status-filters" role="tablist" aria-label="动作状态筛选">
        {(
          [
            { key: 'all' as const, label: `全部 (${statusCounts.all})` },
            { key: 'check' as const, label: `! 需确认 (${statusCounts.check})` },
            { key: 'ready' as const, label: `待切片 (${statusCounts.ready})` },
            { key: 'nodemo' as const, label: `无示范 (${statusCounts.nodemo})` },
            { key: 'clipped' as const, label: `✓ 已切片 (${statusCounts.clipped})` },
          ] as const
        ).map((p) => (
          <button
            key={p.key}
            type="button"
            role="tab"
            aria-selected={listFilter === p.key}
            className={`status-pill ${p.key}${listFilter === p.key ? ' on' : ''}`}
            onClick={() => setListFilter(p.key)}
          >
            {p.label}
          </button>
        ))}
      </div>
    )
    const batchBar = (
      <div className="batch-clip-bar">
        <button
          type="button"
          className="btn sm accent-fill batch-clip-btn"
          disabled={busy || !readyClipRows.length}
          onClick={() => void onBatchClipReady()}
        >
          {batchClipProgress
            ? `切片中 ${batchClipProgress.done}/${batchClipProgress.total}…`
            : `一键切待切片 (${readyClipRows.length})`}
        </button>
        <label className="batch-fill-check" title="挂本计划时，若库内尚无示范则顺手补一条（不盖已有）">
          <input
            type="checkbox"
            checked={autoFillLibrary}
            onChange={(e) => setAutoFillLibrary(e.target.checked)}
          />
          <span>缺示范顺手补库</span>
        </label>
        {toolMore}
      </div>
    )

    // 缺字幕 / 没解析出动作
    if (!rows.length) {
      return (
        <>
          <div className="right-body">
            <div className="dashed-note">
              <strong>{missingSub ? '等字幕出来才会有动作清单' : '没有解析出动作'}</strong>
              <span>{missingSub ? '现在在这里不用点。' : '可以手动加行，填动作名 + 组次。'}</span>
            </div>
            <div className="side-note">
              <h4>可以直接手填</h4>
              <p>
                不想装 whisper 也行：在右栏手动加一行，填动作名 + 组次，一样能发布计划；
                只是没有时间锚点，切素材要自己找位置。
              </p>
              <div className="btn-row">
                <button type="button" className="btn sm" onClick={addManualRow}>
                  ＋ 手动加一行
                </button>
                {toolMore}
              </div>
            </div>
          </div>
          {renderFooter()}
        </>
      )
    }

    if (isExerciseOnly) {
      return (
        <>
          <div className="right-body">
            <div className="section-title">
              <strong>动作清单</strong>
            </div>
            <p className="muted">仅存动作素材：绑 SKU → 切出示范 → 写入动作库（不建计划）</p>
            {filterBar}
            {batchBar}
            {chattySuspectCount ? (
              <div className="chatty-fold">
                <div className="chatty-fold-bar">
                  <span className="muted">
                    {showChattySuspects ? '闲聊提及' : '已折叠'}{' '}
                    <span className="num">{chattySuspectCount}</span> 条
                  </span>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => setShowChattySuspects((v) => !v)}
                  >
                    {showChattySuspects ? '收起' : '展开'}
                  </button>
                  <button type="button" className="btn sm" onClick={removeChattySuspectRows}>
                    一键移除
                  </button>
                </div>
                {showChattySuspects ? (
                  <ul className="alist chatty-alist">{chattyRows.map((r) => renderListRow(r))}</ul>
                ) : null}
              </div>
            ) : null}
            {(() => {
            const warmupRows = visibleRows.filter((r) => r.ex.role === 'warmup')
            const formalRows = visibleRows.filter((r) => r.ex.role !== 'warmup')
            if (warmupRows.length > 0 && formalRows.length > 0) {
              return (
                <>
                  <div className="phase-subhead">热身激活 · {warmupRows.length}</div>
                  <ul className="alist">{warmupRows.map((r) => renderListRow(r))}</ul>
                  <div className="phase-subhead">正式训练 · {formalRows.length}</div>
                  <ul className="alist">{formalRows.map((r) => renderListRow(r))}</ul>
                </>
              )
            }
            return <ul className="alist">{visibleRows.map((r) => renderListRow(r))}</ul>
          })()}
            <button type="button" className="btn sm" onClick={addManualRow}>
              ＋ 手动加一行
            </button>
          </div>
          {renderFooter()}
        </>
      )
    }

    return (
      <>
        <div className="right-body">
          {renderPlanInfo()}
          {draft.blocks.length > 1 ? (
            <div className="block-tabs">
              <button type="button" className={activeBlockIdx < 0 ? 'on' : ''} onClick={() => setActiveBlockIdx(-1)}>
                全部
              </button>
              {draft.blocks.map((b, i) => (
                <button key={i} type="button" className={i === activeBlockIdx ? 'on' : ''} onClick={() => setActiveBlockIdx(i)}>
                  {i + 1}.{b.title}
                </button>
              ))}
              <button
                type="button"
                className="btn sm"
                style={{ marginLeft: 'auto' }}
                title="把误拆的多板块合并回同一场训练，保留热身与正式动作"
                onClick={mergeBlocksToSingle}
              >
                合并为单板块
              </button>
            </div>
          ) : null}
          <div className="section-title">
            <strong>
              动作清单 · <span className="num">{statusCounts.all}</span>
            </strong>
          </div>
          {filterBar}
          {batchBar}
          {chattySuspectCount ? (
            <div className="chatty-fold">
              <div className="chatty-fold-bar">
                <span className="muted">
                  {showChattySuspects ? '闲聊提及' : '已折叠'}{' '}
                  <span className="num">{chattySuspectCount}</span> 条
                </span>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => setShowChattySuspects((v) => !v)}
                >
                  {showChattySuspects ? '收起' : '展开'}
                </button>
                <button type="button" className="btn sm" onClick={removeChattySuspectRows}>
                  一键移除
                </button>
              </div>
              {showChattySuspects ? (
                <ul className="alist chatty-alist">{chattyRows.map((r) => renderListRow(r))}</ul>
              ) : null}
            </div>
          ) : null}
          {(() => {
            const warmupRows = visibleRows.filter((r) => r.ex.role === 'warmup')
            const formalRows = visibleRows.filter((r) => r.ex.role !== 'warmup')
            if (warmupRows.length > 0 && formalRows.length > 0) {
              return (
                <>
                  <div className="phase-subhead">热身激活 · {warmupRows.length}</div>
                  <ul className="alist">{warmupRows.map((r) => renderListRow(r))}</ul>
                  <div className="phase-subhead">正式训练 · {formalRows.length}</div>
                  <ul className="alist">{formalRows.map((r) => renderListRow(r))}</ul>
                </>
              )
            }
            return <ul className="alist">{visibleRows.map((r) => renderListRow(r))}</ul>
          })()}
          <button type="button" className="btn sm" onClick={addManualRow}>
            ＋ 手动加一行
          </button>
        </div>
        {renderFooter()}
      </>
    )
  }

  function renderCueDrawer() {
    if (!cueDrawerRowId) return null
    const r = rows.find((x) => x.ex.id === cueDrawerRowId)
    if (!r) return null
    const ex = r.ex
    const bound = Boolean(ex.exercise_id)
    const clipped = ex.media_status === 'clipped' || Boolean(ex.demo_url)
    const reasonBits = [(ex.vlm_reason || '').trim(), ex.suspect ? suspectReasonText(ex.suspect_reason) : ''].filter(
      Boolean,
    )
    const cueRows = cuePairs
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => String(p.kind || 'cue') !== 'mistake')
    const mistakeRows = cuePairs
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => String(p.kind || 'cue') === 'mistake')

    return (
      <div className="cue-drawer-root" role="dialog" aria-label="动作详情">
        <button type="button" className="cue-drawer-mask" aria-label="关闭" onClick={closeCueDrawer} />
        <aside className="cue-drawer">
          <header className="cue-drawer-head">
            <div className="cue-drawer-titles">
              <strong>动作详情</strong>
            </div>
            <button type="button" className="link cue-drawer-x" onClick={closeCueDrawer} aria-label="关闭">
              ×
            </button>
          </header>

          <div className="cue-drawer-body">
            {reasonBits.length ? <p className="drawer-reason muted">{reasonBits.join(' · ')}</p> : null}

            <section className="drawer-section">
              <div className="action-card-k">动作基础信息</div>
              <label className="field">
                动作名
                <input
                  value={ex.spoken_name || ''}
                  onChange={(e) => {
                    const name = e.target.value
                    patchExercise(ex.id, { spoken_name: name })
                    setBindFilter(name)
                  }}
                />
              </label>
              <div className="drawer-inline-fields">
                <label className="field">
                  组数
                  <input
                    type="number"
                    min={1}
                    value={ex.target_sets ?? ''}
                    onChange={(e) => {
                      const v = e.target.value.trim()
                      patchExercise(ex.id, { target_sets: v ? Number(v) : null })
                    }}
                  />
                </label>
                <label className="field">
                  次数/秒数
                  <input
                    value={ex.target_reps || ''}
                    onChange={(e) => patchExercise(ex.id, { target_reps: e.target.value })}
                    placeholder="如 10 或 45秒"
                  />
                </label>
              </div>
              <div className="drawer-role-seg" role="group" aria-label="热身或正式">
                <button
                  type="button"
                  className={ex.role === 'warmup' ? 'on' : ''}
                  onClick={() => patchExercise(ex.id, { role: 'warmup' })}
                >
                  热身
                </button>
                <button
                  type="button"
                  className={ex.role !== 'warmup' ? 'on' : ''}
                  onClick={() => patchExercise(ex.id, { role: ex.role === 'warmup' ? 'main' : ex.role || 'main' })}
                >
                  正式
                </button>
              </div>
            </section>

            <section className="drawer-section">
              <div className="action-card-k">关联动作库</div>
              {bound && !bindPickerOpen ? (
                <div className="bind-sku-current">
                  <div className="bind-sku-current-text">
                    <strong>已关联：{ex.exercise_name || ex.exercise_id}</strong>
                    <span className="muted num">#{ex.exercise_id}</span>
                  </div>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => {
                      setBindFilter(ex.spoken_name || ex.exercise_name || '')
                      setBindPickerOpen(true)
                    }}
                  >
                    换绑
                  </button>
                  <button type="button" className="btn sm" onClick={() => unbindExercise(ex)}>
                    解除
                  </button>
                </div>
              ) : (
                <>
                  {!bound ? <p className="muted tight">仅本计划使用</p> : null}
                  {renderBindBlock(ex, 'drawer')}
                </>
              )}
              {bound && clipped ? (
                <button
                  type="button"
                  className="btn sm drawer-overwrite-demo"
                  disabled={busy}
                  title="用本行已切示范覆盖动作库（会盖 SKU）"
                  onClick={() => {
                    const lib = demoRowLibState(ex)
                    const start = Number(ex.snippet?.start)
                    const end = Number(ex.snippet?.end)
                    if (!(Number.isFinite(start) && Number.isFinite(end) && start < end)) {
                      toast.err('本行还没有有效示范选区')
                      return
                    }
                    void runAttachDemo(ex, { start, end }, {
                      writeToLibrary: true,
                      skuHasDemo: lib.kind === 'bound' ? lib.hasDemo : undefined,
                      confirmOverwrite: true,
                    })
                  }}
                >
                  用本段覆盖动作库示范
                </button>
              ) : null}
            </section>

            <section className="drawer-section">
              <div className="action-card-k">本场口播要点</div>
              {cueRows.length || mistakeRows.length ? (
                <>
                  {cueRows.length ? (
                    <div className="cue-pair-section">
                      <p className="cue-pair-section-title">要点</p>
                      {cueRows.map(({ p, i }) => (
                        <input
                          key={`cue-${i}`}
                          className="cue-pair-edit"
                          value={p.draft_cue || ''}
                          onChange={(e) => {
                            const v = e.target.value
                            setCuePairs((prev) =>
                              prev.map((row, idx) => (idx === i ? { ...row, draft_cue: v } : row)),
                            )
                          }}
                          placeholder="口播要点"
                        />
                      ))}
                    </div>
                  ) : null}
                  {mistakeRows.length ? (
                    <div className="cue-pair-section">
                      <p className="cue-pair-section-title">易错</p>
                      {mistakeRows.map(({ p, i }) => (
                        <input
                          key={`mistake-${i}`}
                          className="cue-pair-edit"
                          value={p.draft_cue || ''}
                          onChange={(e) => {
                            const v = e.target.value
                            setCuePairs((prev) =>
                              prev.map((row, idx) => (idx === i ? { ...row, draft_cue: v } : row)),
                            )
                          }}
                          placeholder="易错点"
                        />
                      ))}
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="muted tight">这段视频没抽出要点，可直接填写后保存。</p>
              )}
              <div className="btn-row" style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() =>
                    setCuePairs((prev) => [...prev, { library_cue: null, draft_cue: '', relation: 'add', kind: 'cue' }])
                  }
                >
                  ＋ 要点
                </button>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() =>
                    setCuePairs((prev) => [
                      ...prev,
                      { library_cue: null, draft_cue: '', relation: 'add', kind: 'mistake' },
                    ])
                  }
                >
                  ＋ 易错
                </button>
              </div>
              <button
                type="button"
                className="btn accent-fill cue-save-btn"
                disabled={busy}
                onClick={() => void saveCues(ex)}
              >
                保存
              </button>
            </section>

            <div className="cue-drawer-tools">
              <button
                type="button"
                className="btn sm danger"
                onClick={() => {
                  removeExerciseRow(ex.id)
                  closeCueDrawer()
                }}
              >
                移除
              </button>
            </div>
          </div>
        </aside>
      </div>
    )
  }

  /* ── 弹窗 ── */

  function renderHighlightPickModal() {
    if (!sel) return null
    const list = visibleRows.length ? visibleRows : rows
    if (!list.length) return null
    const targetRow = list.find((r) => r.ex.id === pickRowId) || list.find((r) => r.ex.id === activeRowId) || list[0]
    const name = targetRow.ex.spoken_name || targetRow.ex.exercise_name || `动作 ${targetRow.n}`
    const lib = highlightRowLibState(targetRow.ex)
    const isBound = lib.kind === 'bound'
    const topCandidates = (targetRow.ex.candidates || []).slice(0, 3)
    const durText = `${fmtPrecise(sel.start)} → ${fmtPrecise(sel.end)} · ${(sel.end - sel.start).toFixed(1)}s`
    const close = () => {
      setHighlightPickOpen(false)
      setPickSwapOpen(false)
    }

    return (
      <div className="modal-mask" role="dialog" aria-modal="true" aria-label="做成教学视频">
        <div className="modal pick-clip-modal">
          <div className="modal-head">
            <div>
              <h2>做成教学视频</h2>
              <p className="muted">
                {durText}
                {` · 限 ${HIGHLIGHT_MIN_SEC}～${HIGHLIGHT_MAX_SEC} 秒`}
              </p>
            </div>
            <button type="button" className="link" onClick={close} aria-label="关闭">
              ✕
            </button>
          </div>

          <div className="pick-focus-box">
            <div className="pick-focus-row">
              <div>
                <span className="muted" style={{ fontSize: 12 }}>当前动作行</span>
                <div style={{ fontWeight: 700, fontSize: 15, marginTop: 2 }}>
                  #{targetRow.n} {name}
                </div>
              </div>
              {list.length > 1 ? (
                <select
                  aria-label="切换动作行"
                  value={targetRow.ex.id}
                  onChange={(e) => {
                    const nextId = e.target.value
                    setPickRowId(nextId)
                    setPickSwapOpen(false)
                    const nextRow = list.find((r) => r.ex.id === nextId)
                    setPickSearchQ(nextRow?.ex.spoken_name || nextRow?.ex.exercise_name || '')
                  }}
                >
                  {list.map((r) => (
                    <option key={r.ex.id} value={r.ex.id}>
                      #{r.n} {r.ex.spoken_name || r.ex.exercise_name || `动作 ${r.n}`}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            <div className="pick-action-grid">
              {!isExerciseOnly ? (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void attachHighlightToRow(targetRow, false)}
                >
                  仅挂本计划
                  <span className="pick-btn-sub">不改动作库</span>
                </button>
              ) : null}

              <div className="pick-lib-card">
                <div className="pick-lib-head">
                  <div>
                    <strong>{isExerciseOnly ? '写入动作库' : '同时写入动作库'}</strong>
                    <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      {isBound
                        ? `将写入：${lib.skuName}${
                            lib.hasHighlight === true
                              ? '（已有教学，将替换）'
                              : lib.hasHighlight === false
                                ? '（尚无教学）'
                                : ''
                          }`
                        : lib.kind === 'stale'
                          ? '原绑定已失效，请先选动作'
                          : '尚未对应库动作'}
                    </div>
                  </div>
                  <div className="pick-lib-btns">
                    <button
                      type="button"
                      className="btn sm"
                      disabled={busy}
                      onClick={() => setPickSwapOpen((v) => !v)}
                    >
                      {pickSwapOpen ? '收起' : isBound ? '更换动作' : '选动作'}
                    </button>
                    {isBound ? (
                      <button
                        type="button"
                        className="btn sm accent-fill"
                        disabled={busy}
                        onClick={() => void attachHighlightToRow(targetRow, true)}
                      >
                        确认写入
                      </button>
                    ) : null}
                  </div>
                </div>

                {pickSwapOpen || !isBound ? (
                  <div className="pick-swap-panel">
                    {topCandidates.length ? (
                      <div className="pick-cand-list">
                        <span className="muted" style={{ fontSize: 11 }}>AI 推荐候选：</span>
                        {topCandidates.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            className="btn sm"
                            disabled={busy}
                            onClick={() => void bindAndAttachExercise(targetRow, c)}
                          >
                            {c.name_zh}
                            {c.score != null ? ` (${Math.round(c.score)}%)` : ''}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <div className="pick-search-row">
                      <input
                        value={pickSearchQ}
                        onChange={(e) => setPickSearchQ(e.target.value)}
                        placeholder="搜动作库中文名 / 英文 / 别名…"
                      />
                      <button
                        type="button"
                        className="btn sm"
                        disabled={busy}
                        onClick={() => void quickBindAndAttach(targetRow, 'create')}
                      >
                        ＋ 新建「{name}」并入库
                      </button>
                    </div>
                    {pickSearchHits.length ? (
                      <div className="pick-hits-list">
                        {pickSearchHits.map((hit) => (
                          <button
                            key={hit.id}
                            type="button"
                            className="pick-hit-item"
                            disabled={busy}
                            onClick={() => void bindAndAttachExercise(targetRow, hit)}
                          >
                            <span>{hit.name_zh}</span>
                            <em className="muted">
                              {[hit.muscle, hit.gear].filter(Boolean).join(' · ')}
                            </em>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  function renderSyncModal() {
    if (!syncModalOpen || !task) return null
    return (
      <div className="modal-mask" role="dialog" aria-modal="true" aria-label="同步更新到已发布计划">
        <div className="modal" style={{ maxWidth: 460 }}>
          <div className="modal-head">
            <div>
              <h2>同步更新到已发布计划</h2>
              <p className="muted">把工坊新切的示范、教学、要点或动作绑定同步到计划里</p>
            </div>
            <button type="button" className="link" onClick={() => setSyncModalOpen(false)} aria-label="关闭">
              ✕
            </button>
          </div>
          <div className="sync-mode-list">
            <label className={`sync-mode-item${syncMode === 'media_only' ? ' on' : ''}`}>
              <input
                type="radio"
                name="sync-mode"
                checked={syncMode === 'media_only'}
                onChange={() => setSyncMode('media_only')}
              />
              <div>
                <strong>仅同步素材与要点（推荐）</strong>
                <p className="muted">更新示范视频、教学视频、口播要点与动作绑定，保留你在「计划详情」里改过的组数/次数/排序。</p>
              </div>
            </label>
            <label className={`sync-mode-item${syncMode === 'overwrite' ? ' on' : ''}`}>
              <input
                type="radio"
                name="sync-mode"
                checked={syncMode === 'overwrite'}
                onChange={() => setSyncMode('overwrite')}
              />
              <div>
                <strong>用当前工坊草稿覆盖该板块</strong>
                <p className="muted">适合在工坊里增删了动作或重拆了清单，会按当前草稿重建对应板块动作行。</p>
              </div>
            </label>
          </div>
          <div className="modal-foot" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button type="button" className="btn" onClick={() => setSyncModalOpen(false)}>
              取消
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void onSyncPublishedPlan()}>
              确认同步
            </button>
          </div>
        </div>
      </div>
    )
  }

  function renderIngestModal() {
    const canStart =
      ingestKind === 'file' ? ingestFiles.length > 0 : ingestText.trim().length > 0
    const linkMode = ingestKind !== 'file'
    const hardBlock = linkMode && deps && !deps.yt_dlp
    const cookieHint = cookieOk
      ? 'Cookie 已配'
      : platformHit?.platform === 'bilibili' || !platformHit
        ? 'Cookie 未配 · 720P 可用'
        : 'Cookie 未配'
    return (
      <div className="modal-mask" role="dialog" aria-modal="true">
        <div className="modal wide ingest-modal">
          <div className="modal-head">
            <div>
              <h2>新建任务</h2>
              <p className="muted">进入口 → 选模式 → 开始</p>
            </div>
            <button type="button" className="link" onClick={() => setShowIngest(false)} aria-label="关闭">
              ✕
            </button>
          </div>

          <div className="sub-label">素材怎么来 · 三选一</div>
          <div className="choice-grid">
            {SOURCE_CARDS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`choice${ingestKind === c.id ? ' on' : ''}`}
                onClick={() => setIngestKind(c.id)}
              >
                <strong>{c.title}</strong>
                <span>{c.desc}</span>
              </button>
            ))}
          </div>

          {linkMode ? (
            <>
              <div className="link-input-wrap">
                <textarea
                  rows={3}
                  placeholder={
                    ingestKind === 'direct'
                      ? '粘贴 m3u8 / mp4 直链，一行一条'
                      : '粘贴链接或分享口令，一行一条：\n【某博主】练胸完整跟练 https://www.bilibili.com/video/BV1xx…'
                  }
                  value={ingestText}
                  onChange={(e) => setIngestText(e.target.value)}
                />
                {ingestText ? (
                  <button type="button" className="link clear-link" onClick={() => setIngestText('')}>
                    清空
                  </button>
                ) : null}
              </div>
              <div className="cookie-row">
                <span className={`plat-hit${platformHit ? ' ok' : ''}`}>
                  {platformHit ? (
                    <>
                      <i className="dot green" /> 已识别 {platformHit.label}
                    </>
                  ) : ingestText.trim() ? (
                    <>未识别平台 · 仍可尝试</>
                  ) : (
                    <>贴链接后自动识别平台</>
                  )}
                </span>
                <span className="cookie-status">
                  <span className={cookieOk ? 'tone-ok' : 'tone-warn'}>{cookieHint}</span>
                  <select
                    className="browser-select"
                    value={cookies.browser}
                    onChange={(e) => setCookies({ ...cookies, browser: e.target.value, source: 'browser' })}
                    aria-label="浏览器"
                  >
                    <option value="chrome">Chrome</option>
                    <option value="edge">Edge</option>
                    <option value="firefox">Firefox</option>
                    <option value="brave">Brave</option>
                    <option value="chromium">Chromium</option>
                  </select>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={cookieBusy}
                    onClick={() => void onReadCookiesFromBrowser()}
                  >
                    {cookieBusy ? '读取中…' : '从浏览器读取'}
                  </button>
                </span>
              </div>
            </>
          ) : (
            <label className="drop">
              <input
                ref={fileRef}
                type="file"
                accept="video/*"
                multiple
                onChange={(e) => setIngestFiles(e.target.files ? Array.from(e.target.files) : [])}
              />
              <strong>{ingestFiles.length ? `已选 ${ingestFiles.length} 个文件` : '选择本地 MP4 / 录屏'}</strong>
              <span>{ingestFiles.length ? ingestFiles.map((f) => f.name).join('、') : '可多选'}</span>
            </label>
          )}

          <div className="sub-label spread">
            <span>处理到什么程度 · 按这条视频</span>
            {processDegree !== 'assets' ? (
              <label className="check inline">
                <input type="checkbox" checked={mergePlans} onChange={(e) => setMergePlans(e.target.checked)} />
                合成一套分化
              </label>
            ) : null}
          </div>
          <div className="choice-grid">
            {DEGREE_CARDS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`choice sm${processDegree === c.id ? ' on' : ''}`}
                onClick={() => {
                  setProcessDegree(c.id)
                  if (c.id === 'assets') setMergePlans(false)
                }}
              >
                <strong>{c.title}</strong>
                <span>{c.desc}</span>
              </button>
            ))}
          </div>
          {mergePlans && processDegree !== 'assets' ? (
            <label className="field">
              计划名（合成时更清晰）
              <input value={planTitle} onChange={(e) => setPlanTitle(e.target.value)} />
            </label>
          ) : null}

          <div className={`deps-bar${deps && (!deps.ffmpeg || !deps.yt_dlp) ? ' alert' : ''}`}>
            <span className={deps?.yt_dlp ? 'dep ok' : 'dep bad'}>
              {deps?.yt_dlp ? '✓' : '⚠'} yt-dlp{deps && !deps.yt_dlp ? ' 未装' : ''}
            </span>
            <span className={deps?.faster_whisper ? 'dep ok' : 'dep warn'}>
              {deps?.faster_whisper
                ? `✓ whisper · ${deps.whisper_model || 'small'}`
                : '⚠ faster-whisper 未装'}
            </span>
            <span className={deps?.ffmpeg ? 'dep ok' : 'dep bad'}>
              {deps?.ffmpeg ? '✓ ffmpeg' : '⚠ ffmpeg 未装 · 音视频合并会失败'}
            </span>
            {deps?.llm ? (
              <span className="dep ok" title={deps.llm_model || ''}>
                ✓ LLM{deps.llm_model ? ` · ${deps.llm_model}` : ''}
              </span>
            ) : null}
            <button type="button" className="link deps-help-btn" onClick={() => setShowDepsHelp((v) => !v)}>
              看装法
            </button>
          </div>
          {showDepsHelp ? (
            <code className="deps-help">
              pip install yt-dlp faster-whisper zhconv
              {'\n'}
              ffmpeg 装好后加入 PATH，并重启 API（uvicorn）
              {'\n'}
              默认 whisper=small；连不上模型站时自动镜像并回退 base
              {'\n'}
              读 Cookie 前请完全退出所选浏览器，否则可能锁库读不到
            </code>
          ) : null}
          {hardBlock ? (
            <p className="muted tone-warn">未装 yt-dlp 时链接下载会失败；可改用「本地文件」，或先装好再开始。</p>
          ) : null}

          <div className="ingest-foot">
            <p className="muted">
              这条视频按「{DEGREE_LABEL[processDegree]}」
              {mergePlans && processDegree !== 'assets' ? ' · 合成分化' : ''}，下次记住
            </p>
            <div className="btn-row end">
              <button type="button" className="btn ghost" onClick={() => setShowIngest(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !canStart || Boolean(hardBlock)}
                onClick={() => void onIngest()}
              >
                开始处理
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  function renderRelinkModal() {
    return (
      <div className="modal-mask" role="dialog" aria-modal="true">
        <div className="modal">
          <h2>更换源链接 / 贴直链</h2>
          <p className="muted">
            可贴抖音分享口令、短链、m3u8 / mp4 直链，或网页地址栏（含 modal_id 的用户页弹窗链会自动转成 /video/ID）。
          </p>
          <textarea rows={5} placeholder="粘贴新链接或分享口令…" value={relinkText} onChange={(e) => setRelinkText(e.target.value)} />
          <div className="btn-row end">
            <button type="button" className="btn ghost" onClick={() => setShowRelink(false)}>
              取消
            </button>
            <button type="button" className="btn primary" disabled={busy || !relinkText.trim()} onClick={() => void onReplaceSource()}>
              确认更换并下载
            </button>
          </div>
        </div>
      </div>
    )
  }

  /* ───────────── 主渲染 ───────────── */

  let banner: ReactNode = null
  if (showSubBanner && task) {
    const noWhisper = deps ? !deps.faster_whisper : true
    const why = noWhisper
      ? '本机 API 没装 faster-whisper，自动字幕被跳过'
      : task.transcript_json?.warning || '没有识别出字幕段'
    banner = (
      <div className="warn-banner">
        <span className="icon-sq amber">!</span>
        <div className="warn-text">
          <strong>字幕没有生成：{why}</strong>
          <span>
            视频已经在本地。没装 whisper 时点「重跑」也不会出字幕——先按安装说明装好并重启 API，
            或者直接跳过、在右栏手填动作。
          </span>
          {showWhisperHelp ? (
            <code className="whisper-help">
              cd api && .\.venv\Scripts\python.exe -m pip install faster-whisper
              {'\n'}
              然后重启 uvicorn；首次转写会下载模型，要几分钟。
            </code>
          ) : null}
        </div>
        <div className="btn-row">
          <button type="button" className="btn sm" onClick={() => setShowWhisperHelp((v) => !v)}>
            {showWhisperHelp ? '收起说明' : '安装说明'}
          </button>
          <button type="button" className="btn sm" onClick={() => task && setSkipSubtitle((p) => ({ ...p, [task.id]: true }))}>
            跳过，手动填
          </button>
          <button
            type="button"
            className="btn primary sm"
            disabled={busy || noWhisper}
            title={noWhisper ? '请先安装 faster-whisper 再重跑' : undefined}
            onClick={() => void onRetranscribe()}
          >
            {noWhisper ? '先安装再重跑' : '重跑字幕'}
          </button>
        </div>
      </div>
    )
  }

  const titleZh = task ? `内容工坊 / ${taskTitle(task)}` : '内容工坊'

  function backToQueue() {
    setActiveId(null)
    setTask(null)
    setDraft({ plan_title: '', blocks: [] })
    setSel(null)
    setZoomView(null)
    setDuration(0)
    setCurTime(0)
    setActiveRowId(null)
    setPreviewUrl(null)
    clipPinsRef.current = {}
    setClipPins({})
    setClipMeta({})
    highlightPinsRef.current = {}
    setHighlightPins({})
    setBindFilter('')
    setBindHits([])
    setBindPickerOpen(false)
    setDrawerOpen(false)
  }

  return (
    <div className="studio">
      <header className="studio-top">
        <div className="top-title">
          <h1>
            <span className="eyebrow">CONTENT STUDIO</span>
            <span className="title-sep" aria-hidden="true">
              /
            </span>
            <span className="title-zh">{titleZh}</span>
          </h1>
        </div>
        <div className="top-actions">
          {task ? (
            <>
              <button type="button" className="btn ghost back-queue" onClick={backToQueue}>
                ← 回任务列表
              </button>
              <button
                type="button"
                className="btn sm danger"
                disabled={busy || (IN_PROGRESS as readonly string[]).includes(task.status)}
                title={
                  (IN_PROGRESS as readonly string[]).includes(task.status)
                    ? '处理中不能删除'
                    : '删除当前任务'
                }
                onClick={() => void onDeleteTask(task.id, taskTitle(task))}
              >
                删除任务
              </button>
            </>
          ) : null}
          <button type="button" className="btn sm" onClick={() => setMobileHintOpen((v) => !v)}>
            手机直传
          </button>
          <button type="button" className="btn new-task" onClick={() => void openIngest()}>
            ＋ 新建任务
          </button>
        </div>
      </header>
      {mobileHintOpen ? (
        <div className="mobile-hint" role="status">
          <span>手机连同一 Wi-Fi，把地址里的 localhost 换成电脑局域网 IP，即可打开</span>
          <code>/studio/mobile-upload</code>
          <button type="button" className="btn sm" onClick={() => void copyMobileUploadPath()}>
            复制路径
          </button>
        </div>
      ) : null}

      {task ? renderStepper() : null}
      {banner}

      <div className={`studio-grid${drawerOpen ? ' drawer-open' : ''}`}>
        {renderQueue()}
        <section className="col mid">
          <div className="col-head">
            <span className="col-head-title">
              视频与时间轴
              {renderRoleTag('ops')}
            </span>
            <span className="num">{duration ? fmtMmss(duration) : '—'}</span>
          </div>
          <div className="mid-body">{renderCenter()}</div>
        </section>
        <section className="col right">
          <div className="col-head">
            <span className="col-head-title">
              动作清单
              {renderRoleTag('ops')}
            </span>
            <span className="num">
              {task && workbench && status === 'done' ? `${rows.length} 个 · 示范已切 ${clippedCount}` : '—'}
            </span>
            <button type="button" className="drawer-close link" onClick={() => setDrawerOpen(false)}>
              收起
            </button>
          </div>
          {renderRight()}
        </section>
        <button type="button" className="drawer-toggle btn sm" onClick={() => setDrawerOpen(true)}>
          动作清单{rows.length ? ` (${rows.length})` : ''}
        </button>
      </div>

      <input
        ref={fallbackRef}
        type="file"
        hidden
        accept="video/*"
        onChange={(e) => void onFallback(e.target.files?.[0] || null)}
      />

      {showIngest ? renderIngestModal() : null}
      {showRelink ? renderRelinkModal() : null}
      {highlightPickOpen ? renderHighlightPickModal() : null}
      {syncModalOpen ? renderSyncModal() : null}
      {renderCueDrawer()}
    </div>
  )
}
