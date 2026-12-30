import { clearSession, getToken } from './auth'

const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ||
  (import.meta.env.DEV ? '' : 'http://127.0.0.1:8000')

export type AdminHealth = {
  ok: boolean
  service: string
  exercises: number
  coach_core: number
  media: number
  media_published: number
  aliases: number
  with_image_start: number
}

export type AdminLoginResult = {
  access_token: string
  token_type: string
  username: string
}

export type RiskInfo = {
  joint: string
  joint_zh: string
  level: string
  label: string
} | null

export type ExerciseListItem = {
  id: string
  name_zh: string
  name_en: string
  fdb_id: string | null
  muscle: string
  sub_region: string | null
  movement_pattern: string | null
  gear: string
  modality: string
  coach_core: boolean
  needs_review: boolean
  is_valid_exercise: boolean
  secondary_muscles?: string[]
  slot_roles?: string[]
  aliases: string[]
  thumb_url: string | null
  slots: Record<string, boolean>
  has_demo?: boolean
  has_highlight?: boolean
  plan_refs?: number
  media_state: string
  risk: RiskInfo
  enriched: boolean
  is_female_variant?: boolean
  has_female_variant?: boolean
  female_variant?: string | null
  variant_of?: string | null
  updated_at: string | null
}

export type ExerciseListResult = {
  total: number
  page: number
  page_size: number
  items: ExerciseListItem[]
}

export type OverviewStats = {
  totals: {
    exercises: number
    active_exercises?: number
    coach_core: number
    core_with_media?: number
    core_missing_media?: number
    active_catalog_count?: number
    core_with_demo?: number
    core_missing_demo?: number
    demo_core_rate?: number
    with_media_rate: number
    with_image_start: number
    enrich_rate: number
    enriched_core: number
    needs_review: number
    media_exercise_count: number
    plan_rows_total?: number
    plan_rows_missing_demo?: number
    pending_misses?: number
    pending_feedbacks?: number
    studio_processing?: number
    studio_ready?: number
  }
  coverage: Array<{
    muscle: string
    count: number
    active_count?: number
    demo_rate?: number
    highlight_rate?: number
    slots: Record<string, number>
  }>
  priority_todos?: ExerciseListItem[]
  recent: ExerciseListItem[]
}

export type MediaSlotRef = {
  media_id: number | null
  url: string | null
  status: string
  source: string | null
  meta?: Record<string, unknown>
}

export type ExerciseSlot = {
  role: string
  url: string | null
  status: string
  source: string | null
  media_id: number | null
  published?: MediaSlotRef | null
  draft?: MediaSlotRef | null
  can_rollback?: boolean
  rollback_media_id?: number | null
}

export type ExerciseDetail = {
  id: string
  name_zh: string
  name_en: string
  fdb_id: string | null
  muscle: string
  sub_region: string | null
  movement_pattern: string | null
  gear: string
  modality: string
  roles: string[]
  secondary_muscles?: string[]
  slot_roles: string[]
  coach_core: boolean
  needs_review: boolean
  is_valid_exercise: boolean
  joint_stress: Record<string, string>
  instructions_zh: string[]
  cues_zh: string[]
  common_mistakes_zh: string[]
  description_zh: string | null
  aliases: string[]
  slots: ExerciseSlot[]
  /** 男版指向女版 id */
  female_variant?: string | null
  female_variant_name?: string | null
  /** 女版指向男版 id */
  variant_of?: string | null
  variant_of_name?: string | null
  updated_at: string | null
}

export type ExerciseUpdatePayload = {
  name_zh?: string
  muscle?: string
  sub_region?: string | null
  movement_pattern?: string | null
  gear?: string
  modality?: string
  coach_core?: boolean
  needs_review?: boolean
  /** false = 从 H5 动作库下架（后台仍可见，可再上架） */
  is_valid_exercise?: boolean
  secondary_muscles?: string[]
  joint_stress?: Record<string, string>
  instructions_zh?: string[]
  cues_zh?: string[]
  common_mistakes_zh?: string[]
  aliases?: string[]
  slot_roles?: string[]
}

export type AiDraftResult = {
  id: string
  aliases: string[]
  instructions_zh: string[]
  cues_zh: string[]
  common_mistakes_zh: string[]
  joint_stress: Record<string, string>
  muscle?: string | null
  sub_region?: string | null
  movement_pattern?: string | null
  gear?: string | null
  modality?: string | null
  needs_review?: boolean
  confidence_note?: string | null
  filled_fields?: string[]
}

export type ExerciseQuery = {
  q?: string
  muscle?: string
  sub_region?: string
  gear?: string
  movement_pattern?: string
  coach_core?: boolean
  media_state?: string
  needs_review?: boolean
  scope?: 'active' | 'pool' | 'hidden' | 'all' | string
  has_demo?: boolean
  sort?: 'updated_desc' | 'name' | 'core' | string
  page?: number
  page_size?: number
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  const isForm = typeof FormData !== 'undefined' && init.body instanceof FormData
  if (!headers.has('Content-Type') && init.body && !isForm) {
    headers.set('Content-Type', 'application/json')
  }
  const token = getToken()
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers })
  if (res.status === 401) {
    clearSession()
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const data = (await res.json()) as { detail?: string | Array<{ msg?: string }> }
      if (typeof data.detail === 'string') detail = data.detail
      else if (Array.isArray(data.detail) && data.detail[0]?.msg) detail = data.detail[0].msg
    } catch {
      // ignore
    }
    throw new Error(detail)
  }
  return (await res.json()) as T
}

export function mediaSrc(path: string | null | undefined): string | null {
  if (!path) return null
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  if (path.startsWith('/')) return `${API_BASE}${path}`
  return `${API_BASE}/static/exercises/${path}`
}

export function loginAdmin(username: string, password: string) {
  return request<AdminLoginResult>('/api/admin/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
}

export function fetchAdminHealth() {
  return request<AdminHealth>('/api/admin/health')
}

export function fetchOverview() {
  return request<OverviewStats>('/api/admin/stats/overview')
}

export function fetchExercises(query: ExerciseQuery = {}) {
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return
    params.set(key, String(value))
  })
  const qs = params.toString()
  return request<ExerciseListResult>(`/api/admin/exercises${qs ? `?${qs}` : ''}`)
}

export function fetchExerciseDetail(id: string) {
  return request<ExerciseDetail>(`/api/admin/exercises/${encodeURIComponent(id)}`)
}

export function patchReviewFlag(id: string, needs_review: boolean) {
  return request<{ id: string; needs_review: boolean }>(
    `/api/admin/exercises/${encodeURIComponent(id)}/review-flag`,
    {
      method: 'PATCH',
      body: JSON.stringify({ needs_review }),
    },
  )
}

