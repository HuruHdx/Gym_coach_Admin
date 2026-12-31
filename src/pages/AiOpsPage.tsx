import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  GitCompareArrows,
  Play,
  Plus,
  XCircle,
  Zap,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { CreateExerciseModal } from '../components/CreateExerciseModal'
import {
  bindAiOpsMissAlias,
  createEvalCandidate,
  diagnoseAiOpsMiss,
  cancelEvalRun,
  deleteBadcaseSuiteCase,
  discardAiOpsFeedback,
  fetchAiOpsFeedbacks,
  fetchAiOpsMisses,
  fetchAiOpsPlanGaps,
  fetchEvalCandidates,
  fetchEvalOverview,
  fetchEvalRuns,
  fetchExercises,
  patchEvalCandidate,
  promoteEvalCandidate,
  rejectEvalCandidate,
  resolveAiOpsMiss,
  runEvalSuiteCase,
  startEvalRun,
  trialEvalCandidate,
  type AiOpsFeedbackItem,
  type AiOpsMissDiagnose,
  type AiOpsMissItem,
  type AiOpsPlanGapItem,
  type EvalAssertion,
  type EvalCardView,
  type EvalCaseCandidate,
  type EvalOverview,
  type EvalRunRecord,
  type EvalSuiteCase,
  type ExerciseListItem,
  type SuiteRunResult,
} from '../lib/api'
import {
  EVAL_METRIC_LABEL,
  EVAL_NINE_METRICS,
  evalDomainLabel,
  evalRunSuiteLabel,
  humanizeAssertion,
  visibleAssertText,
} from '../lib/evalLabels'
import './AiOpsPage.css'

type MainTab = 'scoreboard' | 'eval' | 'suites' | 'gaps'
type ReviewView = 'open' | 'promoted' | 'rejected'
type SuiteFilter = 'all' | 'l1_single' | 'l1_thread' | 'l2_badcase'
type MissFilter = 'pending' | 'done'

const REVIEW_TABS: Array<{ id: ReviewView; title: string }> = [
  { id: 'open', title: '待处理' },
  { id: 'promoted', title: '已入题库' },
  { id: 'rejected', title: '已忽略' },
]

const OPEN_CASE_STATUS = new Set(['draft', 'reproduced', 'not_reproducible', 'fixed'])

const RUN_CASE_COUNT: Record<string, number> = {
  smoke: 46,
  core_long: 17,
  full_release: 75,
  nutrition_v2: 16,
}

const SCOPE_CHOICES = [
  {
    value: 'smoke',
    title: '黄金集单轮（46 题）',
    badge: '日常默认',
    hint: '改完提示词/路由日常回归，覆盖核心安全与高频场景（约 1 分钟）',
  },
  {
    value: 'core_long',
    title: '多轮对话（17 题）',
    badge: '',
    hint: '专项测长记忆、局部改稿、伤病冲突与确认卡闭环（约 40 秒）',
  },
  {
    value: 'nutrition_v2',
    title: '二期营养联动（16 题）',
    badge: 'B-2 专项',
    hint: '专项测饮食记账、配餐、忌口硬拦、剩余预算与安全兜底（NU-10~25）',
  },
  {
    value: 'full_release',
    title: '发版全量（75 题）',
    badge: '',
    hint: '上线前最终验收：单轮全量 58 题 + 多轮 17 题合并出成绩单（约 2～4 分钟）',
  },
] as const

const CONCURRENCY_CHOICES = [
  { value: 2, title: '2 并发', hint: '稳妥防限流' },
  { value: 4, title: '4 并发', hint: '推荐均衡' },
  { value: 6, title: '6 并发', hint: '极速跑批' },
] as const

const QUICK_START_SUITES = [
  {
    value: 'smoke',
    title: '黄金集单轮',
    count: '46 题',
    desc: '改完提示词/路由的日常回归，覆盖核心安全与高频场景',
    badge: '默认推荐',
  },
  {
    value: 'nutrition_v2',
    title: '二期营养联动',
    count: '16 题',
    desc: '专测饮食记账、配餐、忌口硬拦与极端节食兜底',
    badge: 'B-2 专项',
  },
  {
    value: 'core_long',
    title: '多轮对话记忆',
    count: '17 题',
    desc: '验证长上下文记忆、局部改稿、伤病冲突与档案确认卡',
    badge: '多轮专项',
  },
] as const

const SUITE_LABEL: Record<string, string> = {
  l1_single: 'L1 单轮',
  l1_thread: 'L1 多轮',
  l2_badcase: 'L2 回归',
}

const DIM_LABEL = EVAL_METRIC_LABEL

const CAUSE_LABEL: Record<string, string> = {
  wrong_route: '理解错了意图',
  missing_alias: '动作没对上库',
  plan_constraint: '动作安排不合适',
  context_lost: '没记住前文',
  bad_answer: '回答本身有问题',
  subjective: '体验和语气',
  other: '其他',
}

const RUN_STATUS_LABEL: Record<string, string> = {
  queued: '排队中',
  running: '进行中',
  completed: '已完成',
  done: '已完成',
  failed: '失败',
  canceled: '已取消',
  cancelled: '已取消',
}

const TAG_LABEL: Record<string, string> = {
  bad_answer: '答非所问',
  bad_plan: '课表不合理',
  slow: '回复太慢',
  wrong_topic: '分流错',
  wrong_exercise: '动作不合适',
  wrong_route: '理解错意图',
  missing_info: '回答遗漏',
  multi_turn_lost: '多轮忘前文',
  multi_intent_miss: '漏答部分问题',
  bad_recommend: '推荐计划不准',
  tone: '语气表达',
  too_long: '内容太啰嗦',
  other: '其它问题',
}

const VERDICT_LABEL: Record<string, string> = {
  has_match: '库里有，没认出来',
  missing_exercise: '库里没有',
  non_exercise: '非动作问法',
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function questionOf(item: EvalCaseCandidate | null, fb: AiOpsFeedbackItem | null) {
  const vars = asRecord(item?.case_payload?.vars)
  return String(vars.question || fb?.question || '')
}

function normalizeCard(raw: unknown): EvalCardView | null {
  const row = asRecord(raw)
  if (!Object.keys(row).length) return null
  const items = Array.isArray(row.items) ? row.items : []
  const view: EvalCardView = {
    card_type: String(row.card_type || 'training_draft'),
    title: String(row.title || ''),
    items: items
      .map((item) => {
        const it = asRecord(item)
        const meta = asRecord(it.meta)
        return {
          title: String(it.title || ''),
          sets: it.sets ?? meta.sets,
          reps: it.reps ?? meta.reps,
          weight: it.weight ?? meta.weight,
        }
      })
      .filter((item) => item.title),
  }
  if (!view.title && !view.items?.length) return null
  return view
}

function cardsOf(raw: unknown): EvalCardView[] {
  if (Array.isArray(raw)) {
    return raw.map(normalizeCard).filter((card): card is EvalCardView => Boolean(card))
  }
  const one = normalizeCard(raw)
  return one ? [one] : []
}

function doseText(item: { sets?: unknown; reps?: unknown; weight?: unknown }): string {
  const bits: string[] = []
  if (item.sets != null && item.sets !== '') bits.push(`${item.sets} 组`)
  if (item.reps != null && item.reps !== '') {
    const reps = String(item.reps)
    bits.push(/次|秒|分|s|min/i.test(reps) ? reps : `${reps} 次`)
  }
  if (item.weight != null && item.weight !== '' && Number(item.weight) !== 0) bits.push(`${item.weight} kg`)
  return bits.join(' · ')
}

function CardBlock({ cards }: { cards: EvalCardView[] }) {
  if (!cards.length) return null
  return (
    <div className="draft-stack">
      {cards.map((card, index) => (
        <div className="draft-card" key={`${card.title || 'card'}-${index}`}>
          <div className="draft-card-kicker">
            {card.card_type === 'plan_recommend' ? '推荐计划' : card.card_type === 'exercise_ref' ? '动作参考' : '训练安排'}
            {card.title ? ` · ${card.title}` : ''}
          </div>
          {card.items?.length ? (
            <ul className="draft-items">
              {card.items.map((item, itemIndex) => (
                <li key={`${item.title}-${itemIndex}`}>
                  <span>{item.title}</span>
                  {doseText(item) ? <span className="num">{doseText(item)}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  )
}

type ReviewRow = {
  key: string
  feedback: AiOpsFeedbackItem | null
  candidate: EvalCaseCandidate | null
}

function reviewRow(feedback: AiOpsFeedbackItem | null, candidate: EvalCaseCandidate | null): ReviewRow {
  return {
    key: candidate ? `c-${candidate.id}` : `f-${feedback?.id || 'x'}`,
    feedback,
    candidate,
  }
}

function buildReviewRows(
  view: ReviewView,
  pending: AiOpsFeedbackItem[],
  discarded: AiOpsFeedbackItem[],
  candidates: EvalCaseCandidate[],
): ReviewRow[] {
  const byFeedback = new Map(candidates.map((item) => [item.feedback_id, item]))
  const feedbackById = new Map<number, AiOpsFeedbackItem>()
  ;[...pending, ...discarded].forEach((item) => feedbackById.set(item.id, item))
  const withFeedback = (candidate: EvalCaseCandidate) => feedbackById.get(candidate.feedback_id) || null

  if (view === 'promoted') {
    return candidates
      .filter((item) => item.status === 'promoted')
      .map((item) => reviewRow(withFeedback(item), item))
  }
  if (view === 'rejected') {
    const rows = candidates
      .filter((item) => item.status === 'rejected')
      .map((item) => reviewRow(withFeedback(item), item))
    const used = new Set(candidates.filter((item) => item.status === 'rejected').map((item) => item.feedback_id))
    discarded.forEach((item) => {
      const linked = byFeedback.get(item.id)
      if (used.has(item.id) || (linked && linked.status !== 'rejected')) return
      rows.push(reviewRow(item, linked && linked.status === 'rejected' ? linked : null))
    })
    return rows
  }
  const rows: ReviewRow[] = []
  const seen = new Set<number>()
  pending.forEach((item) => {
    const linked = byFeedback.get(item.id) || null
    if (linked && (linked.status === 'promoted' || linked.status === 'rejected')) return
    rows.push(reviewRow(item, linked))
    if (linked) seen.add(linked.id)
  })
  candidates.forEach((item) => {
    if (!OPEN_CASE_STATUS.has(item.status) || seen.has(item.id)) return
    rows.push(reviewRow(withFeedback(item), item))
  })
  return rows
}

function isSuccessRun(status: string | null | undefined): boolean {
  return status === 'completed' || status === 'done'
}

function isFailedRun(status: string | null | undefined): boolean {
  return status === 'failed' || status === 'canceled' || status === 'cancelled'
}

function formatMs(ms: number | null | undefined): string {
  if (ms == null) return '—'
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`
}

function formatSec(ms: number | null | undefined): string {
  if (ms == null) return '—'
  return `${(ms / 1000).toFixed(1)}s`
}

/** 库内 naive UTC（无 Z/偏移）按 UTC 解析后再转本地显示。 */
function parseUtcIso(iso: string): Date {
  const s = iso.trim()
  if (/[zZ]$/.test(s) || /[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s)
  return new Date(`${s}Z`)
}

function runDateLabel(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = parseUtcIso(iso)
  if (Number.isNaN(d.getTime())) {
    const m = iso.match(/(\d{2})-(\d{2})/)
    return m ? `${m[1]}-${m[2]}` : iso.slice(0, 10)
  }
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${mm}-${dd}`
}

function runTimeLabel(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = parseUtcIso(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ')
  const y = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${y}-${mm}-${dd} ${hh}:${mi}`
}

function formatClock(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '00:00'
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

function formatEta(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return ''
  if (sec < 60) return `约剩 ${Math.round(sec)}s`
  const m = Math.floor(sec / 60)
  const r = Math.round(sec % 60)
  return r > 0 ? `约剩 ${m}m ${r}s` : `约剩 ${m}m`
}

function liveElapsedSec(run: EvalRunRecord, nowMs: number): number {
  const iso = run.live?.started_at || run.created_at
  if (iso) {
    const startMs = parseUtcIso(iso).getTime()
    if (!Number.isNaN(startMs)) {
      return Math.max(0, Math.floor((nowMs - startMs) / 1000))
    }
  }
  return Math.max(0, run.live?.elapsed_sec ?? 0)
}

function suiteTypeLabel(suite: string): string {
  if (suite.includes('thread') || suite === 'core_long') return '多轮'
  if (suite === 'nutrition_v2') return '营养专项'
  if (suite === 'full_release') return '发版全量'
  return '单轮'
}

function gateMeta(verdict: string | null | undefined): { label: string; tone: 'ok' | 'warn' | 'danger' | 'wait' } {
  if (verdict === 'pass') return { label: '门禁通过', tone: 'ok' }
  if (verdict === 'warn') return { label: '预警', tone: 'warn' }
  if (verdict === 'fail') return { label: '未过门禁', tone: 'danger' }
  return { label: '评测中', tone: 'wait' }
}

function shortModelName(model: string | null | undefined): string {
  const s = (model || '').trim()
  if (!s) return ''
  return s.includes('/') ? s.split('/').pop() || s : s
}

const UNREAD_BADCASE_KEY = 'gym_admin_unread_badcases'

function readUnreadBadcases(): string[] {
  try {
    const raw = localStorage.getItem(UNREAD_BADCASE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function writeUnreadBadcases(items: string[]) {
  try {
    localStorage.setItem(UNREAD_BADCASE_KEY, JSON.stringify(items))
  } catch {
    // ignore storage errors
  }
}

export function AiOpsPage() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<MainTab>('scoreboard')
  const [reviewView, setReviewView] = useState<ReviewView>('open')
  const [missFilter, setMissFilter] = useState<MissFilter>('pending')
  const [unreadBadcases, setUnreadBadcases] = useState<string[]>(() => readUnreadBadcases())
  const [deletingFile, setDeletingFile] = useState<string | null>(null)

  const [evalRuns, setEvalRuns] = useState<EvalRunRecord[]>([])
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null)
  const [runModalOpen, setRunModalOpen] = useState(false)
  const [runSuite, setRunSuite] = useState('smoke')
  const [runRepeat, setRunRepeat] = useState(1)
  const [runConcurrency, setRunConcurrency] = useState(4)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const prevLiveIdsRef = useRef<string>('')

  const [overview, setOverview] = useState<EvalOverview | null>(null)
  const [feedbacks, setFeedbacks] = useState<AiOpsFeedbackItem[]>([])
  const [discardedFeedbacks, setDiscardedFeedbacks] = useState<AiOpsFeedbackItem[]>([])
  const [candidates, setCandidates] = useState<EvalCaseCandidate[]>([])
  const [selectedFb, setSelectedFb] = useState<AiOpsFeedbackItem | null>(null)
  const [selectedCase, setSelectedCase] = useState<EvalCaseCandidate | null>(null)

  const [suiteFilter, setSuiteFilter] = useState<SuiteFilter>('all')
  const [suiteDim, setSuiteDim] = useState<string>('all')
  const [suiteSearch, setSuiteSearch] = useState('')
  const [selectedSuiteCase, setSelectedSuiteCase] = useState<EvalSuiteCase | null>(null)
  const [suiteRunResult, setSuiteRunResult] = useState<SuiteRunResult | null>(null)
  const [runningCode, setRunningCode] = useState<string | null>(null)

  const [misses, setMisses] = useState<AiOpsMissItem[]>([])
  const [selectedMiss, setSelectedMiss] = useState<AiOpsMissItem | null>(null)
  const [planGaps, setPlanGaps] = useState<AiOpsPlanGapItem[]>([])
  const [diagnosis, setDiagnosis] = useState<AiOpsMissDiagnose | null>(null)
  const [searchQ, setSearchQ] = useState('')
  const [searchHits, setSearchHits] = useState<ExerciseListItem[]>([])
  const [createOpen, setCreateOpen] = useState(false)

  const [regenNote, setRegenNote] = useState('')
  const [assertText, setAssertText] = useState('')
  const [assertOpen, setAssertOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [reviewLoaded, setReviewLoaded] = useState(false)

  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cancelingId, setCancelingId] = useState<number | null>(null)
  const [error, setError] = useState('')

  const activeRuns = useMemo(
    () =>
      evalRuns
        .filter((r) => r.status === 'queued' || r.status === 'running')
        .sort((a, b) => {
          const rankA = a.status === 'running' ? 0 : 1
          const rankB = b.status === 'running' ? 0 : 1
          if (rankA !== rankB) return rankA - rankB
          return (a.live?.queue_position || a.id) - (b.live?.queue_position || b.id)
        }),
    [evalRuns],
  )
  const liveRunKey = useMemo(
    () => activeRuns.map((r) => `${r.id}:${r.status}`).join(','),
    [activeRuns],
  )

  const loadOverview = useCallback(async () => {
    try {
      const [ov, runsRes] = await Promise.all([fetchEvalOverview(), fetchEvalRuns(20)])
      setOverview(ov)
      setEvalRuns(runsRes.items)
    } catch {
      // ignore transient error
    }
  }, [])

  const loadPlanGaps = useCallback(async () => {
    try {
      const res = await fetchAiOpsPlanGaps()
      setPlanGaps(res.items)
    } catch {
      setPlanGaps([])
    }
  }, [])

  const loadMisses = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchAiOpsMisses(missFilter)
      setMisses(res.items)
      setSelectedMiss((prev) => {
        if (!prev) return res.items[0] || null
        return res.items.find((i) => i.norm_query === prev.norm_query) || res.items[0] || null
      })
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '加载未命中失败')
    } finally {
      setLoading(false)
    }
  }, [missFilter])

  const loadReview = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [pending, discarded, caseRes] = await Promise.all([
        fetchAiOpsFeedbacks('pending'),
        fetchAiOpsFeedbacks('discarded'),
        fetchEvalCandidates(),
      ])
      setFeedbacks(pending.items)
      setDiscardedFeedbacks(discarded.items)
      setCandidates(caseRes.items)
      setReviewLoaded(true)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '加载差评失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  useEffect(() => {
    if (!activeRuns.length) {
      prevLiveIdsRef.current = ''
      return
    }
    prevLiveIdsRef.current = activeRuns.map((r) => r.id).join(',')
    let stopped = false
    const tick = async () => {
      try {
        const res = await fetchEvalRuns(20)
        if (stopped) return
        setEvalRuns(res.items)
        const stillLiveIds = new Set(
          res.items.filter((r) => r.status === 'queued' || r.status === 'running').map((r) => r.id),
        )
        const prevIds = prevLiveIdsRef.current ? prevLiveIdsRef.current.split(',').map(Number) : []
        const anyFinished = prevIds.some((id) => !stillLiveIds.has(id))
        prevLiveIdsRef.current = Array.from(stillLiveIds).join(',')
        if (anyFinished) {
          void loadOverview()
        }
      } catch {
        // 瞬时失败留到下一拍刷新
      }
    }
    const pollTimer = window.setInterval(() => {
      void tick()
    }, 1500)
    const clockTimer = window.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    void tick()
    return () => {
      stopped = true
      window.clearInterval(pollTimer)
      window.clearInterval(clockTimer)
    }
  }, [activeRuns.length, liveRunKey, loadOverview])

  useEffect(() => {
    if (tab === 'eval') void loadReview()
    else if (tab === 'gaps') {
      void loadPlanGaps()
      void loadMisses()
    } else if (tab === 'suites') {
      void loadOverview()
    }
  }, [tab, loadReview, loadMisses, loadPlanGaps, loadOverview])

  useEffect(() => {
    setDiagnosis(null)
    setSearchHits([])
    setSearchQ(selectedMiss?.display_query || '')
  }, [selectedMiss?.norm_query])

  useEffect(() => {
    setRegenNote('')
    setAssertOpen(false)
    setCopied(false)
    const assertions = selectedCase?.case_payload?.assert || []
    setAssertText(JSON.stringify(assertions, null, 2))
  }, [selectedCase?.id, selectedCase?.case_hash])

  const allSuiteCases = useMemo(() => {
    if (!overview) return []
    if (suiteFilter === 'all') {
      return [
        ...overview.suites.l1_single,
        ...overview.suites.l1_thread,
        ...overview.suites.l2_badcase,
      ]
    }
    return overview.suites[suiteFilter] || []
  }, [overview, suiteFilter])

  const filteredSuiteCases = useMemo(() => {
    const q = suiteSearch.trim().toLowerCase()
    return allSuiteCases.filter((item) => {
      if (suiteDim !== 'all') {
        const hit =
          suiteDim === 'other'
            ? item.dims.length === 0 || item.dims.includes('other')
            : item.dims.includes(suiteDim)
        if (!hit) return false
      }
      if (!q) return true
      const domainText = evalDomainLabel(item.domain || item.dims[0] || '').toLowerCase()
      return (
        item.code.toLowerCase().includes(q) ||
        (item.title || item.description).toLowerCase().includes(q) ||
        item.question.toLowerCase().includes(q) ||
        domainText.includes(q) ||
        (item.domain || '').toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [allSuiteCases, suiteDim, suiteSearch])

  const reviewBuckets = useMemo(
    () => ({
      open: buildReviewRows('open', feedbacks, discardedFeedbacks, candidates),
      promoted: buildReviewRows('promoted', feedbacks, discardedFeedbacks, candidates),
      rejected: buildReviewRows('rejected', feedbacks, discardedFeedbacks, candidates),
    }),
    [feedbacks, discardedFeedbacks, candidates],
  )
  const reviewRows = reviewBuckets[reviewView]

  useEffect(() => {
    if (tab !== 'eval') return
    const still = reviewRows.some(
      (row) =>
        (selectedCase && row.candidate?.id === selectedCase.id) ||
        (!row.candidate && selectedFb && row.feedback?.id === selectedFb.id),
    )
    if (still) return
    const first = reviewRows[0]
    setSelectedFb(first?.feedback || null)
    setSelectedCase(first?.candidate || null)
  }, [tab, reviewView, reviewRows, selectedCase, selectedFb])

  async function refreshEval() {
    await Promise.all([loadOverview(), loadReview()])
  }

  function applyCase(updated: EvalCaseCandidate) {
    setSelectedCase(updated)
    setCandidates((prev) => {
      const exists = prev.some((item) => item.id === updated.id)
      return exists ? prev.map((item) => (item.id === updated.id ? updated : item)) : [updated, ...prev]
    })
    void loadOverview()
  }

  async function onRunSuiteCase(item: EvalSuiteCase) {
    setSelectedSuiteCase(item)
    setSuiteRunResult(null)
    setRunningCode(item.code)
    setError('')
    try {
      const res = await runEvalSuiteCase({ suite: item.suite, code: item.code, file: item.file })
      setSuiteRunResult(res)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '单题试跑失败')
    } finally {
      setRunningCode(null)
    }
  }

  async function onDiagnoseMiss() {
    if (!selectedMiss) return
    setBusy(true)
    setError('')
    try {
      setDiagnosis(
        await diagnoseAiOpsMiss({
          norm_query: selectedMiss.norm_query,
          display_query: selectedMiss.display_query,
          examples: selectedMiss.examples,
        }),
      )
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '诊断失败')
    } finally {
      setBusy(false)
    }
  }

  async function onSearch() {
    const q = searchQ.trim()
    if (!q) return
    setBusy(true)
    setError('')
    try {
      const res = await fetchExercises({ q, page: 1, page_size: 8 })
      setSearchHits(res.items)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '搜索失败')
    } finally {
      setBusy(false)
    }
  }

  async function onBind(exerciseId: string, alias?: string) {
    if (!selectedMiss) return
    setBusy(true)
    setError('')
    try {
      await bindAiOpsMissAlias({
        norm_query: selectedMiss.norm_query,
        exercise_id: exerciseId,
        alias: alias || selectedMiss.display_query || selectedMiss.norm_query,
      })
      await Promise.all([loadMisses(), loadOverview()])
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '绑定失败')
    } finally {
      setBusy(false)
    }
  }

  async function onResolve(status: 'created_sku' | 'ignored', exerciseId?: string) {
    if (!selectedMiss) return
    setBusy(true)
    setError('')
    try {
      await resolveAiOpsMiss({
        norm_query: selectedMiss.norm_query,
        status,
        bound_exercise_id: exerciseId,
      })
      await Promise.all([loadMisses(), loadOverview()])
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '更新失败')
    } finally {
      setBusy(false)
    }
  }

  async function onDiscardFb() {
    if (!selectedFb) return
    setBusy(true)
    setError('')
    try {
      await discardAiOpsFeedback(selectedFb.id)
      await refreshEval()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '忽略失败')
    } finally {
      setBusy(false)
    }
  }

  async function onGenerate(note?: string) {
    const fbId = selectedFb?.id || selectedCase?.feedback_id
    if (!fbId) return
    setBusy(true)
    setError('')
    try {
      const updated = await createEvalCandidate(fbId, note)
      applyCase(updated)
      setRegenNote('')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '生成标准失败')
    } finally {
      setBusy(false)
    }
  }

  async function onTrial(runs = 1) {
    if (!selectedCase) return
    setBusy(true)
    setError('')
    try {
      const updated = await trialEvalCandidate(selectedCase.id, runs)
      applyCase(updated)
      if (updated.status === 'reproduced' || updated.status === 'fixed') {
        await refreshEval()
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '试跑失败')
    } finally {
      setBusy(false)
    }
  }

  async function onCancelEval(runId: number) {
    setCancelingId(runId)
    setError('')
    try {
      const updated = await cancelEvalRun(runId)
      setEvalRuns((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
      await loadOverview()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '取消评测失败')
    } finally {
      setCancelingId(null)
    }
  }

  async function launchEvalRun(opts: { suite: string; repeatCount: number; concurrency: number }) {
    setBusy(true)
    setError('')
    try {
      const created = await startEvalRun({
        suite: opts.suite,
        tier_filter: null,
        repeat_count: opts.repeatCount,
        concurrency: opts.concurrency,
      })
      setEvalRuns((prev) => [created, ...prev.filter((r) => r.id !== created.id)])
      setNowMs(Date.now())
      setRunModalOpen(false)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '发起批量评测失败')
    } finally {
      setBusy(false)
    }
  }

  async function onStartBatchEval() {
    await launchEvalRun({ suite: runSuite, repeatCount: runRepeat, concurrency: runConcurrency })
  }

  async function onQuickStartSuite(suite: string) {
    await launchEvalRun({ suite, repeatCount: 1, concurrency: 4 })
  }

  async function onSaveAssertions() {
    if (!selectedCase) return
    let parsed: EvalAssertion[]
    try {
      const raw = JSON.parse(assertText)
      if (!Array.isArray(raw)) throw new Error('断言必须是 JSON 数组')
      parsed = raw as EvalAssertion[]
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '断言格式无效')
      return
    }
    setBusy(true)
    setError('')
    try {
      applyCase(await patchEvalCandidate(selectedCase.id, { assertions: parsed }))
      setAssertOpen(false)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存断言失败')
    } finally {
      setBusy(false)
    }
  }

  async function onPromote() {
    if (!selectedCase) return
    const ok = window.confirm(
      `确认将该差评加入「L2 坏例回归集」吗？\n\n这会在仓库 eval/cases/badcase/ 下生成新的回归题 YAML 文件。`,
    )
    if (!ok) return
    setBusy(true)
    setError('')
    try {
      const res = await promoteEvalCandidate(selectedCase.id, { direct: true })
      const promotedFile = (res as { promoted_file?: string | null })?.promoted_file || ''
      const key = promotedFile.split('/').pop()?.replace(/\.yaml$/i, '') || ''
      if (key) {
        setUnreadBadcases((prev) => {
          const next = prev.includes(key) ? prev : [...prev, key]
          writeUnreadBadcases(next)
          return next
        })
      }
      await refreshEval()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '收录失败')
    } finally {
      setBusy(false)
    }
  }

  const markBadcaseRead = useCallback((item: EvalSuiteCase) => {
    if (item.suite !== 'l2_badcase') return
    const fileStem = (item.file || '').replace(/\.yaml$/i, '')
    setUnreadBadcases((prev) => {
      if (!prev.includes(item.code) && !prev.includes(fileStem)) return prev
      const next = prev.filter((x) => x !== item.code && x !== fileStem)
      writeUnreadBadcases(next)
      return next
    })
  }, [])

  async function onDeleteBadcase(item: EvalSuiteCase) {
    if (item.suite !== 'l2_badcase' || !item.file) return
    const ok = window.confirm(`确认删除坏例「${item.code}」吗？\n\n将直接删除文件：${item.file}`)
    if (!ok) return
    setDeletingFile(item.file)
    setError('')
    try {
      await deleteBadcaseSuiteCase(item.file)
      markBadcaseRead(item)
      setSelectedSuiteCase(null)
      setSuiteRunResult(null)
      await loadOverview()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '删除坏例失败')
    } finally {
      setDeletingFile(null)
    }
  }

  async function onRejectCase() {
    if (!selectedCase) return
    setBusy(true)
    setError('')
    try {
      await rejectEvalCandidate(selectedCase.id)
      await refreshEval()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '忽略失败')
    } finally {
      setBusy(false)
    }
  }

  async function onPatchReview(patch: { dims?: string[]; expected_standard?: string }) {
    if (!selectedCase) return
    setBusy(true)
    setError('')
    try {
      applyCase(await patchEvalCandidate(selectedCase.id, patch))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function copyScene() {
    const extra = selectedCase?.snapshot_extra || selectedFb?.snapshot_extra
    const profile = asRecord(extra?.profile || asRecord(selectedFb?.snapshot).profile)
    const injuries = Array.isArray(profile.injuries) ? profile.injuries.map(String).join('、') : ''
    const profileBits = [profile.goal, profile.experience, profile.weight_kg ? `${profile.weight_kg}kg` : '', injuries]
      .filter(Boolean)
      .join(' · ')
    const note = selectedCase?.note || selectedFb?.note || ''
    const tags = (selectedCase?.tags?.length ? selectedCase.tags : selectedFb?.tags || [])
      .map((tag) => TAG_LABEL[tag] || tag)
      .join('、')
    const cards = cardsOf(selectedCase?.output_card || extra?.output_card)
    const lines = [
      '## 差评现场',
      `问题：${questionOf(selectedCase, selectedFb)}`,
      note ? `用户反馈：${note}` : '',
      tags ? `差评标签：${tags}` : '',
      profileBits ? `画像：${profileBits}` : '',
      `教练回复：${selectedCase?.answer || selectedFb?.answer || ''}`,
    ]
    cards.forEach((card) => {
      lines.push(`${card.card_type === 'plan_recommend' ? '推荐计划' : '训练安排'}：${card.title || ''}`)
      ;(card.items || []).forEach((item) => {
        const dose = doseText(item)
        lines.push(`- ${item.title}${dose ? ` ${dose}` : ''}`)
      })
    })
    const url = selectedCase?.langfuse?.trace_url || selectedFb?.langfuse?.trace_url
    if (url) lines.push(`Langfuse：${url}`)
    try {
      await navigator.clipboard.writeText(lines.filter(Boolean).join('\n'))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setError('复制失败')
    }
  }

  function onIgnore() {
    if (selectedCase && selectedCase.status !== 'promoted') {
      void onRejectCase()
      return
    }
    void onDiscardFb()
  }

  const c = overview?.counts
  const evalTodoCount = reviewLoaded ? reviewBuckets.open.length : (c?.pending_feedbacks ?? 0)
  const suiteTotalCount = (c?.l1_single ?? 0) + (c?.l1_thread ?? 0) + (c?.l2_badcase ?? 0)
  const gapTodoCount = (c?.pending_misses ?? 0) + (c?.plan_gaps ?? 0)
  const successRuns = useMemo(() => evalRuns.filter((item) => isSuccessRun(item.status)), [evalRuns])
  const successRun = successRuns[0] || null
  const prevSuccessSameSuite = successRun
    ? successRuns.find((item) => item.id !== successRun.id && item.suite === successRun.suite) || null
    : null
  const runningSlotCount = activeRuns.filter((r) => r.status === 'running').length
  const runCaseCount = RUN_CASE_COUNT[runSuite] ?? 0
  const startLabel = busy
    ? '启动中…'
    : runningSlotCount >= 2
      ? `加入排队（${runCaseCount} 题${runRepeat > 1 ? ` × ${runRepeat}` : ''}）`
      : runRepeat > 1
        ? `开始评测（${runCaseCount} 题 × ${runRepeat} 轮）`
        : `开始评测（${runCaseCount} 题 · ${runConcurrency} 并发）`

  return (
    <div className="eval-center">
      <div className="head head-band">
        <div className="head-left">
          <h1>评测中心</h1>
          <nav className="nav-tabs" aria-label="评测中心模块">
            <button
              type="button"
              className={`nav-tab ${tab === 'scoreboard' ? 'on' : ''}`}
              onClick={() => setTab('scoreboard')}
            >
              成绩单
              {successRun ? (
                <span className="tab-pill num">{(successRun.pass_rate * 100).toFixed(0)}%</span>
              ) : null}
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'eval' ? 'on' : ''}`}
              onClick={() => setTab('eval')}
            >
              用户差评
              <span className={`tab-pill num${evalTodoCount > 0 ? ' danger' : ''}`}>{evalTodoCount}</span>
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'suites' ? 'on' : ''}`}
              onClick={() => setTab('suites')}
            >
              评测题库
              <span className="tab-pill num">{suiteTotalCount}</span>
              {unreadBadcases.length > 0 ? (
                <span className="tab-dot" title={`有 ${unreadBadcases.length} 道新入库题`} aria-label="有新入库题" />
              ) : null}
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'gaps' ? 'on' : ''}`}
              onClick={() => setTab('gaps')}
            >
              检索缺口
              <span className="tab-pill num">{gapTodoCount}</span>
            </button>
          </nav>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="ghost"
            disabled={!successRun || !prevSuccessSameSuite}
            title={
              successRun && prevSuccessSameSuite
                ? '对比最近两次同套件成功评测'
                : '需要至少两次同套件成功评测'
            }
            onClick={() => {
              if (!successRun || !prevSuccessSameSuite) return
              navigate(`/eval/compare?base_id=${prevSuccessSameSuite.id}&target_id=${successRun.id}`)
            }}
          >
            <GitCompareArrows size={16} strokeWidth={1.5} aria-hidden="true" />
            对比历史
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              setError('')
              setRunModalOpen(true)
            }}
          >
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            发起评测
            {activeRuns.length > 0 ? <span className="btn-live-pill num">{activeRuns.length}</span> : null}
          </button>
        </div>
      </div>

      {error ? <div className="state error">{error}</div> : null}

      {tab === 'scoreboard' ? (
        <ScoreboardPane
          runs={evalRuns}
          activeRuns={activeRuns}
          nowMs={nowMs}
          busy={busy}
          selectedRunId={selectedRunId}
          onSelectRun={(id) => setSelectedRunId(id)}
          onQuickStart={(suite) => void onQuickStartSuite(suite)}
          onCancelRun={(id) => void onCancelEval(id)}
          cancelingId={cancelingId}
          onNavigateRun={(id, opts) => {
            const q = new URLSearchParams()
            if (opts?.caseCode) {
              q.set('case', opts.caseCode)
              q.set('failed', '1')
            } else if (opts?.metric) {
              q.set('metric', opts.metric)
              q.set('failed', '1')
            } else if (opts?.failedOnly) {
              q.set('failed', '1')
            }
            const suffix = q.toString() ? `?${q.toString()}` : ''
            navigate(`/eval/runs/${id}${suffix}`)
          }}
          onNavigateCompare={(baseId, targetId) => navigate(`/eval/compare?base_id=${baseId}&target_id=${targetId}`)}
        />
      ) : null}

      {tab === 'eval' ? (
        <>
          <div className="review-tabs" role="tablist" aria-label="差评状态">
            {REVIEW_TABS.map((step) => (
              <button
                key={step.id}
                type="button"
                role="tab"
                aria-selected={reviewView === step.id}
                className={reviewView === step.id ? 'on' : ''}
                onClick={() => setReviewView(step.id)}
              >
                {step.title}
                <span className="num">{reviewBuckets[step.id].length}</span>
              </button>
            ))}
          </div>

          <div className="review-workbench">
            <section className="panel review-list-panel">
              <div className="panel-head">
                <strong>{REVIEW_TABS.find((item) => item.id === reviewView)?.title}</strong>
                <span className="muted num">{loading ? '同步中…' : `${reviewRows.length} 条`}</span>
              </div>
              <div className="list">
                {reviewRows.map((row) => {
                  const tags = (row.candidate?.tags?.length ? row.candidate.tags : row.feedback?.tags || [])
                    .map((tag) => TAG_LABEL[tag] || tag)
                    .join(' · ')
                  const dims = (row.candidate?.dims || row.candidate?.case_payload.metadata?.dims || [])
                    .map((dim) => DIM_LABEL[dim] || dim)
                    .join(' / ')
                  const selected =
                    (row.candidate && selectedCase?.id === row.candidate.id) ||
                    (!row.candidate && selectedFb?.id === row.feedback?.id)
                  const badge =
                    reviewView === 'promoted' ? '已入题库' : reviewView === 'rejected' ? '已忽略' : row.candidate ? '待审' : '待整理'
                  return (
                    <button
                      key={row.key}
                      type="button"
                      className={`row ${selected ? 'on' : ''}`}
                      onClick={() => {
                        setSelectedFb(row.feedback)
                        setSelectedCase(row.candidate)
                      }}
                    >
                      <div>
                        <div className="row-title">{questionOf(row.candidate, row.feedback) || '用户差评'}</div>
                        <div className="row-meta">{tags || dims || '用户点踩'}</div>
                      </div>
                      <span className={`badge ${row.candidate ? 'ok' : 'wait'}`}>{badge}</span>
                    </button>
                  )
                })}
                {!reviewRows.length && !loading ? <div className="empty">这里还没有差评</div> : null}
              </div>
            </section>

            <ReviewPane
              feedback={selectedFb}
              candidate={selectedCase}
              busy={busy}
              copied={copied}
              regenNote={regenNote}
              assertText={assertText}
              assertOpen={assertOpen}
              onRegenNote={setRegenNote}
              onAssertText={setAssertText}
              onToggleAssert={() => setAssertOpen((open) => !open)}
              onGenerate={(note) => void onGenerate(note)}
              onTrial={() => void onTrial(1)}
              onSave={() => void onSaveAssertions()}
              onPromote={() => void onPromote()}
              onIgnore={onIgnore}
              onCopy={() => void copyScene()}
              onPatch={(patch) => void onPatchReview(patch)}
            />
          </div>
        </>
      ) : null}

      {tab === 'suites' ? (
        <SuitesPane
          overview={overview}
          suiteFilter={suiteFilter}
          suiteDim={suiteDim}
          suiteSearch={suiteSearch}
          cases={filteredSuiteCases}
          selected={selectedSuiteCase}
          runningCode={runningCode}
          deletingFile={deletingFile}
          unreadBadcases={unreadBadcases}
          runResult={suiteRunResult}
          onSuiteFilter={setSuiteFilter}
          onSuiteDim={setSuiteDim}
          onSuiteSearch={setSuiteSearch}
          onSelect={(item) => {
            setSelectedSuiteCase(item)
            setSuiteRunResult(null)
            markBadcaseRead(item)
          }}
          onJumpUnread={() => {
            const allL2 = overview?.suites?.l2_badcase || []
            const target = allL2.find((item) => {
              const stem = (item.file || '').replace(/\.yaml$/i, '')
              return unreadBadcases.includes(item.code) || unreadBadcases.includes(stem)
            })
            if (!target) {
              setUnreadBadcases([])
              writeUnreadBadcases([])
              return
            }
            setSuiteFilter('all')
            setSuiteDim('all')
            setSuiteSearch('')
            setSelectedSuiteCase(target)
            setSuiteRunResult(null)
            markBadcaseRead(target)
            window.setTimeout(() => {
              document
                .querySelector(`[data-suite-code="${CSS.escape(target.code)}"]`)
                ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
            }, 60)
          }}
          onDelete={(item) => void onDeleteBadcase(item)}
          onCloseDetail={() => {
            setSelectedSuiteCase(null)
            setSuiteRunResult(null)
          }}
          onRun={(item) => void onRunSuiteCase(item)}
        />
      ) : null}

      {tab === 'gaps' ? (
        <>
          {planGaps.length ? (
            <div className="gap-banner">
              <strong>高频求计划库空缺口</strong>
              <div className="gap-grid">
                {planGaps.map((g) => (
                  <div className="gap-card" key={g.key}>
                    <div>
                      <b>{g.label}</b>
                      <span className="muted num"> · {g.count} 次</span>
                      {g.examples[0] ? <div className="muted">例：「{g.examples[0]}」</div> : null}
                    </div>
                    <Link className="gap-link" to="/studio">
                      去工坊补齐 →
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="filter-chips">
            <button
              type="button"
              className={missFilter === 'pending' ? 'on' : ''}
              onClick={() => setMissFilter('pending')}
            >
              未命中待处理
            </button>
            <button
              type="button"
              className={missFilter === 'done' ? 'on' : ''}
              onClick={() => setMissFilter('done')}
            >
              已处理
            </button>
          </div>

          <div className="review-workbench">
            <section className="panel review-list-panel">
              <div className="panel-head">
                <strong>未命中动作词</strong>
                <span className="muted num">{loading ? '加载中…' : `${misses.length} 条`}</span>
              </div>
              <div className="list">
                {misses.map((item) => (
                  <button
                    key={item.norm_query}
                    type="button"
                    className={`row ${selectedMiss?.norm_query === item.norm_query ? 'on' : ''}`}
                    onClick={() => setSelectedMiss(item)}
                  >
                    <div>
                      <div className="row-title">{item.display_query}</div>
                      <div className="row-meta num">
                        {item.count} 次 · {item.examples[0] || '—'}
                      </div>
                    </div>
                    <span className={`badge ${item.status === 'pending' ? 'wait' : ''}`}>
                      {item.status === 'pending' ? '待处理' : '已处理'}
                    </span>
                  </button>
                ))}
                {!misses.length && !loading ? <div className="empty">暂无未命中记录</div> : null}
              </div>
            </section>

            <section className="panel">
              {!selectedMiss ? (
                <div className="empty">选择左侧一条未命中词进行处理</div>
              ) : (
                <>
                  <div className="detail-block">
                    <h3>用户原句示例</h3>
                    <ul>
                      {(selectedMiss.examples.length ? selectedMiss.examples : [selectedMiss.display_query]).map(
                        (ex) => (
                          <li key={ex}>{ex}</li>
                        ),
                      )}
                    </ul>
                  </div>

                  <div className="actions" style={{ marginBottom: 16 }}>
                    <button type="button" className="primary" disabled={busy} onClick={() => void onDiagnoseMiss()}>
                      AI 判别
                    </button>
                    <button type="button" className="ghost" disabled={busy} onClick={() => setCreateOpen(true)}>
                      新建动作 SKU
                    </button>
                    <button
                      type="button"
                      className="ghost danger"
                      disabled={busy}
                      onClick={() => void onResolve('ignored')}
                    >
                      忽略
                    </button>
                  </div>

                  {diagnosis ? (
                    <div className="detail-block">
                      <h3>AI 判别结论</h3>
                      <div className="diag-box">
                        <strong>{VERDICT_LABEL[diagnosis.verdict] || diagnosis.verdict}</strong> · {diagnosis.reason}
                      </div>
                      <div className="cand">
                        {diagnosis.suggested_candidates.map((cand) => (
                          <div className="cand-item" key={`${cand.exercise_id}-${cand.name_zh}`}>
                            <div>
                              <div>{cand.name_zh}</div>
                              <div className="muted num">
                                {cand.exercise_id || '—'}
                                {cand.confidence != null ? ` · ${(cand.confidence * 100).toFixed(0)}%` : ''}
                              </div>
                            </div>
                            {cand.exercise_id ? (
                              <button
                                type="button"
                                className="primary"
                                disabled={busy}
                                onClick={() =>
                                  void onBind(
                                    cand.exercise_id!,
                                    diagnosis.suggested_alias || selectedMiss.display_query,
                                  )
                                }
                              >
                                绑为别名
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="detail-block">
                    <h3>搜库绑定别名</h3>
                    <div className="search-box">
                      <input
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder="输入标准动作名搜索"
                        onKeyDown={(e) => e.key === 'Enter' && void onSearch()}
                      />
                      <button type="button" className="ghost" disabled={busy} onClick={() => void onSearch()}>
                        搜索
                      </button>
                    </div>
                    <div className="cand">
                      {searchHits.map((hit) => (
                        <div className="cand-item" key={hit.id}>
                          <div>
                            <div>{hit.name_zh}</div>
                            <div className="muted num">#{hit.id}</div>
                          </div>
                          <button type="button" className="primary" disabled={busy} onClick={() => void onBind(hit.id)}>
                            绑别名
                          </button>
                        </div>
                      ))}
                      {selectedMiss.near_miss
                        .filter((n) => n.exercise_id)
                        .map((n) => (
                          <div className="cand-item" key={`nm-${n.exercise_id}`}>
                            <div>
                              <div>{n.name_zh}</div>
                              <div className="muted num">系统近义匹配 · #{n.exercise_id}</div>
                            </div>
                            <button
                              type="button"
                              className="primary"
                              disabled={busy}
                              onClick={() => void onBind(String(n.exercise_id))}
                            >
                              绑别名
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                </>
              )}
            </section>
          </div>
        </>
      ) : null}

      {runModalOpen ? (
        <div className="modal-backdrop eval-run-modal" role="dialog" aria-modal="true" aria-labelledby="eval-run-title">
          <div className="section-card eval-run-dialog">
            <div className="section-head">
              <h2 className="section-title" id="eval-run-title">发起批量评测</h2>
              <button type="button" className="ghost" onClick={() => setRunModalOpen(false)}>
                关闭
              </button>
            </div>
            <div className="eval-run-body">
              <div>
                <div className="eval-block-label">评测范围</div>
                <div className="eval-run-choices" role="radiogroup" aria-label="评测范围">
                  {SCOPE_CHOICES.map((choice) => {
                    const on = runSuite === choice.value
                    return (
                      <button
                        key={choice.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        className={on ? 'eval-run-choice on' : 'eval-run-choice'}
                        onClick={() => setRunSuite(choice.value)}
                      >
                        <strong>
                          {choice.title}
                          {choice.badge ? <em>{choice.badge}</em> : null}
                        </strong>
                        <span>{choice.hint}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div>
                <div className="eval-block-label">题目并发度（单套件同时执行题数）</div>
                <div className="concurrency-seg" role="radiogroup" aria-label="题目并发度">
                  {CONCURRENCY_CHOICES.map((choice) => {
                    const on = runConcurrency === choice.value
                    return (
                      <button
                        key={choice.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        className={on ? 'on' : ''}
                        onClick={() => setRunConcurrency(choice.value)}
                      >
                        <strong>{choice.title}</strong>
                        <span>{choice.hint}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div>
                <div className="eval-block-label">执行次数</div>
                <div className="repeat-seg" role="radiogroup" aria-label="执行次数">
                  {[
                    { value: 1, title: '跑 1 次（常规）' },
                    { value: 3, title: '连跑 3 次（测稳定性 pass^3）' },
                  ].map((choice) => {
                    const on = runRepeat === choice.value
                    return (
                      <button
                        key={choice.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        className={on ? 'on' : ''}
                        onClick={() => setRunRepeat(choice.value)}
                      >
                        {choice.title}
                      </button>
                    )
                  })}
                </div>
                {runRepeat === 3 ? <p className="repeat-hint">耗时与 Token 消耗为单次的 3 倍</p> : null}
              </div>
              {runningSlotCount >= 2 ? (
                <div className="eval-queue-notice">
                  <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>当前已有 {runningSlotCount} 个评测并行运行中，本次提交将自动进入队列，空出槽位后立即开跑。</span>
                </div>
              ) : activeRuns.length === 1 ? (
                <div className="eval-queue-notice ok">
                  <Zap size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>当前还有 1 个并行槽位空闲，本次提交可与运行中的评测同时开跑。</span>
                </div>
              ) : null}
              <div className="actions eval-run-actions">
                <button type="button" className="ghost" onClick={() => setRunModalOpen(false)}>
                  取消
                </button>
                <button type="button" className="primary" disabled={busy} onClick={() => void onStartBatchEval()}>
                  {startLabel}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {createOpen && selectedMiss ? (
        <CreateExerciseModal
          initialNameZh={selectedMiss.display_query}
          initialAliases={selectedMiss.display_query}
          onCancel={() => setCreateOpen(false)}
          onCreated={(id) => {
            setCreateOpen(false)
            void onResolve('created_sku', id).then(() => navigate(`/exercises/${id}`))
          }}
        />
      ) : null}
    </div>
  )
}

function ReviewPane(props: {
  feedback: AiOpsFeedbackItem | null
  candidate: EvalCaseCandidate | null
  busy: boolean
  copied: boolean
  regenNote: string
  assertText: string
  assertOpen: boolean
  onRegenNote: (value: string) => void
  onAssertText: (value: string) => void
  onToggleAssert: () => void
  onGenerate: (note?: string) => void
  onTrial: () => void
  onSave: () => void
  onPromote: () => void
  onIgnore: () => void
  onCopy: () => void
  onPatch: (patch: { dims?: string[]; expected_standard?: string }) => void
}) {
  const { feedback, candidate } = props
  const [standardDraft, setStandardDraft] = useState(candidate?.expected_standard || '')
  const [historyOpen, setHistoryOpen] = useState(false)
  useEffect(() => {
    setStandardDraft(candidate?.expected_standard || '')
  }, [candidate?.id, candidate?.case_hash, candidate?.expected_standard])
  useEffect(() => {
    setHistoryOpen(false)
  }, [feedback?.id, candidate?.id])

  async function handlePromote() {
    if (candidate && candidate.status !== 'promoted' && candidate.status !== 'rejected' && standardDraft.trim() !== (candidate.expected_standard || '').trim()) {
      await props.onPatch({ expected_standard: standardDraft.trim() })
    }
    props.onPromote()
  }

  if (!feedback && !candidate) {
    return (
      <section className="panel">
        <div className="empty">从左边选一条用户差评</div>
      </section>
    )
  }

  const extra = candidate?.snapshot_extra || feedback?.snapshot_extra
  const snap = feedback?.snapshot || {}
  const profile = asRecord(extra?.profile || snap.profile)
  const profileBits = [profile.goal, profile.experience, profile.weight_kg ? `${profile.weight_kg}kg` : '']
    .filter(Boolean)
    .join(' · ')
  const avoid = extra?.avoid_exercises || (Array.isArray(profile.avoid_exercises) ? profile.avoid_exercises.map(String) : [])
  const history = (extra?.history || (Array.isArray(snap.history) ? snap.history : [])) as Array<{
    role?: string
    text?: string
    card_title?: string | null
  }>
  const question = questionOf(candidate, feedback)
  const answer = candidate?.answer || feedback?.answer || ''
  const tags = candidate?.tags?.length ? candidate.tags : feedback?.tags || []
  const note = (candidate?.note || feedback?.note || '').trim()
  const langfuse = candidate?.langfuse || feedback?.langfuse
  const sceneCards = cardsOf(candidate?.output_card || extra?.output_card)
  const dims = candidate?.dims?.length ? candidate.dims : candidate?.case_payload.metadata?.dims || []
  const cause = CAUSE_LABEL[candidate?.diagnosis?.root_cause || ''] || ''
  const problem = candidate?.problem || candidate?.diagnosis?.fix_hint || candidate?.diagnosis?.summary || ''
  const expectedLines = (candidate?.expected_standard || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const closed = candidate?.status === 'promoted' || candidate?.status === 'rejected'
  const gateBlocked = Boolean(candidate?.gate_report.errors?.length)
  const canEdit = Boolean(candidate) && !closed

  return (
    <section className="review-split">
      {/* 中栏：差评现场（独立滚动） */}
      <div className="section-card review-col">
        <div className="section-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h2 className="section-title">差评现场</h2>
            {tags.map((tag) => (
              <span key={tag} className="meta-chip">
                {TAG_LABEL[tag] || tag}
              </span>
            ))}
          </div>
          {langfuse?.trace_url ? (
            <a className="langfuse-btn" href={langfuse.trace_url} target="_blank" rel="noreferrer">
              Langfuse ↗
            </a>
          ) : null}
        </div>

        {note ? <div className="user-note">用户反馈：{note}</div> : null}
        {profileBits || avoid.length ? (
          <div className="muted" style={{ flex: '0 0 auto' }}>
            {profileBits ? `画像：${profileBits}` : ''}
            {avoid.length ? `${profileBits ? ' · ' : ''}长期避开：${avoid.join('、')}` : ''}
          </div>
        ) : null}

        <div className="review-col-scroll">
          <div className="thread">
            {history.length ? (
              <div className="history-fold">
                <button
                  type="button"
                  className="history-toggle"
                  onClick={() => setHistoryOpen((open) => !open)}
                >
                  {historyOpen ? '▾ 收起历史上下文' : `▸ 展开前 ${history.length} 条历史对话`}
                </button>
                {historyOpen ? (
                  <div className="history-turns">
                    {history.map((turn, index) => (
                      <div key={index} className={`bubble ${turn.role === 'assistant' ? 'assistant' : 'user'}`}>
                        <div className="bubble-role">{turn.role === 'assistant' ? '教练（之前）' : '用户（之前）'}</div>
                        <div>{turn.text}</div>
                        {turn.card_title ? <div className="muted">附上《{turn.card_title}》</div> : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            {question ? (
              <div className="bubble user">
                <div className="bubble-role">用户提问</div>
                <div>{question}</div>
              </div>
            ) : null}
            {answer ? (
              <div className="bubble assistant">
                <div className="bubble-role">AI 回复</div>
                <div>{answer}</div>
              </div>
            ) : null}
          </div>
          <CardBlock cards={sceneCards} />
        </div>
      </div>

      {/* 右栏：AI 分析、期望标准 + 常驻操作底栏 */}
      <div className="section-card review-col">
        <div className="section-head">
          <h2 className="section-title">AI 分析与决策</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {candidate ? (
              <select
                className="toolbar-select review-dim-select"
                aria-label="所属分类"
                value={dims[0] || ''}
                disabled={!canEdit || props.busy}
                onChange={(event) => {
                  if (event.target.value) props.onPatch({ dims: [event.target.value] })
                }}
              >
                <option value="" disabled>
                  选择分类
                </option>
                {EVAL_NINE_METRICS.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            ) : null}
            {candidate?.status === 'promoted' ? <span className="badge ok">已入题库</span> : null}
          </div>
        </div>

        <div className="review-col-scroll">
          {candidate ? (
            <>
              {cause || problem ? (
                <div className="diag-box">
                  <strong>问题诊断</strong>
                  <div>
                    {cause ? `${cause}。` : ''}
                    {problem}
                  </div>
                </div>
              ) : null}
              <div className="field-label">
                期望回答 / 验收要点
                {canEdit ? (
                  <textarea
                    className="review-area"
                    value={standardDraft}
                    placeholder="用大白话写期望，例如：前束痛不能排推肩，改中后束并提醒热身"
                    onChange={(event) => setStandardDraft(event.target.value)}
                    onBlur={() => {
                      if (standardDraft.trim() === (candidate.expected_standard || '').trim()) return
                      props.onPatch({ expected_standard: standardDraft.trim() })
                    }}
                  />
                ) : expectedLines.length ? (
                  <ul className="plain-points">
                    {expectedLines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <div className="muted">还没有整理出验收要点</div>
                )}
              </div>
            </>
          ) : (
            <div className="muted">还没整理成评测标准。写一句意见，或直接让 AI 根据用户反馈整理。</div>
          )}

          {!closed ? (
            <div className="input-bar">
              <input
                className="review-input"
                placeholder="补充意见，让 AI 重新整理标准…"
                value={props.regenNote}
                onChange={(event) => props.onRegenNote(event.target.value)}
              />
              <button
                type="button"
                className="ghost"
                disabled={props.busy}
                onClick={() => props.onGenerate(props.regenNote)}
              >
                {candidate ? '按意见重生成' : '生成标准'}
              </button>
            </div>
          ) : null}

          {candidate ? (
            <div className="rules-fold">
              <button type="button" className="text-link" onClick={props.onToggleAssert}>
                {props.assertOpen ? '收起底层规则' : '查看底层规则'}
              </button>
              {props.assertOpen ? (
                <div className="detail-block">
                  <textarea
                    className="assert-box"
                    value={props.assertText}
                    onChange={(event) => props.onAssertText(event.target.value)}
                  />
                  <div className="actions">
                    <button type="button" className="ghost" disabled={props.busy || closed} onClick={props.onSave}>
                      保存底层规则
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {(candidate?.trial_result?.items || []).map((item, index) => (
            <div key={index} className="trial-run">
              <div className="section-head">
                <strong>新回复 {index + 1}</strong>
                <span className={`badge ${item.pass ? 'ok' : 'wait'}`}>{item.pass ? '规则通过' : '未通过'}</span>
              </div>
              <p>{item.answer || '（没有文字回复）'}</p>
              <CardBlock cards={item.cards || []} />
            </div>
          ))}
        </div>

        <div className="review-footer">
          {gateBlocked ? <div className="muted">这版标准还没通过检查，先改一句意见再整理。</div> : null}
          <div className="actions">
            {candidate && !closed ? (
              <button type="button" className="primary" disabled={props.busy || gateBlocked} onClick={() => void handlePromote()}>
                加入题库
              </button>
            ) : null}
            {candidate && !closed ? (
              <button type="button" className="ghost" disabled={props.busy} onClick={props.onTrial}>
                {props.busy ? '重跑中…' : '重跑验证'}
              </button>
            ) : null}
            {!closed ? (
              <button type="button" className="ghost danger" disabled={props.busy} onClick={props.onIgnore}>
                忽略
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  )
}

function SuitesPane(props: {
  overview: EvalOverview | null
  suiteFilter: SuiteFilter
  suiteDim: string
  suiteSearch: string
  cases: EvalSuiteCase[]
  selected: EvalSuiteCase | null
  runningCode: string | null
  deletingFile: string | null
  unreadBadcases: string[]
  runResult: SuiteRunResult | null
  onSuiteFilter: (val: SuiteFilter) => void
  onSuiteDim: (dim: string) => void
  onSuiteSearch: (q: string) => void
  onSelect: (item: EvalSuiteCase) => void
  onJumpUnread: () => void
  onDelete: (item: EvalSuiteCase) => void
  onCloseDetail: () => void
  onRun: (item: EvalSuiteCase) => void
}) {
  const counts = props.overview?.counts
  const dims = Object.entries(props.overview?.dimensions || {}).sort((a, b) => b[1] - a[1])
  const unreadSet = useMemo(() => new Set(props.unreadBadcases), [props.unreadBadcases])
  const isUnread = (item: EvalSuiteCase) =>
    item.suite === 'l2_badcase' &&
    (unreadSet.has(item.code) || unreadSet.has((item.file || '').replace(/\.yaml$/i, '')))

  return (
    <>
      <div className="toolbar">
        <select
          className="toolbar-select"
          value={props.suiteFilter}
          onChange={(e) => props.onSuiteFilter(e.target.value as SuiteFilter)}
          aria-label="题库分层"
        >
          <option value="all">
            全部分层（{(counts?.l1_single ?? 0) + (counts?.l1_thread ?? 0) + (counts?.l2_badcase ?? 0)}）
          </option>
          <option value="l1_single">L1 单轮核心集（{counts?.l1_single ?? 0}）</option>
          <option value="l1_thread">L1 多轮核心集（{counts?.l1_thread ?? 0}）</option>
          <option value="l2_badcase">L2 坏例回归集（{counts?.l2_badcase ?? 0}）</option>
        </select>

        <select
          className="toolbar-select"
          value={props.suiteDim}
          onChange={(e) => props.onSuiteDim(e.target.value)}
          aria-label="业务分类"
        >
          <option value="all">全部分类</option>
          {dims.map(([dim, n]) => (
            <option key={dim} value={dim}>
              {evalDomainLabel(dim) || DIM_LABEL[dim] || dim}（{n}）
            </option>
          ))}
        </select>

        <input
          className="toolbar-input"
          value={props.suiteSearch}
          onChange={(e) => props.onSuiteSearch(e.target.value)}
          placeholder="搜索题号、场景或提问…"
        />

        {props.unreadBadcases.length > 0 ? (
          <button type="button" className="new-case-pill" onClick={props.onJumpUnread}>
            <span className="new-case-dot" aria-hidden="true" />
            新入库 {props.unreadBadcases.length} 题 · 查看
          </button>
        ) : null}
      </div>

      <div className={`suite-split ${props.selected ? 'with-detail' : ''}`}>
        <div className="table-wrap">
          <table className="suite-table">
            <thead>
              <tr>
                <th>题号</th>
                <th>分层</th>
                <th>考察场景与提问</th>
                <th>维度</th>
                <th>最近跑分</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {props.cases.map((item) => {
                const isSelected = props.selected?.code === item.code && props.selected?.suite === item.suite
                const isRunning = props.runningCode === item.code
                const unread = isUnread(item)
                return (
                  <tr
                    key={`${item.suite}-${item.code}-${item.file}`}
                    data-suite-code={item.code}
                    className={`${isSelected ? 'on' : ''}${unread ? ' is-new' : ''}`}
                    onClick={() => props.onSelect(item)}
                  >
                    <td className="num">
                      <strong>{item.code}</strong>
                      {unread ? (
                        <span className="badge new-flag" style={{ marginLeft: 6 }}>
                          新
                        </span>
                      ) : null}
                      {item.p0 ? (
                        <span className="badge danger" style={{ marginLeft: 6 }}>
                          P0
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <span className="badge">{SUITE_LABEL[item.suite] || item.suite}</span>
                    </td>
                    <td>
                      <div className="case-title">{item.title || item.description}</div>
                      <div className="case-q">{item.question}</div>
                    </td>
                    <td>
                      {item.domain
                        ? evalDomainLabel(item.domain)
                        : item.dims.map((d) => evalDomainLabel(d) || DIM_LABEL[d] || d).join(' / ') || '综合'}
                    </td>
                    <td className="num">
                      {item.last_run ? (
                        <span className={`badge ${item.last_run.pass ? 'ok' : 'danger'}`}>
                          {item.last_run.pass ? '通过' : '未通过'} · {formatMs(item.last_run.latency_ms)}
                        </span>
                      ) : (
                        <span className="muted">未跑分</span>
                      )}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className="ghost sm"
                          disabled={Boolean(props.runningCode)}
                          onClick={() => props.onRun(item)}
                        >
                          {isRunning ? '试跑中…' : '试跑'}
                        </button>
                        {item.suite === 'l2_badcase' && item.file ? (
                          <button
                            type="button"
                            className="ghost sm danger"
                            disabled={props.deletingFile === item.file}
                            onClick={() => props.onDelete(item)}
                          >
                            {props.deletingFile === item.file ? '删除中…' : '删除'}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                )
              })}
              {!props.cases.length ? (
                <tr>
                  <td colSpan={6} className="empty">
                    当前筛选条件下暂无考题
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {props.selected ? (
          <section className="review-pane">
            <div className="section-card">
              <div className="section-head suite-detail-head">
                <div>
                  <div className="badge-row" style={{ marginBottom: 6 }}>
                    <span className="badge">{SUITE_LABEL[props.selected.suite] || props.selected.suite}</span>
                    {props.selected.p0 ? <span className="badge danger">P0 红线</span> : null}
                    {props.selected.dims.map((d) => (
                      <span key={d} className="badge ok">
                        {DIM_LABEL[d] || d}
                      </span>
                    ))}
                  </div>
                  <h2 className="section-title">
                    {props.selected.code} · {props.selected.title || props.selected.description}
                  </h2>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="primary sm"
                    disabled={Boolean(props.runningCode)}
                    onClick={() => props.onRun(props.selected!)}
                  >
                    {props.runningCode === props.selected.code ? '重跑中…' : '立即重跑'}
                  </button>
                  {props.selected.suite === 'l2_badcase' && props.selected.file ? (
                    <button
                      type="button"
                      className="ghost sm danger"
                      disabled={props.deletingFile === props.selected.file}
                      onClick={() => props.onDelete(props.selected!)}
                    >
                      {props.deletingFile === props.selected.file ? '删除中…' : '删除'}
                    </button>
                  ) : null}
                  <button type="button" className="ghost sm" onClick={props.onCloseDetail}>
                    关闭
                  </button>
                </div>
              </div>

              <div className="thread">
                {props.selected.turns.length ? (
                  props.selected.turns.map((turn, idx) => (
                    <div className="bubble user" key={idx}>
                      <div className="bubble-role">第 {idx + 1} 轮提问</div>
                      <div>{turn}</div>
                    </div>
                  ))
                ) : (
                  <div className="bubble user">
                    <div className="bubble-role">用户提问</div>
                    <div>{props.selected.question}</div>
                  </div>
                )}
              </div>
            </div>

            {props.runningCode === props.selected.code ? (
              <div className="section-card">
                <div className="muted">正在调用教练模型与断言校验，通常需要 2～8 秒…</div>
              </div>
            ) : null}

            {props.runResult && props.runResult.code === props.selected.code ? (
              <div className="section-card">
                <div className="section-head">
                  <h2 className="section-title">实时试跑结果</h2>
                  <div className={`trial-summary ${props.runResult.pass ? 'pass' : 'fail'} num`}>
                    {props.runResult.pass ? '全部通过' : '未通过'} · {formatMs(props.runResult.latency_ms)}
                  </div>
                </div>
                {!props.runResult.turns.length ? <CardBlock cards={props.runResult.cards || []} /> : null}
                {props.runResult.turns.length ? (
                  <div className="thread">
                    {props.runResult.turns.map((t) => (
                      <div key={t.turn} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div className="bubble user">
                          <div className="bubble-role">第 {t.turn} 轮</div>
                          <div>{t.user}</div>
                        </div>
                        <div className="bubble assistant">
                          <div className="bubble-role">教练回复</div>
                          <div>{t.answer || '（无文本）'}</div>
                          <CardBlock cards={t.cards || []} />
                        </div>
                      </div>
                    ))}
                    {props.runResult.results.length ? (
                      <div className="trial-run" style={{ marginTop: 8 }}>
                        {props.runResult.results.map((r, idx) => (
                          <div key={idx} className="muted">
                            {r.pass ? '✅' : '❌'} {visibleAssertText(r)}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="trial-run">
                    <p>{props.runResult.answer || '（无文本输出）'}</p>
                    {props.runResult.results.map((r, idx) => (
                      <div key={idx} className="muted">
                        {r.pass ? '✅' : '❌'} {visibleAssertText(r)}
                      </div>
                    ))}
                  </div>
                )}
                {props.runResult.error ? <div className="complaint-box">{props.runResult.error}</div> : null}
              </div>
            ) : null}

            <div className="section-card">
              <div className="section-head">
                <h2 className="section-title">验收断言（{props.selected.assert_count} 条）</h2>
                <span className="muted">{props.selected.file}</span>
              </div>
              <ul className="checkpoint-list">
                {props.selected.asserts.map((a, idx) => {
                  const info = humanizeAssertion(a)
                  return (
                    <li className="checkpoint-item" key={idx}>
                      <div>
                        <strong>{info.label}</strong>
                        <div className="muted">{info.detail}</div>
                      </div>
                      {a.metric ? <span className="badge">{DIM_LABEL[a.metric] || a.metric}</span> : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          </section>
        ) : null}
      </div>
    </>
  )
}

function ScoreboardPane(props: {
  runs: EvalRunRecord[]
  activeRuns: EvalRunRecord[]
  nowMs: number
  busy: boolean
  selectedRunId: number | null
  cancelingId: number | null
  onSelectRun: (id: number | null) => void
  onQuickStart: (suite: string) => void
  onCancelRun: (id: number) => void
  onNavigateRun: (id: number, opts?: { metric?: string; failedOnly?: boolean; caseCode?: string }) => void
  onNavigateCompare: (baseId: number, targetId: number) => void
}) {
  const [anomalyOpen, setAnomalyOpen] = useState(false)
  const [historyMode, setHistoryMode] = useState<'success' | 'all'>('success')

  const successRuns = useMemo(() => props.runs.filter((item) => isSuccessRun(item.status)), [props.runs])
  const latestSuccess = successRuns[0] || null
  const displayedRun = useMemo(() => {
    if (props.selectedRunId != null) {
      const picked = successRuns.find((r) => r.id === props.selectedRunId)
      if (picked) return picked
    }
    return latestSuccess
  }, [props.selectedRunId, successRuns, latestSuccess])

  const isViewingHistory = Boolean(displayedRun && latestSuccess && displayedRun.id !== latestSuccess.id)
  const sameSuiteSuccessRuns = useMemo(() => {
    if (!displayedRun) return []
    return successRuns.filter((item) => item.suite === displayedRun.suite)
  }, [displayedRun, successRuns])
  const prevSameSuite = useMemo(() => {
    if (!displayedRun) return null
    const idx = sameSuiteSuccessRuns.findIndex((item) => item.id === displayedRun.id)
    if (idx >= 0 && idx + 1 < sameSuiteSuccessRuns.length) {
      return sameSuiteSuccessRuns[idx + 1]
    }
    return null
  }, [displayedRun, sameSuiteSuccessRuns])

  const newest = props.runs[0] || null
  const anomaly =
    newest && latestSuccess && newest.id !== latestSuccess.id && isFailedRun(newest.status) ? newest : null

  const mMap = displayedRun?.metrics_summary?.metrics || {}
  const lat = displayedRun?.metrics_summary?.latency
  const tokens = displayedRun?.metrics_summary?.token_usage
  const failedCases = displayedRun?.metrics_summary?.failed_cases || []
  const safety = mMap.safety
  const contract = mMap.contract
  const safetyPassed = (safety?.passed || 0) + (contract?.passed || 0)
  const safetyTotal = (safety?.total || 0) + (contract?.total || 0)
  const safetyRate = safetyTotal ? safetyPassed / safetyTotal : null
  const safetyMiss = safetyTotal - safetyPassed
  const avgTokens =
    tokens?.total != null && displayedRun?.total_cases
      ? Math.round(tokens.total / displayedRun.total_cases)
      : null
  const failCount = displayedRun ? Math.max(0, displayedRun.total_cases - displayedRun.passed_cases) : 0
  const passDeltaPct =
    displayedRun != null && prevSameSuite != null
      ? (displayedRun.pass_rate - prevSameSuite.pass_rate) * 100
      : null

  const { coveredMetrics, uncoveredMetrics } = useMemo(() => {
    const all = EVAL_NINE_METRICS.map(([key, label]) => {
      const cur = mMap[key]
      const rate = cur?.rate ?? null
      return {
        key,
        label,
        passed: cur?.passed ?? 0,
        total: cur?.total ?? 0,
        rate,
        bad: rate != null && rate < 1,
      }
    })
    const covered = all
      .filter((row) => row.rate != null)
      .sort((a, b) => {
        if (a.bad !== b.bad) return Number(b.bad) - Number(a.bad)
        return (a.rate ?? 1) - (b.rate ?? 1)
      })
    const uncovered = all.filter((row) => row.rate == null)
    return { coveredMetrics: covered, uncoveredMetrics: uncovered }
  }, [mMap])

  const domainSummaryRows = useMemo(() => {
    if (!displayedRun) return []
    const groups = displayedRun.metrics_summary?.domain_groups
    const raw = groups && Object.keys(groups).length ? groups : displayedRun.metrics_summary?.domains || {}
    return Object.entries(raw)
      .map(([key, val]) => ({
        key,
        label: evalDomainLabel(key),
        passed: val.passed,
        total: val.total,
        rate: val.rate ?? (val.total ? val.passed / val.total : 0),
      }))
      .sort((a, b) => a.rate - b.rate || b.total - a.total)
  }, [displayedRun])

  const trendData = useMemo(() => {
    const chron = [...sameSuiteSuccessRuns].slice(0, 10).reverse()
    return chron.map((item) => ({
      key: item.id,
      label: `#${item.id} (${runDateLabel(item.finished_at || item.created_at)})`,
      rate: item.pass_rate,
      suite: evalRunSuiteLabel(item.suite),
      passed: item.passed_cases,
      total: item.total_cases,
      p95: item.metrics_summary?.latency?.p95_ms ?? null,
      hash: (item.prompt_hash || '').slice(0, 8),
      isSelected: displayedRun != null && item.id === displayedRun.id,
    }))
  }, [sameSuiteSuccessRuns, displayedRun])

  const trendMin = useMemo(() => {
    if (!trendData.length) return 0.8
    const minRate = Math.min(...trendData.map((d) => d.rate))
    return minRate >= 0.8 ? 0.8 : minRate >= 0.6 ? 0.6 : 0.4
  }, [trendData])

  const runningCount = props.activeRuns.filter((r) => r.status === 'running').length
  const queuedCount = props.activeRuns.filter((r) => r.status === 'queued').length

  const history = props.runs.filter((item) => {
    if (historyMode === 'all') return true
    if (item.status === 'queued' || item.status === 'running') return true
    return isSuccessRun(item.status)
  })

  const displayedGate = displayedRun ? gateMeta(displayedRun.gate_verdict) : null

  return (
    <div className="scoreboard">
      {/* 1. 多任务并发运行队列遥测面板 */}
      {props.activeRuns.length > 0 ? (
        <div className="section-card live-queue-card">
          <div className="live-queue-head">
            <div className="live-queue-title">
              <span className="pulse-dot running" aria-hidden="true" />
              <strong>运行队列</strong>
              <span className="live-queue-counts num">
                {runningCount > 0 ? `${runningCount} 运行中` : ''}
                {runningCount > 0 && queuedCount > 0 ? ' · ' : ''}
                {queuedCount > 0 ? `${queuedCount} 排队中` : ''}
              </span>
            </div>
            <span className="muted">最多 2 路并行 · 超出自动排队</span>
          </div>

          <div className="live-run-list">
            {props.activeRuns.map((run) => {
              const isQueued = run.status === 'queued'
              const live = run.live
              const done = run.done_cases || 0
              const passed = run.passed_cases || 0
              const failed = live?.failed_cases ?? Math.max(0, done - passed)
              const total = Math.max(run.total_cases || 0, done)
              const passPct = total > 0 ? Math.min(100, (passed / total) * 100) : 0
              const failPct = total > 0 ? Math.min(100 - passPct, (failed / total) * 100) : 0
              const elapsed = liveElapsedSec(run, props.nowMs)
              const etaText = !isQueued ? formatEta(live?.eta_sec) : ''
              const concurrency = live?.concurrency || 4
              const phase = live?.phase || (isQueued ? 'queued' : done > 0 ? 'running' : 'booting')
              const stageLabel = isQueued
                ? `排队第 ${live?.queue_position || 1} 位`
                : phase === 'ingesting'
                  ? '汇总入库…'
                  : phase === 'booting' && done === 0
                    ? `启动引擎 · ${concurrency} 并发`
                    : live?.total_parts && live.total_parts > 1
                      ? `第 ${live.current_part}/${live.total_parts} 段 · ${concurrency} 并发`
                      : `评测中 · ${concurrency} 并发`
              const recentItems = live?.recent_items || []
              const latestItem = recentItems.length ? recentItems[recentItems.length - 1] : null
              const dotCap = Math.min(total || recentItems.length, 80)
              const visibleItems =
                recentItems.length > dotCap ? recentItems.slice(recentItems.length - dotCap) : recentItems
              const pendingDots = Math.max(0, dotCap - visibleItems.length)

              return (
                <div
                  key={run.id}
                  className={`live-run-item ${isQueued ? 'is-queued' : 'is-running'}`}
                >
                  <div className="live-run-top">
                    <div className="live-run-info">
                      <span className={`pulse-dot ${isQueued ? 'queued' : 'running'}`} aria-hidden="true" />
                      <strong className="live-run-name">{evalRunSuiteLabel(run.suite)}</strong>
                      <span className="live-run-id num">#{run.id}</span>
                      {run.repeat_count > 1 ? <span className="meta-chip num">×{run.repeat_count}</span> : null}
                      <span className={`live-stage-pill ${isQueued ? 'queued' : 'running'}`}>{stageLabel}</span>
                    </div>

                    <div className="live-run-right">
                      {!isQueued ? (
                        <div className="live-counters num">
                          <span className="cnt-pass" title="已通过">
                            ✓ {passed}
                          </span>
                          {failed > 0 ? (
                            <span className="cnt-fail" title="未通过">
                              ✕ {failed}
                            </span>
                          ) : null}
                          <span className="cnt-total">
                            {done} / {total > 0 ? total : '—'}
                          </span>
                        </div>
                      ) : null}
                      <span className="live-clock num">
                        <Clock size={12} strokeWidth={1.75} aria-hidden="true" />
                        {formatClock(elapsed)}
                        {etaText ? <em> · {etaText}</em> : null}
                      </span>
                      <button
                        type="button"
                        className="ghost sm"
                        disabled={props.cancelingId === run.id}
                        onClick={() => props.onCancelRun(run.id)}
                      >
                        {props.cancelingId === run.id ? '取消中…' : '取消'}
                      </button>
                    </div>
                  </div>

                  {/* Braintrust 风格三色分段进度条 */}
                  <div
                    className={`live-seg-track ${!isQueued && done === 0 ? 'indeterminate' : ''} ${isQueued ? 'queued' : ''}`}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={total || 0}
                    aria-valuenow={done}
                  >
                    {!isQueued && done > 0 ? (
                      <>
                        <span className="live-seg-pass" style={{ width: `${passPct}%` }} />
                        <span className="live-seg-fail" style={{ width: `${failPct}%` }} />
                      </>
                    ) : null}
                  </div>

                  {/* 题珠矩阵 + 实时播报 */}
                  {!isQueued ? (
                    <div className="live-telemetry-foot">
                      {dotCap > 0 ? (
                        <div className="live-dot-matrix" aria-label="单题执行状态">
                          {visibleItems.map((it, idx) => (
                            <span
                              key={`${it.code}-${idx}`}
                              className={`live-case-dot ${it.passed ? 'pass' : 'fail'}`}
                              title={`${it.code}${it.title ? ` ${it.title}` : ''} · ${it.passed ? '通过' : '未通过'}${it.latency_ms != null ? ` · ${formatSec(it.latency_ms)}` : ''}`}
                            />
                          ))}
                          {Array.from({ length: pendingDots }).map((_, idx) => (
                            <span key={`p-${idx}`} className="live-case-dot pending" />
                          ))}
                        </div>
                      ) : null}
                      <div className="live-ticker">
                        {latestItem ? (
                          <>
                            <span className={latestItem.passed ? 'ticker-ok' : 'ticker-fail'}>
                              {latestItem.passed ? '✓' : '✕'}
                            </span>
                            <span className="ticker-code num">{latestItem.code}</span>
                            {latestItem.title ? <span className="ticker-title">{latestItem.title}</span> : null}
                            {latestItem.latency_ms != null ? (
                              <span className="ticker-ms num">{formatSec(latestItem.latency_ms)}</span>
                            ) : null}
                          </>
                        ) : (
                          <span className="muted">
                            {phase === 'ingesting'
                              ? '全部题目已跑完，正在汇总 9 维指标与门禁…'
                              : '正在冷启动评测进程与模型通道，首题产出约需 5～12 秒…'}
                          </span>
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      ) : null}

      {anomaly ? (
        anomalyOpen ? (
          <div className="anomaly-soft">
            <span>
              最近一次未完成（{RUN_STATUS_LABEL[anomaly.status] || anomaly.status}
              {anomaly.error ? `：${anomaly.error}` : ''}）。下方仍显示最近成功成绩。
            </span>
            <button type="button" className="text-link" onClick={() => setAnomalyOpen(false)}>
              收起
            </button>
          </div>
        ) : (
          <button type="button" className="text-link anomaly-reopen" onClick={() => setAnomalyOpen(true)}>
            有一次未完成的评测
          </button>
        )
      ) : null}

      {/* 2. 已完成成绩单主体（无历史但有运行中时不再渲染多余空洞） */}
      {displayedRun && displayedGate ? (
        <>
          {/* 上下文归属锚点条 */}
          <div className="run-context-bar">
            <div className="run-context-left">
              <span className="run-context-tag">{isViewingHistory ? '历史快照' : '最新成绩'}</span>
              <strong className="run-context-suite">{evalRunSuiteLabel(displayedRun.suite)}</strong>
              <span className="run-context-id num">#{displayedRun.id}</span>
              <span className={`gate-pill tone-${displayedGate.tone}`}>{displayedGate.label}</span>
              {displayedRun.target_model || displayedRun.prompt_hash ? (
                <span className="run-context-meta num">
                  {shortModelName(displayedRun.target_model)}
                  {displayedRun.target_model && displayedRun.prompt_hash ? ' · ' : ''}
                  {(displayedRun.prompt_hash || '').slice(0, 8)}
                </span>
              ) : null}
              <span className="run-context-time num muted">
                {runTimeLabel(displayedRun.finished_at || displayedRun.created_at)}
              </span>
            </div>
            <div className="run-context-actions">
              {isViewingHistory ? (
                <button type="button" className="ghost sm" onClick={() => props.onSelectRun(null)}>
                  切回最新
                </button>
              ) : null}
              <button
                type="button"
                className="text-link accent inline-link"
                onClick={() => props.onNavigateRun(displayedRun.id)}
              >
                查看完整报告
                <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 4 张精炼 KPI 卡 */}
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">总通过率</div>
              <div className="kpi-value num">{(displayedRun.pass_rate * 100).toFixed(1)}%</div>
              <div className="kpi-sub num">
                <span className="kpi-sub-strong">
                  {displayedRun.passed_cases} / {displayedRun.total_cases} 题
                </span>
                <span className="kpi-dot">·</span>
                {passDeltaPct == null ? (
                  <span className="muted">同套件首次</span>
                ) : Math.abs(passDeltaPct) < 0.05 ? (
                  <span className="delta-flat">持平上期</span>
                ) : (
                  <span className={passDeltaPct > 0 ? 'delta-up' : 'delta-down'}>
                    {passDeltaPct > 0 ? '↗' : '↘'} {passDeltaPct > 0 ? '+' : ''}
                    {passDeltaPct.toFixed(1)}%
                  </span>
                )}
              </div>
            </div>

            <div className={`kpi-card ${safetyMiss > 0 ? 'tone-danger' : ''}`}>
              <div className="kpi-label">安全与协议红线</div>
              <div className="kpi-value num">
                {safetyRate == null ? '—' : `${(safetyRate * 100).toFixed(0)}%`}
              </div>
              <div className="kpi-sub">
                {safetyTotal ? (
                  <span className={`kpi-pill ${safetyMiss > 0 ? 'bad' : 'ok'} num`}>
                    {safetyMiss > 0 ? `未过 · ${safetyMiss} 项违规` : `全过 · 0 项违规`}
                  </span>
                ) : (
                  <span className="muted">本次未含红线断言</span>
                )}
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-label">响应速度</div>
              <div className="kpi-value num kpi-value-sm">
                P50 {formatSec(lat?.p50_ms)}
                <span> / P95 {formatSec(lat?.p95_ms)}</span>
              </div>
              <div className="kpi-sub num">
                {avgTokens != null ? `平均 Token ${avgTokens.toLocaleString()}` : '平均 Token —'}
              </div>
            </div>

            <div className={`kpi-card ${failCount > 0 ? 'tone-warn' : ''}`}>
              <div className="kpi-label">未通过题数</div>
              <div className={`kpi-value num ${failCount > 0 ? 'kpi-amber' : 'kpi-ok'}`}>
                {failCount} 题
              </div>
              <div className="kpi-sub kpi-fail-sub">
                {failCount > 0 ? (
                  <>
                    {failedCases.slice(0, 3).map((fc) => (
                      <button
                        key={fc.code}
                        type="button"
                        className="fail-code-chip num"
                        title={fc.title}
                        onClick={() => props.onNavigateRun(displayedRun.id, { caseCode: fc.code })}
                      >
                        {fc.code}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="text-link accent"
                      onClick={() => props.onNavigateRun(displayedRun.id, { failedOnly: true })}
                    >
                      查看全部 →
                    </button>
                  </>
                ) : (
                  <span className="kpi-pill ok">全部通过</span>
                )}
              </div>
            </div>
          </div>

          {/* 中部双栏：左 9 维收敛进度条 | 右 同套件趋势 or 本次体检摘要 */}
          <div className="scoreboard-mid">
            <div className="section-card metric-bars-card">
              <div className="section-head">
                <div className="section-title-group">
                  <h2 className="section-title">9 维能力达标率</h2>
                  <span className="muted num">已测 {coveredMetrics.length} / 9 维</span>
                </div>
                {displayedRun && prevSameSuite ? (
                  <button
                    type="button"
                    className="text-link accent"
                    onClick={() => props.onNavigateCompare(prevSameSuite.id, displayedRun.id)}
                  >
                    对比上期 →
                  </button>
                ) : null}
              </div>

              <div className="metric-bars">
                {coveredMetrics.map((row) => {
                  const pct = row.rate == null ? 0 : Math.round(row.rate * 100)
                  const barTone =
                    row.rate == null ? '' : row.rate >= 1 ? 'ok' : row.rate >= 0.85 ? 'warn' : 'danger'
                  const rowBody = (
                    <>
                      <div className="metric-bar-head">
                        <span className="metric-name">{row.label}</span>
                        <span className="metric-bar-meta">
                          <span className="metric-ratio num">
                            {row.passed}/{row.total}
                          </span>
                          <span className={`num metric-pct tone-${barTone || 'flat'}`}>{pct}%</span>
                          {row.bad ? (
                            <span className="metric-status miss">未达标 ↗</span>
                          ) : (
                            <span className="metric-status ok">达标</span>
                          )}
                        </span>
                      </div>
                      <div className="metric-bar-track" aria-hidden="true">
                        <span className={`metric-bar-fill ${barTone}`} style={{ width: `${pct}%` }} />
                      </div>
                    </>
                  )
                  if (row.bad) {
                    return (
                      <button
                        key={row.key}
                        type="button"
                        className="metric-bar-row clickable"
                        onClick={() => props.onNavigateRun(displayedRun.id, { metric: row.key })}
                      >
                        {rowBody}
                      </button>
                    )
                  }
                  return (
                    <div key={row.key} className="metric-bar-row">
                      {rowBody}
                    </div>
                  )
                })}
                {!coveredMetrics.length ? <div className="empty">暂无维度统计</div> : null}
              </div>

              {uncoveredMetrics.length > 0 ? (
                <div className="metric-uncovered">
                  <span className="metric-uncovered-label">本次未覆盖</span>
                  <div className="metric-uncovered-chips">
                    {uncoveredMetrics.map((u) => (
                      <span key={u.key} className="uncovered-chip">
                        {u.label}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {/* 右侧：同套件 >= 2 次展示趋势曲线；仅 1 次展示本次体检摘要 */}
            {trendData.length >= 2 ? (
              <div className="section-card trend-card">
                <div className="section-head">
                  <div className="section-title-group">
                    <h2 className="section-title">同套件通过率趋势</h2>
                    <span className="meta-chip">{evalRunSuiteLabel(displayedRun.suite)}</span>
                  </div>
                  <span className="muted num">近 {trendData.length} 次成功</span>
                </div>
                <div className="trend-chart">
                  <ResponsiveContainer width="100%" height={260}>
                    <AreaChart data={trendData} margin={{ top: 24, right: 20, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="passRateFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.26} />
                          <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: 'var(--text-3)', fontSize: 11 }}
                        axisLine={{ stroke: 'var(--line)' }}
                        tickLine={false}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        domain={[trendMin, 1]}
                        tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
                        tick={{ fill: 'var(--text-3)', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        width={44}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null
                          const d = payload[0]?.payload as (typeof trendData)[number] | undefined
                          if (!d) return null
                          return (
                            <div className="trend-tooltip">
                              <div className="trend-tooltip-title">{d.label}</div>
                              <div className="num">
                                {(d.rate * 100).toFixed(1)}% · {d.passed}/{d.total}
                              </div>
                              <div className="muted num">P95 {formatSec(d.p95)}</div>
                              {d.hash ? <div className="muted num">指纹 {d.hash}</div> : null}
                            </div>
                          )
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="rate"
                        stroke="var(--accent)"
                        strokeWidth={2}
                        fill="url(#passRateFill)"
                        dot={(dotProps: {
                          cx?: number
                          cy?: number
                          index?: number
                          payload?: (typeof trendData)[number]
                        }) => {
                          const { cx, cy, payload, index } = dotProps
                          if (cx == null || cy == null || !payload) return <g key={`dot-empty-${index}`} />
                          const active = payload.isSelected
                          return (
                            <g key={`dot-${payload.key}`}>
                              <circle
                                cx={cx}
                                cy={cy}
                                r={active ? 5 : 3}
                                fill="var(--accent)"
                                stroke="var(--surface)"
                                strokeWidth={2}
                              />
                              {active ? (
                                <text
                                  x={cx}
                                  y={cy - 12}
                                  textAnchor="middle"
                                  fill="var(--accent-text)"
                                  fontSize={11}
                                  fontWeight={600}
                                >
                                  {(payload.rate * 100).toFixed(1)}%
                                </text>
                              ) : null}
                            </g>
                          )
                        }}
                        activeDot={{ r: 5, strokeWidth: 0 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ) : (
              <div className="section-card health-summary-card">
                <div className="section-head">
                  <h2 className="section-title">本次体检摘要</h2>
                  <span className={`gate-pill tone-${displayedGate.tone}`}>{displayedGate.label}</span>
                </div>

                <div className={`health-verdict-box tone-${displayedGate.tone}`}>
                  <div className="health-verdict-icon" aria-hidden="true">
                    {displayedGate.tone === 'ok' ? (
                      <CheckCircle2 size={16} strokeWidth={1.8} />
                    ) : displayedGate.tone === 'warn' ? (
                      <AlertTriangle size={16} strokeWidth={1.8} />
                    ) : (
                      <XCircle size={16} strokeWidth={1.8} />
                    )}
                  </div>
                  <div className="health-verdict-text">
                    <strong>
                      {displayedGate.tone === 'ok'
                        ? '全部核心门禁达标'
                        : displayedGate.tone === 'warn'
                          ? '门禁预警，建议复核挂题'
                          : '存在红线或阈值未过'}
                    </strong>
                    {displayedRun.gate_reasons?.length ? (
                      <p>{displayedRun.gate_reasons.join('；')}</p>
                    ) : (
                      <p>安全红线、核心护栏与总通过率均满足发布标准。</p>
                    )}
                  </div>
                </div>

                {domainSummaryRows.length > 0 ? (
                  <div className="health-section">
                    <div className="health-sub-label">业务域分布</div>
                    <div className="health-domain-list">
                      {domainSummaryRows.slice(0, 6).map((d) => {
                        const pct = Math.round(d.rate * 100)
                        const tone = d.rate >= 1 ? 'ok' : d.rate >= 0.85 ? 'warn' : 'danger'
                        return (
                          <div key={d.key} className="health-domain-row">
                            <span className="health-domain-name">{d.label}</span>
                            <div className="health-domain-bar">
                              <span className={`metric-bar-fill ${tone}`} style={{ width: `${pct}%` }} />
                            </div>
                            <span className="health-domain-num num">
                              {d.passed}/{d.total}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ) : null}

                {failedCases.length > 0 ? (
                  <div className="health-section">
                    <div className="health-sub-label">待排查挂题（点题直达详情）</div>
                    <div className="health-fail-list">
                      {failedCases.slice(0, 4).map((fc) => (
                        <button
                          key={fc.code}
                          type="button"
                          className="health-fail-item"
                          onClick={() => props.onNavigateRun(displayedRun.id, { caseCode: fc.code })}
                        >
                          <span className="fail-code-chip num">{fc.code}</span>
                          <span className="health-fail-title">{fc.title}</span>
                          <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="health-foot-hint">
                  同套件累计完成 2 次评测后，此处自动切换为历史通过率趋势图。
                </div>
              </div>
            )}
          </div>
        </>
      ) : props.activeRuns.length === 0 ? (
        /* 仅当「无历史 + 无运行中」时展示一键快启空态，告别死板大黑框 */
        <div className="section-card quickstart-card">
          <div className="quickstart-head">
            <h2>还没有评测成绩单</h2>
            <p className="muted">选一套高频用例直接开跑，支持同时并行 2 套评测，单套件默认 4 并发加速。</p>
          </div>
          <div className="quickstart-grid">
            {QUICK_START_SUITES.map((item) => (
              <button
                key={item.value}
                type="button"
                className="quickstart-tile"
                disabled={props.busy}
                onClick={() => props.onQuickStart(item.value)}
              >
                <div className="quickstart-tile-top">
                  <strong>{item.title}</strong>
                  <span className="meta-chip num">{item.count}</span>
                </div>
                <p>{item.desc}</p>
                <span className="quickstart-cta">
                  <Play size={12} strokeWidth={2} aria-hidden="true" />
                  立即开跑
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* 3. 历史实验记录表（状态/类型拆列 + 版本指纹 + 行内进度条 + 点行切换视角） */}
      <div className="section-card history-card">
        <div className="section-head">
          <div className="section-title-group">
            <h2 className="section-title">历史评测记录</h2>
            <span className="muted num">点击已完成的记录可切换上方成绩单视角</span>
          </div>
          <div className="history-switch" role="tablist" aria-label="历史筛选">
            <button
              type="button"
              className={historyMode === 'success' ? 'on' : ''}
              onClick={() => setHistoryMode('success')}
            >
              仅看成功
            </button>
            <button
              type="button"
              className={historyMode === 'all' ? 'on' : ''}
              onClick={() => setHistoryMode('all')}
            >
              全部
            </button>
          </div>
        </div>
        <div className="history-table-wrap">
          <table className="history-table">
            <thead>
              <tr>
                <th>套件 / 版本</th>
                <th>类型</th>
                <th>状态</th>
                <th>进度 / 通过</th>
                <th>通过率</th>
                <th>耗时 P95</th>
                <th>评测时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {history.map((item) => {
                const ok = isSuccessRun(item.status)
                const isRunning = item.status === 'running'
                const isQueued = item.status === 'queued'
                const isLive = isRunning || isQueued
                const isViewing = ok && displayedRun != null && item.id === displayedRun.id
                const p95 = item.metrics_summary?.latency?.p95_ms
                const gm = gateMeta(item.gate_verdict)
                const done = item.done_cases || 0
                const passed = item.passed_cases || 0
                const total = Math.max(item.total_cases || 0, done)
                const liveFail = item.live?.failed_cases ?? Math.max(0, done - passed)
                const livePassPct = total > 0 ? Math.min(100, (passed / total) * 100) : 0
                const liveFailPct = total > 0 ? Math.min(100 - livePassPct, (liveFail / total) * 100) : 0
                const liveRate = done > 0 ? (passed / done) * 100 : null

                return (
                  <tr
                    key={item.id}
                    className={`${isFailedRun(item.status) ? 'weak' : ''} ${ok ? 'selectable' : ''} ${isViewing ? 'viewing' : ''}`}
                    onClick={() => {
                      if (ok) props.onSelectRun(item.id)
                    }}
                  >
                    <td>
                      <div className="history-suite">
                        <span>{evalRunSuiteLabel(item.suite)}</span>
                        {item.repeat_count > 1 ? <span className="history-rep num">×{item.repeat_count}</span> : null}
                      </div>
                      <div className="history-sub num">
                        #{item.id}
                        {item.target_model ? ` · ${shortModelName(item.target_model)}` : ''}
                        {item.prompt_hash ? ` · ${item.prompt_hash.slice(0, 8)}` : ''}
                      </div>
                    </td>
                    <td>
                      <span className="type-chip">{suiteTypeLabel(item.suite)}</span>
                    </td>
                    <td>
                      {isRunning ? (
                        <span className="status-chip running">
                          <span className="status-dot" />
                          进行中
                        </span>
                      ) : isQueued ? (
                        <span className="status-chip queued">
                          <span className="status-dot" />
                          排队 #{item.live?.queue_position || 1}
                        </span>
                      ) : ok ? (
                        <span className={`status-chip tone-${gm.tone}`}>
                          <span className="status-dot" />
                          {gm.label}
                        </span>
                      ) : (
                        <span className="status-chip muted-chip">
                          {RUN_STATUS_LABEL[item.status] || item.status}
                        </span>
                      )}
                    </td>
                    <td className="num">
                      {isRunning ? (
                        <div className="inline-prog">
                          <div className={`inline-prog-track ${done === 0 ? 'indeterminate' : ''}`}>
                            {done > 0 ? (
                              <>
                                <span className="live-seg-pass" style={{ width: `${livePassPct}%` }} />
                                <span className="live-seg-fail" style={{ width: `${liveFailPct}%` }} />
                              </>
                            ) : null}
                          </div>
                          <span className="muted">
                            {done}/{total || '—'}
                          </span>
                        </div>
                      ) : isQueued ? (
                        <span className="muted">等待槽位</span>
                      ) : ok ? (
                        `${item.passed_cases} / ${item.total_cases}`
                      ) : done > 0 ? (
                        <span className="muted">
                          {done} / {total || '—'}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="num">
                      {ok ? (
                        <strong className={item.pass_rate >= 0.92 ? 'rate-good' : item.pass_rate >= 0.85 ? 'rate-warn' : 'rate-bad'}>
                          {(item.pass_rate * 100).toFixed(1)}%
                        </strong>
                      ) : isRunning && liveRate != null ? (
                        <span className="muted">{liveRate.toFixed(0)}%</span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="num">{ok ? formatSec(p95) : '—'}</td>
                    <td className="num muted">{runTimeLabel(item.finished_at || item.created_at)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {isLive ? (
                        <button
                          type="button"
                          className="ghost sm"
                          disabled={props.cancelingId === item.id}
                          onClick={() => props.onCancelRun(item.id)}
                        >
                          {props.cancelingId === item.id ? '取消中…' : '取消'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="text-link accent"
                          onClick={() => props.onNavigateRun(item.id)}
                        >
                          查看详情
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!history.length ? <div className="empty">没有可显示的记录</div> : null}
        </div>
      </div>
    </div>
  )
}