export function deleteExercise(id: string) {
  return request<{ ok: boolean; id: string; name_zh?: string }>(
    `/api/admin/exercises/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  )
}

export type ExerciseCreatePayload = {
  name_zh: string
  name_en?: string
  id?: string
  muscle?: string
  sub_region?: string | null
  movement_pattern?: string | null
  gear?: string
  modality?: string
  coach_core?: boolean
  needs_review?: boolean
  secondary_muscles?: string[]
  slot_roles?: string[]
  aliases?: string[]
}

export function createExercise(payload: ExerciseCreatePayload) {
  return request<ExerciseDetail>('/api/admin/exercises', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateExercise(id: string, payload: ExerciseUpdatePayload) {
  return request<ExerciseDetail>(`/api/admin/exercises/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function uploadExerciseMedia(
  id: string,
  role: string,
  file: File,
  publish = false,
) {
  const body = new FormData()
  body.append('role', role)
  body.append('publish', String(publish))
  body.append('file', file)
  return request<ExerciseDetail>(`/api/admin/exercises/${encodeURIComponent(id)}/media`, {
    method: 'POST',
    body,
  })
}

export function publishMedia(mediaId: number) {
  return request<ExerciseDetail>(`/api/admin/media/${mediaId}/publish`, {
    method: 'POST',
  })
}

export function rollbackMedia(mediaId: number) {
  return request<ExerciseDetail>(`/api/admin/media/${mediaId}/rollback`, {
    method: 'POST',
  })
}

export function clearExerciseSlot(id: string, role: string) {
  return request<ExerciseDetail>(
    `/api/admin/exercises/${encodeURIComponent(id)}/media/${encodeURIComponent(role)}`,
    { method: 'DELETE' },
  )
}

export function fetchAiDraft(id: string) {
  return request<AiDraftResult>(`/api/admin/exercises/${encodeURIComponent(id)}/ai-draft`, {
    method: 'POST',
  })
}

export function batchSetCoachCore(payload: {
  ids?: string[]
  coach_core?: boolean
  reset_all?: boolean
  only_missing_demo?: boolean
}) {
  return request<{ ok: boolean; changed: number; reset_all?: boolean }>(
    '/api/admin/exercises/batch-core',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  )
}

export type MediaPoolCandidate = {
  id: string
  name_zh: string
  name_en?: string | null
  fdb_id?: string | null
  muscle?: string | null
  score: number
  reason: string
}

export type MediaPoolItem = {
  id: number
  filename: string
  relative_path: string | null
  url: string | null
  file_type: string
  size_bytes: number
  guessed_role: string | null
  candidates: MediaPoolCandidate[]
  status: string
  bound_exercise_id: string | null
  bound_media_id: number | null
  created_at: string | null
  updated_at: string | null
}

export type MediaPoolListResult = {
  total: number
  page: number
  page_size: number
  items: MediaPoolItem[]
}

export type MediaBatchMatched = {
  filename: string
  relative_path: string
  exercise_id: string
  name_zh: string
  role: string
  reason: string
  media_status: string
  detail_id: string
}

export type MediaBatchResult = {
  matched: MediaBatchMatched[]
  unmatched: MediaPoolItem[]
  errors: Array<{ filename: string; relative_path: string; error: string }>
  summary: {
    total: number
    matched: number
    unmatched: number
    errors: number
  }
}

export function uploadMediaBatch(files: File[], relativePaths: string[], publish = false) {
  const body = new FormData()
  body.append('publish', String(publish))
  files.forEach((file, idx) => {
    body.append('files', file)
    body.append('relative_paths', relativePaths[idx] || file.name)
  })
  return request<MediaBatchResult>('/api/admin/media/batch', {
    method: 'POST',
    body,
  })
}

export function fetchMediaPool(query: { status?: string; page?: number; page_size?: number } = {}) {
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return
    params.set(key, String(value))
  })
  const qs = params.toString()
  return request<MediaPoolListResult>(`/api/admin/media-pool${qs ? `?${qs}` : ''}`)
}

export function searchMediaPoolBind(q: string, limit = 12) {
  const params = new URLSearchParams({ q, limit: String(limit) })
  return request<{ items: MediaPoolCandidate[] }>(`/api/admin/media-pool/search?${params}`)
}

export function bindMediaPoolItem(
  poolId: number,
  payload: { exercise_id: string; role?: string | null; publish?: boolean },
) {
  return request<{
    pool: MediaPoolItem
    exercise: { id: string; name_zh: string }
    role: string
  }>(`/api/admin/media-pool/${poolId}/bind`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function ignoreMediaPoolItem(poolId: number) {
  return request<MediaPoolItem>(`/api/admin/media-pool/${poolId}/ignore`, {
    method: 'POST',
  })
}

// ---------- 计划模板 ----------

export type AdminPlanListItem = {
  id: string
  title: string
  subtitle?: string | null
  author?: string | null
  badge_label?: string | null
  template_type: 'framework' | 'fixed' | string
  level?: string | null
  days_per_week: number
  minutes_min?: number | null
  minutes_max?: number | null
  minutes_label?: string | null
  muscle_tags: string[]
  split_summary?: string | null
  gear_tags: string[]
  /** AI 实质：训练目标多选 */
  goal_tags?: string[]
  /** AI 实质：适用人群单选 */
  audience?: string | null
  description?: string | null
  cover_url?: string | null
  /** H5 展示栏目（热门计划/博主同款…）；仅前端分组，不影响 AI */
  scene_tag?: string | null
  is_published: boolean
  sort_order: number
  block_count: number
  updated_at?: string | null
}

export type AdminPlanExercise = {
  id: number
  block_id: number
  order_index: number
  exercise_id?: string | null
  exercise_name?: string | null
  role: string
  lock_level: string
  /** 单行目标肌群：胸/背/肩/腿/臂/核心 */
  target_muscle?: string | null
  target_sets?: number | null
  target_reps?: string | null
  warmup_sets: number
  alternatives: string[]
  note?: string | null
  thumb_url?: string | null
  demo_url?: string | null
  demo_cover_url?: string | null
  highlight_url?: string | null
  highlight_cover_url?: string | null
  pending?: boolean
}

export type AdminPlanBlock = {
  id: number
  template_id: string
  order_index: number
  title: string
  muscles: string[]
  minutes_min?: number | null
  minutes_max?: number | null
  minutes_label?: string | null
  cover_url?: string | null
  note?: string | null
  exercises: AdminPlanExercise[]
}

export type AdminPlanDetail = AdminPlanListItem & {
  blocks: AdminPlanBlock[]
}

export type AdminPlanListResult = {
  total: number
  page: number
  page_size: number
  items: AdminPlanListItem[]
}

export type AdminPlanQuery = {
  q?: string
  type?: string
  published?: boolean
  scene_tag?: string
  split_kind?: 'single' | 'multi'
  page?: number
  page_size?: number
}

export type AdminPlanPayload = {
  id?: string
  title?: string
  subtitle?: string | null
  author?: string | null
  badge_label?: string | null
  template_type?: string
  level?: string | null
  days_per_week?: number
  minutes_min?: number | null
  minutes_max?: number | null
  muscle_tags?: string[]
  split_summary?: string | null
  gear_tags?: string[]
  goal_tags?: string[]
  audience?: string | null
  description?: string | null
  cover_url?: string | null
  scene_tag?: string | null
  is_published?: boolean
  sort_order?: number
}

export type AdminPlanBlockPayload = {
  title?: string
  muscles?: string[]
  minutes_min?: number | null
  minutes_max?: number | null
  cover_url?: string | null
  note?: string | null
  order_index?: number
}

export type AdminPlanExercisePayload = {
  exercise_id?: string | null
  exercise_name?: string | null
  role?: string
  lock_level?: string
  target_muscle?: string | null
  target_sets?: number | null
  target_reps?: string | null
  warmup_sets?: number
  alternatives?: string[]
  note?: string | null
  order_index?: number
}

export function fetchAdminPlans(query: AdminPlanQuery = {}) {
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return
    params.set(key, String(value))
  })
  const qs = params.toString()
  return request<AdminPlanListResult>(`/api/admin/plans${qs ? `?${qs}` : ''}`)
}

export function fetchAdminPlanDetail(id: string) {
  return request<AdminPlanDetail>(`/api/admin/plans/${encodeURIComponent(id)}`)
}

export function createAdminPlan(payload: AdminPlanPayload) {
  return request<AdminPlanDetail>('/api/admin/plans', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminPlan(id: string, payload: AdminPlanPayload) {
  return request<AdminPlanDetail>(`/api/admin/plans/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deleteAdminPlan(id: string) {
  return request<{ ok: boolean; id: string }>(`/api/admin/plans/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function uploadPlanCover(id: string, file: File) {
  const body = new FormData()
  body.append('file', file)
  return request<AdminPlanDetail>(`/api/admin/plans/${encodeURIComponent(id)}/cover`, {
    method: 'POST',
    body,
  })
}

export function uploadPlanBlockCover(blockId: number, file: File) {
  const body = new FormData()
  body.append('file', file)
  return request<AdminPlanBlock>(`/api/admin/plan-blocks/${blockId}/cover`, {
    method: 'POST',
    body,
  })
}

export function createPlanBlock(planId: string, payload: AdminPlanBlockPayload) {
  return request<AdminPlanBlock>(`/api/admin/plans/${encodeURIComponent(planId)}/blocks`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updatePlanBlock(blockId: number, payload: AdminPlanBlockPayload) {
  return request<AdminPlanBlock>(`/api/admin/plan-blocks/${blockId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deletePlanBlock(blockId: number) {
  return request<{ ok: boolean; id: number }>(`/api/admin/plan-blocks/${blockId}`, {
    method: 'DELETE',
  })
}

export function mergePlanBlocks(planId: string, sourceBlockId: number, targetBlockId: number) {
  return request<AdminPlanDetail>(
    `/api/admin/plans/${encodeURIComponent(planId)}/blocks/${sourceBlockId}/merge`,
    {
      method: 'POST',
      body: JSON.stringify({ target_block_id: targetBlockId }),
    },
  )
}

export function reorderPlanExercises(blockId: number, exerciseIds: number[]) {
  return request<AdminPlanBlock>(`/api/admin/plan-blocks/${blockId}/exercises/reorder`, {
    method: 'POST',
    body: JSON.stringify({ exercise_ids: exerciseIds }),
  })
}

export function createPlanExercise(blockId: number, payload: AdminPlanExercisePayload) {
  return request<AdminPlanExercise>(`/api/admin/plan-blocks/${blockId}/exercises`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updatePlanExercise(exId: number, payload: AdminPlanExercisePayload) {
  return request<AdminPlanExercise>(`/api/admin/plan-exercises/${exId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deletePlanExercise(exId: number) {
  return request<{ ok: boolean; id: number }>(`/api/admin/plan-exercises/${exId}`, {
    method: 'DELETE',
  })
}

/* ---------- 内容工坊 Studio ---------- */

export type StudioEvidenceLine = { text: string; source_at?: number }

export type StudioMatchCandidate = {
  id: string
  name_zh: string
  muscle?: string | null
  gear?: string | null
  has_demo?: boolean
  has_highlight?: boolean
  score: number
  reason?: string
  is_female_variant?: boolean
  has_female_variant?: boolean
  female_variant?: string | null
  variant_of?: string | null
  prefer_derive_female?: boolean
}

export type StudioExerciseEvidence = {
  seg_index?: number | null
  text?: string | null
  start?: number | null
  end?: number | null
}

export type StudioExerciseDraft = {
  id: string
  spoken_name: string
  exercise_id?: string | null
  exercise_name?: string | null
  /** 草稿绑的 SKU 已从动作库消失；需重绑 */
  sku_missing?: boolean
  target_muscle?: string | null
  gear?: string | null
  role?: string
  /** teaching / warmup；example·recall·intro 后端已滤 */
  scene?: string | null
  /** 与灯色独立：缺证据 / 启发式兜底 / 选区重叠等 */
  suspect?: boolean
  suspect_reason?: string | null
  /** 支撑原话（句号 + 原文 + 时间） */
  evidence?: StudioExerciseEvidence | null
  target_sets?: number | null
  target_reps?: string | null
  sets_from_transcript?: boolean
  source_kind?: string
  /** 0～100 百分制匹配分；与 match_confidence 同步（confidence = score/100） */
  match_score?: number
  match_confidence?: number
  candidates?: StudioMatchCandidate[]
  snippet?: { start?: number; end?: number; spoken_at?: number }
  spoken_at?: number
  media_status?: 'uncut' | 'clipped' | 'library' | 'pending_sku' | string
  /** 示范 MP4（attach-demo 写回草稿，刷新后预览用） */
  demo_url?: string | null
  /** 示范封面 JPG（「本次产出」缩略图；勿把 mp4 塞进 img） */
  demo_cover_url?: string | null
  /** 带声教学视频（attach-highlight 写回；与 demo 分轨） */
  highlight_url?: string | null
  highlight_cover_url?: string | null
  highlight_snippet?: { start?: number; end?: number } | null
  attach_highlight?: boolean
  write_highlight_library?: boolean
  cues?: StudioEvidenceLine[]
  mistakes?: StudioEvidenceLine[]
  tempo?: string
  intensity?: string
  traffic?: 'red' | 'amber' | 'green' | string
  replace_demo?: boolean
  attach_demo?: boolean
  /** 发布时是否把示范写入动作库 SKU；默认 false=只跟计划行 */
  write_library?: boolean
  /** none=仅本次；append=发布时追加；replace=发布时替换（可还原） */
  cue_mode?: 'none' | 'append' | 'replace' | string
  cues_library_backup?: {
    cues_zh?: string[]
    common_mistakes_zh?: string[]
    instructions_zh?: string[]
  } | null
  /** 豆包抽帧二次校验：与绑定灯色 traffic 独立 */
  vlm_verdict?: 'green' | 'yellow' | 'red' | null
  vlm_reason?: string | null
  /** 动作发力最清晰的源视频秒数；做成示范时若落在选区内则用作封面 */
  cover_sec?: number | null
}

export type StudioBlockDraft = {
  title: string
  muscles: string[]
  exercises: StudioExerciseDraft[]
}

export type StudioDraft = {
  plan_title?: string
  scene_tag?: string | null
  cover_url?: string | null
  mode?: string
  parse_engine?: 'llm' | 'heuristic' | string
  unsynced_changes?: boolean
  blocks: StudioBlockDraft[]
}

export type StudioTask = {
  id: number
  batch_id?: string | null
  batch_order: number
  source_type: string
  source_text?: string | null
  source_url?: string | null
  stored_path?: string | null
  play_url?: string | null
  mode: string
  status: string
  progress: number
  pipeline_step?: string
  exercise_count?: number
  clipped_count?: number
  transcript_json: {
    engine?: string
    warning?: string
    text?: string
    segments?: Array<{ start: number; end: number; text: string }>
  }
  draft_json: StudioDraft | Record<string, unknown>
  score: { red_count?: number; amber_count?: number; green_count?: number; total?: number }
  review_state: string
  result_ref: Record<string, unknown>
  error?: string | null
  created_at?: string | null
  updated_at?: string | null
}

export function fetchStudioTasks(limit = 50) {
  return request<{ items: StudioTask[]; total: number }>(`/api/admin/studio/tasks?limit=${limit}`)
}

export function fetchStudioTask(id: number) {
  return request<StudioTask>(`/api/admin/studio/tasks/${id}`)
}

export function saveStudioCookies(payload: {
  source?: 'paste' | 'browser'
  browser?: string
  bilibili?: string
  douyin?: string
  youtube?: string
}) {
  return request<{ ok: boolean; source?: string; browser?: string }>('/api/admin/studio/cookies', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function fetchStudioCookies() {
  return request<{
    source?: 'paste' | 'browser'
    browser?: string
    bilibili?: string
    douyin?: string
    youtube?: string
    bilibili_set?: boolean
    douyin_set?: boolean
    youtube_set?: boolean
    updated_at?: string | null
  }>('/api/admin/studio/cookies')
}

export function fetchStudioDeps() {
  return request<{
    yt_dlp: boolean
    ffmpeg: boolean
    faster_whisper: boolean
    whisper_model?: string | null
    llm?: boolean
    llm_model?: string | null
    cookie_source?: string
    vlm?: boolean
    vlm_model?: string | null
  }>('/api/admin/studio/deps')
}

export async function ingestStudioBatch(opts: {
  text?: string
  mode?: string
  merge_into_one_plan?: boolean
  plan_title?: string
  files?: File[]
  pause_for_confirm?: boolean
  source_kind?: 'share' | 'direct' | 'file' | string
}) {
  const body = new FormData()
  if (opts.text) body.append('text', opts.text)
  body.append('mode', opts.mode || 'plan_single')
  body.append('merge_into_one_plan', String(Boolean(opts.merge_into_one_plan)))
  body.append('pause_for_confirm', String(Boolean(opts.pause_for_confirm)))
  if (opts.source_kind) body.append('source_kind', opts.source_kind)
  if (opts.plan_title) body.append('plan_title', opts.plan_title)
  for (const f of opts.files || []) body.append('files', f)
  return request<{ batch_id: string | null; items: StudioTask[] }>(
    '/api/admin/studio/ingest-batch',
    { method: 'POST', body },
  )
}

export function continueStudioPipeline(taskId: number) {
  return request<StudioTask>(`/api/admin/studio/tasks/${taskId}/continue`, { method: 'POST' })
}

export function retranscribeStudioTask(taskId: number) {
  return request<StudioTask>(`/api/admin/studio/tasks/${taskId}/retranscribe`, {
    method: 'POST',
  })
}

export function deleteStudioTask(taskId: number) {
  return request<{ ok: boolean; id: number }>(`/api/admin/studio/tasks/${taskId}`, {
    method: 'DELETE',
  })
}

export function skipStudioTranscribe(taskId: number) {
  return request<StudioTask>(`/api/admin/studio/tasks/${taskId}/skip-transcribe`, {
    method: 'POST',
  })
}

export function reparseStudioTask(taskId: number) {
  return request<StudioTask>(`/api/admin/studio/tasks/${taskId}/reparse`, {
    method: 'POST',
  })
}

export function verifyStudioTaskVlm(taskId: number, rowIds?: string[]) {
  return request<{
    ok: boolean
    task_id: number
    checked: number
    green: number
    yellow: number
    red: number
    task: StudioTask
  }>(`/api/admin/studio/tasks/${taskId}/vlm-verify`, {
    method: 'POST',
    body: JSON.stringify(rowIds && rowIds.length ? { row_ids: rowIds } : {}),
  })
}

export async function uploadStudioFallback(taskId: number, file: File) {
  const body = new FormData()
  body.append('file', file)
  return request<StudioTask>(`/api/admin/studio/tasks/${taskId}/upload-fallback`, {
    method: 'POST',
    body,
  })
}

export function retryStudioDownload(taskId: number) {
  return request<StudioTask>(`/api/admin/studio/tasks/${taskId}/retry-download`, {
    method: 'POST',
  })
}

export function replaceStudioSource(taskId: number, text: string) {
  return request<StudioTask>(`/api/admin/studio/tasks/${taskId}/replace-source`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  })
}

export function saveStudioDraft(taskId: number, draft: StudioDraft) {
  return request<StudioTask>(`/api/admin/studio/tasks/${taskId}/draft`, {
    method: 'PUT',
    body: JSON.stringify({ draft }),
  })
}

export function uploadStudioTaskCover(taskId: number, file: File) {
  const body = new FormData()
  body.append('file', file)
  return request<StudioTask>(`/api/admin/studio/tasks/${taskId}/cover`, {
    method: 'POST',
    body,
  })
}

export function previewStudioClip(taskId: number, start: number, end: number) {
  return request<{ demo_url: string; cover_url: string; start: number; end: number }>(
    '/api/admin/studio/preview-clip',
    {
      method: 'POST',
      body: JSON.stringify({ task_id: taskId, start, end }),
    },
  )
}

export function quickCreateStudioExercise(payload: {
  task_id: number
  spoken_name: string
  muscle: string
  gear?: string
  role?: string
  start?: number | null
  end?: number | null
  attach_demo?: boolean
  cues?: StudioEvidenceLine[]
  mistakes?: StudioEvidenceLine[]
  write_cues?: boolean
}) {
  return request<{ exercise: { id: string; name_zh: string }; demo: unknown }>(
    '/api/admin/studio/quick-create-exercise',
    { method: 'POST', body: JSON.stringify(payload) },
  )
}

export function deriveStudioFemaleVariant(payload: {
  task_id: number
  source_exercise_id: string
  row_id?: string | null
  copy_cues?: boolean
}) {
  return request<{
    exercise: ExerciseDetail
    created: boolean
    reason?: string
    draft_patched?: boolean
  }>('/api/admin/studio/derive-female-variant', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function deriveFemaleExercise(sourceId: string, copyCues = true) {
  const q = copyCues ? '' : '?copy_cues=false'
  return request<{
    exercise: ExerciseDetail
    created: boolean
    reason?: string
  }>(`/api/admin/exercises/${encodeURIComponent(sourceId)}/derive-female${q}`, {
    method: 'POST',
  })
}

export type StudioCuePair = {
  library_cue?: string | null
  draft_cue?: string | null
  relation: 'replace' | 'add' | 'keep' | string
  reason?: string
  pending?: boolean
  /** cue=发力要点；mistake=常见错误 —— 分列配对，禁止互替 */
  kind?: 'cue' | 'mistake' | string
}

export type StudioCuePairResult = {
  ok: boolean
  row_id: string
  exercise_id?: string | null
  library: string[]
  draft: { text: string; timestamp?: number | null; kind?: string }[]
  pairs: StudioCuePair[]
  summary: { replace: number; add: number; keep?: number; result_total: number }
  degraded?: boolean
  engine?: string
}

export function pairStudioCues(payload: {
  task_id: number
  row_id: string
  exercise_id?: string | null
}) {
  return request<StudioCuePairResult>('/api/admin/studio/pair-cues', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function writeStudioCues(payload: {
  task_id: number
  row_id: string
  cue_mode: 'none' | 'append' | 'replace' | string
  pairs?: StudioCuePair[]
  exercise_id?: string | null
}) {
  return request<{
    ok: boolean
    mode?: string
    exercise_id?: string
    cues?: string[]
    mistakes?: string[]
    backup?: unknown
    message?: string
    reason?: string
  }>('/api/admin/studio/write-cues', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function attachStudioDemo(payload: {
  task_id: number
  exercise_id?: string | null
  start: number
  end: number
  row_id?: string
  /** true=写入动作库 SKU；默认 false 只挂本计划/草稿行 */
  write_to_library?: boolean
  /** 本计划挂示范时，若库内尚无示范则顺手补一条（不盖已有） */
  fill_library_if_missing?: boolean
  /** 落在选区内时用作封面帧 */
  cover_sec?: number | null
}) {
  return request<{
    ok: boolean
    exercise_id?: string | null
    row_id?: string | null
    write_to_library?: boolean
    /** 本次是否因缺示范顺手补进了动作库 */
    wrote_to_library?: boolean
    demo: { demo_url?: string; cover_url?: string }
  }>('/api/admin/studio/attach-demo', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function attachStudioHighlight(payload: {
  task_id: number
  exercise_id?: string | null
  start: number
  end: number
  row_id?: string
  /** true=写入动作库 highlight_video；教学视频默认写库 */
  write_to_library?: boolean
}) {
  return request<{
    ok: boolean
    exercise_id?: string | null
    row_id?: string | null
    write_to_library?: boolean
    highlight: { highlight_url?: string; cover_url?: string }
  }>('/api/admin/studio/attach-highlight', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function confirmStudioPlan(payload: {
  task_id: number
  draft?: StudioDraft
  append_to_plan_id?: string | null
  /** 多条合成一套：其它可发布任务 id（不含当前 task_id） */
  merge_task_ids?: number[] | null
  publish?: boolean
  /** 发布成功后删除原始大视频，保留已切片段与封面 */
  purge_source?: boolean
}) {
  return request<{
    ok: boolean
    plan_id: string | null
    block_ids: number[]
    attached?: number
    cues_synced?: number
    merged_task_ids?: number[]
    purged_source_mb?: number
    purged_task_ids?: number[]
  }>('/api/admin/studio/confirm-plan', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function purgeStudioTaskSource(taskId: number) {
  return request<{
    ok: boolean
    task_id: number
    freed_bytes: number
    freed_mb: number
    deleted_files: string[]
  }>(`/api/admin/studio/tasks/${taskId}/purge-source`, {
    method: 'POST',
  })
}

export function syncStudioPlan(
  taskId: number,
  payload: { draft?: StudioDraft; mode?: 'media_only' | 'overwrite' },
) {
  return request<{
    ok: boolean
    plan_id: string
    mode: string
    updated_rows: number
    task: StudioTask
  }>(`/api/admin/studio/tasks/${taskId}/sync-plan`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

/* ---------- AI Ops ---------- */

export type AiOpsMissItem = {
  norm_query: string
  display_query: string
  count: number
  last_at: string | null
  examples: string[]
  near_miss: Array<{ exercise_id?: string | null; name_zh: string; score?: number | null }>
  trace_ids: number[]
  status: string
  bound_exercise_id?: string | null
  note?: string | null
}

export type AiOpsMissDiagnose = {
  verdict: 'has_match' | 'missing_exercise' | 'non_exercise' | string
  reason: string
  suggested_candidates: Array<{
    exercise_id?: string | null
    name_zh: string
    confidence?: number
  }>
  suggested_alias?: string | null
}

export type AiOpsLangfuseLink = {
  trace_id?: string | null
  trace_url?: string | null
}

export type AiOpsSnapshotExtra = {
  active_plan?: {
    title?: string
    days_per_week?: number
    next_block_title?: string
    next_block_muscles?: string[]
  } | null
  chat_mode?: string
  route?: string
  branch?: string
  input_draft?: { title?: string | null; items?: Array<{ title?: string }> }
  output_card?: { title?: string; card_type?: string; items?: Array<{ title?: string }> }
  profile?: Record<string, unknown>
  history?: Array<{ role?: string; text?: string; card_title?: string | null }>
  avoid_exercises?: string[]
}

export type AiOpsFeedbackItem = {
  id: number
  created_at: string | null
  rating: string
  tags: string[]
  note: string
  question: string
  answer: string
  conversation_id: string
  trace_id: number | null
  assistant_turn_id: number | null
  export_status: string
  snapshot: Record<string, unknown>
  ai_diagnosis?: {
    root_cause?: string
    fix_hint?: string
    assert_draft?: string
    summary?: string
  } | null
  langfuse?: AiOpsLangfuseLink | null
  snapshot_extra?: AiOpsSnapshotExtra | null
}

export type EvalAssertion = {
  type?: string
  value?: string
  config?: Record<string, unknown>
  metric?: string | null
  judge?: string
  rubricPrompt?: string
}

export type EvalCardView = {
  card_type?: string
  title?: string
  items?: Array<{ title?: string; sets?: unknown; reps?: unknown; weight?: unknown }>
}

export type EvalTrialItem = {
  pass: boolean
  answer?: string
  cards?: EvalCardView[]
  error?: string | null
  results?: Array<{ pass?: boolean; reason?: string; metric?: string | null; type?: string; value?: string; config?: Record<string, unknown> }>
}

export type EvalCaseCandidate = {
  id: number
  feedback_id: number
  trace_id: number | null
  status: string
  gate_status: string
  replay_fidelity: string
  diagnosis: {
    root_cause?: string
    fix_hint?: string
    summary?: string
    judge_only?: boolean
    note?: string
    expected_standard?: string
  }
  problem?: string
  expected_standard?: string
  dims?: string[]
  output_card?: Record<string, unknown> | null
  case_payload: {
    description?: string
    vars?: Record<string, unknown>
    assert?: EvalAssertion[]
    metadata?: { dims?: string[] }
  }
  case_hash: string
  gate_report: {
    errors?: string[]
    warnings?: string[]
    similar_cases?: Array<{ file: string; question: string; score: number }>
    static_results?: Record<string, unknown>
  }
  trial_result: {
    runs: number
    pass_count: number
    fail_count: number
    case_hash?: string | null
    forced_reason?: string | null
    items: EvalTrialItem[]
  } | null
  promoted_file: string | null
  answer?: string
  tags?: string[]
  note?: string
  langfuse?: AiOpsLangfuseLink | null
  snapshot_extra?: AiOpsSnapshotExtra | null
  write_mode?: string
  yaml?: string
  created_at?: string | null
  updated_at?: string | null
}

export function fetchAiOpsMisses(status = 'pending') {
  const params = new URLSearchParams({ status })
  return request<{ items: AiOpsMissItem[]; total: number }>(
    `/api/admin/ai-ops/misses?${params}`,
  )
}

export function diagnoseAiOpsMiss(payload: {
  norm_query: string
  display_query?: string
  examples?: string[]
}) {
  return request<AiOpsMissDiagnose>('/api/admin/ai-ops/misses/diagnose', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function bindAiOpsMissAlias(payload: {
  norm_query: string
  exercise_id: string
  alias?: string
}) {
  return request<{
    ok: boolean
    alias: string
    bound_exercise_id: string
    exercise_name_zh: string
  }>('/api/admin/ai-ops/misses/bind-alias', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function resolveAiOpsMiss(payload: {
  norm_query: string
  status: 'created_sku' | 'ignored'
  bound_exercise_id?: string
  note?: string
}) {
  return request<{ ok: boolean; status: string }>('/api/admin/ai-ops/misses/resolve', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchAiOpsFeedbacks(status = 'pending', limit = 200) {
  const params = new URLSearchParams({ status, limit: String(limit) })
  return request<{ items: AiOpsFeedbackItem[]; total: number }>(
    `/api/admin/ai-ops/feedbacks?${params}`,
  )
}

export function diagnoseAiOpsFeedback(id: number) {
  return request<{
    root_cause: string
    fix_hint: string
    assert_draft: string
  }>(`/api/admin/ai-ops/feedbacks/${id}/diagnose`, { method: 'POST' })
}

export function exportAiOpsFeedback(
  id: number,
  payload: { write_file?: boolean; format?: 'auto' | 'single' | 'thread' } = {},
) {
  return request<{
    ok: boolean
    export_status: string
    yaml: string
    path: string | null
  }>(`/api/admin/ai-ops/feedbacks/${id}/export`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function discardAiOpsFeedback(id: number) {
  return request<{ ok: boolean; export_status: string }>(
    `/api/admin/ai-ops/feedbacks/${id}/discard`,
    { method: 'POST' },
  )
}

export function fetchEvalCandidates(status?: string, limit = 200) {
  const params = new URLSearchParams({ limit: String(limit) })
  if (status) params.set('status', status)
  const query = params.toString()
  return request<{ items: EvalCaseCandidate[]; total: number }>(
    `/api/admin/ai-ops/candidates${query ? `?${query}` : ''}`,
  )
}

export function createEvalCandidate(feedbackId: number, note?: string) {
  return request<EvalCaseCandidate>(`/api/admin/ai-ops/candidates/from-feedback/${feedbackId}`, {
    method: 'POST',
    body: JSON.stringify({ note: note || null }),
  })
}

export function patchEvalCandidate(
  id: number,
  payload: {
    case_payload?: Record<string, unknown>
    assertions?: EvalAssertion[]
    dims?: string[]
    expected_standard?: string
  },
) {
  return request<EvalCaseCandidate>(`/api/admin/ai-ops/candidates/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function trialEvalCandidate(id: number, runs?: number) {
  return request<EvalCaseCandidate>(`/api/admin/ai-ops/candidates/${id}/trial`, {
    method: 'POST',
    body: JSON.stringify(runs ? { runs } : {}),
  })
}

export function forceFixedEvalCandidate(id: number, reason: string) {
  return request<EvalCaseCandidate>(`/api/admin/ai-ops/candidates/${id}/force-fixed`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

export function promoteEvalCandidate(
  id: number,
  options?: { replaceFile?: string | null; direct?: boolean },
) {
  return request<EvalCaseCandidate>(`/api/admin/ai-ops/candidates/${id}/promote`, {
    method: 'POST',
    body: JSON.stringify({
      replace_file: options?.replaceFile || null,
      direct: Boolean(options?.direct),
    }),
  })
}

export function rejectEvalCandidate(id: number) {
  return request<EvalCaseCandidate>(`/api/admin/ai-ops/candidates/${id}/reject`, {
    method: 'POST',
  })
}

export type AiOpsPlanGapItem = {
  key: string
  label: string
  scene_tag: string | null
  count: number
  last_at: string | null
  examples: string[]
  studio_path: string
}

export function fetchAiOpsPlanGaps() {
  return request<{ items: AiOpsPlanGapItem[]; total: number }>('/api/admin/ai-ops/plan-gaps')
}

export function addExerciseAlias(exerciseId: string, alias: string) {
  return request<{
    ok: boolean
    skipped?: boolean
    created?: boolean
    alias: string
    bound_exercise_id: string
    exercise_name_zh: string
  }>('/api/admin/ai-ops/aliases', {
    method: 'POST',
    body: JSON.stringify({ exercise_id: exerciseId, alias }),
  })
}

export type EvalSuiteCase = {
  code: string
  suite: 'l1_single' | 'l1_thread' | 'l2_badcase' | string
  file: string
  title?: string
  description: string
  tags: string[]
  domain?: string | null
  dims: string[]
  p0: boolean
  question: string
  turns: string[]
  has_history: boolean
  assert_count: number
  asserts: EvalAssertion[]
  last_run?: {
    pass: boolean
    latency_ms: number | null
    score: number | null
    ran_at: string | null
  } | null
}

export type EvalRunSummary = {
  passed: number
  total: number
  p50_ms: number | null
  ran_at: string | null
}

export type EvalMetricStat = {
  passed: number
  total: number
  rate: number | null
}

export type EvalRunLiveItem = {
  code: string
  title: string
  passed: boolean
  latency_ms?: number | null
}

export type EvalRunLiveTelemetry = {
  phase: 'queued' | 'booting' | 'running' | 'ingesting' | string
  concurrency: number
  queue_position: number
  failed_cases: number
  started_at?: string | null
  elapsed_sec?: number | null
  eta_sec?: number | null
  current_part?: number
  total_parts?: number
  recent_items?: EvalRunLiveItem[]
}

export type EvalRunMetricsSummary = {
  metrics?: Record<string, EvalMetricStat>
  domains?: Record<
    string,
    {
      passed: number
      total: number
      rate: number | null
      metrics?: Record<string, EvalMetricStat>
    }
  >
  domain_groups?: Record<
    string,
    {
      passed: number
      total: number
      rate: number | null
    }
  >
  failed_cases?: Array<{
    code: string
    title: string
    domain: string
    p0?: boolean
  }>
  top_fail_labels?: Array<{ label: string; count: number }>
  latency?: { p50_ms: number | null; p95_ms: number | null; avg_ms: number | null }
  token_usage?: { prompt: number; completion: number; total: number }
}

export type EvalRunRecord = {
  id: number
  suite: string
  tier_filter?: string | null
  domain_filter?: string | null
  status: 'queued' | 'running' | 'completed' | 'failed' | 'canceled' | string
  repeat_count: number
  prompt_hash: string
  judge_model: string
  target_model: string
  total_cases: number
  done_cases: number
  passed_cases: number
  pass_rate: number
  pass_at_k?: number | null
  pass_power_k?: number | null
  gate_verdict: 'pending' | 'pass' | 'warn' | 'fail' | string
  gate_reasons: string[]
  metrics_summary: EvalRunMetricsSummary
  output_file?: string | null
  error?: string | null
  created_at?: string | null
  finished_at?: string | null
  live?: EvalRunLiveTelemetry | null
}

export type EvalRunItemRecord = {
  id: number
  run_id: number
  case_code: string
  case_title: string
  suite: string
  domain: string
  tier?: string | null
  p0: boolean
  content_hash: string
  k_index: number
  passed: boolean
  score?: number | null
  latency_ms?: number | null
  token_usage: { prompt?: number; completion?: number; total?: number }
  question: string
  answer: string
  route?: string | null
  branch?: string | null
  fail_reasons: string[]
  assertions_detail: Array<{
    metric: string
    type: string
    value: string
    pass: boolean
    score?: number | null
    reason?: string
  }>
  judge_raw?: { metric?: string; pass?: boolean; score?: number | null; reason?: string; prompt?: string } | null
  rejudge_result?: { model: string; pass: boolean; score: number; reason: string; judged_at: string } | null
  raw_metadata: {
    turns?: Array<{
      turn?: number
      index?: number
      user?: string
      text?: string
      answer?: string
      text_block?: string
      route?: string
      card_title?: string
      card_items?: string[]
      profile_confirm_card?: {
        title?: string
        status?: string
        items?: Array<{ title?: string; subtitle?: string }>
      } | null
    }>
    card?: Record<string, unknown> | null
    adopted?: Record<string, unknown> | null
    profile?: Record<string, unknown> | null
    langfuse?: AiOpsLangfuseLink | null
    tool_calls?: string[]
  }
}

export type EvalRunCompareResult = {
  base: EvalRunRecord
  target: EvalRunRecord
  prompt_changed: boolean
  pass_rate_delta: number
  metric_deltas: Record<string, { base: number | null; target: number | null; delta: number | null }>
  domain_deltas: Record<string, { base: number | null; target: number | null; delta: number | null }>
  regressions: Array<{ case_code: string; case_title: string; domain: string; p0: boolean; fail_reasons: string[] }>
  fixes: Array<{ case_code: string; case_title: string; domain: string; p0: boolean }>
  content_changed: Array<{ case_code: string; case_title: string; base_hash: string; target_hash: string }>
}

export type EvalOverview = {
  counts: {
    pending_feedbacks: number
    draft: number
    reproduced: number
    fixed: number
    promoted: number
    rejected?: number
    pending_misses: number
    plan_gaps: number
    l1_single: number
    l1_thread: number
    l2_badcase: number
  }
  suites: {
    l1_single: EvalSuiteCase[]
    l1_thread: EvalSuiteCase[]
    l2_badcase: EvalSuiteCase[]
  }
  dimensions: Record<string, number>
  latest_runs?: {
    single?: EvalRunSummary
    thread?: EvalRunSummary
  }
  recent_eval_runs?: EvalRunRecord[]
  latest_eval_run?: EvalRunRecord | null
  prompt_hash?: string
}

export type SuiteRunResult = {
  suite: string
  code: string
  pass: boolean
  latency_ms: number | null
  route?: string | null
  branch?: string | null
  answer: string
  card_title?: string | null
  cards?: EvalCardView[]
  turns: Array<{
    turn: number
    user: string
    answer: string
    route?: string | null
    topic?: string | null
    card_title?: string | null
    card_items?: string[]
    cards?: EvalCardView[]
  }>
  error?: string | null
  results: Array<{ pass?: boolean; reason?: string; metric?: string | null; type?: string; value?: string }>
}

export function fetchEvalOverview() {
  return request<EvalOverview>('/api/admin/ai-ops/eval-overview')
}

export function runEvalSuiteCase(payload: { suite: string; code: string; file?: string }) {
  return request<SuiteRunResult>('/api/admin/ai-ops/eval-suites/run-case', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function deleteBadcaseSuiteCase(file: string) {
  return request<{ ok: boolean; deleted: string }>(
    `/api/admin/ai-ops/eval-suites/badcase?file=${encodeURIComponent(file)}`,
    { method: 'DELETE' },
  )
}

export function fetchEvalRuns(limit = 30) {
  return request<{ items: EvalRunRecord[]; total: number }>(`/api/admin/ai-ops/eval-runs?limit=${limit}`)
}

export function startEvalRun(payload: {
  suite: string
  tier_filter?: string | null
  domain_filter?: string | null
  repeat_count?: number
  concurrency?: number
}) {
  return request<EvalRunRecord>('/api/admin/ai-ops/eval-runs', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function cancelEvalRun(runId: number) {
  return request<EvalRunRecord>(`/api/admin/ai-ops/eval-runs/${runId}/cancel`, {
    method: 'POST',
  })
}

export function fetchEvalRunDetail(runId: number, params?: { domain?: string; passed?: boolean }) {
  const qs = new URLSearchParams()
  if (params?.domain) qs.set('domain', params.domain)
  if (params?.passed !== undefined) qs.set('passed', String(params.passed))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return request<{ run: EvalRunRecord; items: EvalRunItemRecord[] }>(`/api/admin/ai-ops/eval-runs/${runId}${suffix}`)
}

export function compareEvalRuns(baseId: number, targetId: number) {
  return request<EvalRunCompareResult>(`/api/admin/ai-ops/eval-runs/compare?base_id=${baseId}&target_id=${targetId}`)
}

export function rejudgeEvalRunItem(itemId: number, model = 'qwen4-max') {
  return request<EvalRunItemRecord>(`/api/admin/ai-ops/eval-runs/items/${itemId}/rejudge`, {
    method: 'POST',
    body: JSON.stringify({ model }),
  })
}

export function evalRunStreamUrl(runId: number) {
  return `${API_BASE}/api/admin/ai-ops/eval-runs/${runId}/stream`
}

export type RuntimeDays = 1 | 7 | 30

export type RuntimeOverviewKpi = {
  total_requests: number
  requests_delta_pct: number | null
  estimated_cost_cny: number
  total_tokens: number
  avg_tokens_per_request: number
  p50_ms: number | null
  p95_ms: number | null
  tool_calls_total: number
  tool_error_rate: number
  tool_error_count: number
  verify_reject_count: number
  fallback_count: number
}

export type RuntimeDailyPoint = {
  label: string
  date: string
  requests: number
  cost_cny: number
}

export type RuntimeModelBreakdown = {
  model: string
  input_tokens: number
  output_tokens: number
  total_tokens: number
  cost_cny: number
  share_pct: number
}

export type RuntimeToolHealth = {
  tool_name: string
  calls: number
  error_count: number
  reject_count: number
  top_reject_reason: string | null
  avg_ms: number | null
}

export type RuntimeOverview = {
  days: RuntimeDays
  kpi: RuntimeOverviewKpi
  daily_series: RuntimeDailyPoint[]
  model_breakdown: RuntimeModelBreakdown[]
  tool_health: RuntimeToolHealth[]
}

export type RuntimeAnomalyTag = {
  kind: string
  label: string
  tone: 'danger' | 'warn' | string
}

export type RuntimeAnomalyItem = {
  trace_id: number | null
  user_id: number | null
  created_at: string | null
  user_text: string
  elapsed_ms: number | null
  route: string | null
  tags: RuntimeAnomalyTag[]
  detail: string
  langfuse_url: string | null
}

export type RuntimeAnomaliesResult = {
  items: RuntimeAnomalyItem[]
  counts: {
    all: number
    tool_error: number
    verify_reject: number
    fallback: number
    slow: number
  }
}

export function fetchRuntimeOverview(days: RuntimeDays = 7) {
  return request<RuntimeOverview>(`/api/admin/ai-ops/runtime-overview?days=${days}`)
}

export function fetchRuntimeAnomalies(params: {
  days: RuntimeDays
  kind?: string
  limit?: number
}) {
  const q = new URLSearchParams()
  q.set('days', String(params.days))
  if (params.kind) q.set('kind', params.kind)
  if (params.limit != null) q.set('limit', String(params.limit))
  return request<RuntimeAnomaliesResult>(`/api/admin/ai-ops/anomalies?${q}`)
}

export type AdminFoodCookState = 'raw' | 'cooked' | 'ready'
export type AdminFoodScope = 'all' | 'core' | 'extended' | 'custom'

export type AdminFoodServingUnit = {
  unit: string
  grams: number
  hint?: string | null
}

export type AdminFoodItem = {
  id: number
  food_code: string
  name_zh: string
  aliases: string[]
  category: string
  cook_state: AdminFoodCookState | string
  kcal: number
  protein_g: number
  carb_g: number
  fat_g: number
  fiber_g?: number | null
  gi?: number | null
  sodium_mg?: number | null
  is_core: boolean
  icon_key: string
  icon_url: string
  custom_image_url?: string | null
  source: string
  is_customized: boolean
  servings?: AdminFoodServingUnit[] | null
}

export type AdminFoodListResult = {
  total: number
  page: number
  page_size: number
  counts: {
    all: number
    core: number
    extended: number
    custom: number
  }
  categories: string[]
  items: AdminFoodItem[]
}

export type AdminFoodQuery = {
  q?: string
  category?: string
  scope?: AdminFoodScope
  cook_state?: AdminFoodCookState
  page?: number
  page_size?: number
}

export type AdminFoodCreatePayload = {
  name_zh: string
  aliases?: string[]
  category: string
  cook_state: AdminFoodCookState
  kcal: number
  protein_g: number
  carb_g: number
  fat_g: number
  fiber_g?: number | null
  gi?: number | null
  sodium_mg?: number | null
  is_core?: boolean
  icon_key?: string | null
  servings?: AdminFoodServingUnit[] | null
}

export type AdminFoodPatchPayload = Partial<AdminFoodCreatePayload>

export function foodImgSrc(item: Pick<AdminFoodItem, 'custom_image_url' | 'icon_url'>): string | null {
  const custom = (item.custom_image_url || '').trim()
  if (custom) {
    if (custom.startsWith('http://') || custom.startsWith('https://')) return custom
    if (custom.startsWith('/')) return `${API_BASE}${custom}`
    return `${API_BASE}/${custom}`
  }
  const icon = (item.icon_url || '').trim()
  if (!icon) return null
  if (icon.startsWith('/foods/')) return icon
  return mediaSrc(icon)
}

export function fetchAdminFoods(query: AdminFoodQuery = {}) {
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return
    params.set(key, String(value))
  })
  const qs = params.toString()
  return request<AdminFoodListResult>(`/api/admin/foods${qs ? `?${qs}` : ''}`)
}

export function fetchAdminFood(foodId: number) {
  return request<AdminFoodItem>(`/api/admin/foods/${foodId}`)
}

export function createAdminFood(payload: AdminFoodCreatePayload) {
  return request<AdminFoodItem>('/api/admin/foods', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function patchAdminFood(foodId: number, payload: AdminFoodPatchPayload) {
  return request<AdminFoodItem>(`/api/admin/foods/${foodId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function uploadAdminFoodImage(foodId: number, file: File) {
  const form = new FormData()
  form.append('file', file)
  return request<AdminFoodItem>(`/api/admin/foods/${foodId}/image`, {
    method: 'POST',
    body: form,
  })
}

export function deleteAdminFoodImage(foodId: number) {
  return request<AdminFoodItem>(`/api/admin/foods/${foodId}/image`, {
    method: 'DELETE',
  })
}

export function deleteAdminFood(foodId: number) {
  return request<{ ok: boolean; id: number; unlinked_entries: number }>(`/api/admin/foods/${foodId}`, {
    method: 'DELETE',
  })
}

export { API_BASE }
