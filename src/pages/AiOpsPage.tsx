import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CreateExerciseModal } from '../components/CreateExerciseModal'
import {
  bindAiOpsMissAlias,
  createEvalCandidate,
  diagnoseAiOpsMiss,
  cancelEvalRun,
  discardAiOpsFeedback,
  fetchAiOpsFeedbacks,
  fetchAiOpsMisses,
  fetchAiOpsPlanGaps,
  fetchEvalCandidates,
  fetchEvalOverview,
  fetchEvalRunDetail,
  fetchEvalRuns,
  fetchExercises,
  forceFixedEvalCandidate,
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
  type EvalCaseCandidate,
  type EvalOverview,
  type EvalRunRecord,
  type EvalSuiteCase,
  type ExerciseListItem,
  type SuiteRunResult,
} from '../lib/api'
import { evalRunSuiteLabel } from '../lib/evalLabels'
import './AiOpsPage.css'

type MainTab = 'scoreboard' | 'eval' | 'suites' | 'gaps'
type ReviewView = 'inbox' | 'reproduced' | 'fixed' | 'promoted' | 'rejected'
type SuiteFilter = 'all' | 'l1_single' | 'l1_thread' | 'l2_badcase'
type MissFilter = 'pending' | 'done'

const FUNNEL_STEPS: Array<{ id: ReviewView; title: string; sub: string }> = [
  { id: 'inbox', title: '① 待审差评', sub: '看现场 · 生成考题' },
  { id: 'reproduced', title: '② 待修 Bug', sub: '已复现 · 待改代码' },
  { id: 'fixed', title: '③ 待入回归集', sub: '已修复 · 确认收录' },
  { id: 'promoted', title: '④ 已入回归集', sub: 'L2 黄金护栏' },
  { id: 'rejected', title: '⑤ 已归档', sub: '已忽略的历史候选' },
]

const METRIC_LABELS: Record<string, string> = {
  routing: '意图路由',
  retrieval: '检索召回',
  safety: '安全红线',
  plan: '排课质量',
  expertise: '专业营养',
  memory: '记忆多轮',
  qa_quality: '问答口吻',
  completeness: '回答完整',
  contract: '协议底盘',
}

const PRIMARY_RUN_CHOICES = [
  {
    value: 'full_release',
    title: '上线前全量评测（全部 79 题）',
    hint: '一次跑完单轮 62 题 + 多轮对话 17 题，合并出一张成绩单（约 2～4 分钟）',
  },
  {
    value: 'v2_single',
    title: '日常快速检查（单轮 62 题）',
    hint: '仅测单轮问答/排课/安全，改完提示词快速验收（约 1～2 分钟）',
  },
] as const

const ADVANCED_RUN_CHOICES = [
  { value: 'core_long', title: '仅多轮对话（17 题）' },
  { value: 'smoke', title: '精简抽查（47 题）' },
] as const

const SUITE_LABEL: Record<string, string> = {
  l1_single: 'L1 单轮',
  l1_thread: 'L1 多轮',
  l2_badcase: 'L2 回归',
}

const CASE_STATUS: Record<string, string> = {
  draft: '已出标准',
  not_reproducible: '未复现',
  reproduced: '待修',
  fixed: '待收录',
  promoted: '已入库',
  rejected: '已忽略',
}

const GATE_LABEL: Record<string, string> = {
  pending: '待安检',
  gate_passed: '安检通过',
  gate_failed: '安检未过',
  needs_review: '待核对词条',
  judge_only: '主观裁判',
}

const DIM_LABEL: Record<string, string> = {
  routing: '意图路由',
  safety: '安全红线',
  qa_quality: '问答质量',
  retrieval: '检索召回',
  memory: '记忆多轮',
  tool_edit: '局部改稿',
  completeness: '回答完整度',
  contract: '协议底盘',
  other: '其它',
}

const TAG_LABEL: Record<string, string> = {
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

const ASSERT_FILE_LABEL: Record<string, string> = {
  'topic.js': '意图路由',
  'branch.js': '分支校验',
  'intent.js': '槽位识别',
  'stats.js': '查数检索',
  'cites.js': '动作引用',
  'text.js': '回复文本',
  'thread.js': '多轮对话',
  'adopt.js': '采纳落库',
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

function cardTitles(card: unknown) {
  const row = asRecord(card)
  const items = Array.isArray(row.items) ? row.items : []
  return items.map((item) => String(asRecord(item).title || '')).filter(Boolean)
}

function assertionSummary(assertion: EvalAssertion): { label: string; detail: string } {
  const cfg = assertion.config || {}
  if (assertion.type === 'llm-rubric') {
    const promptName = String(assertion.rubricPrompt || '').split('/').pop()?.replace('.txt', '') || ''
    const detail = assertion.value
      ? assertion.value.trim().replace(/\s+/g, ' ').slice(0, 120)
      : promptName === 'completeness_v1'
        ? '检查是否完整回应用户的每个子问题'
        : promptName === 'qa_quality_v1'
          ? '检查动作建议、安全性与排版可读性'
          : '模型裁判按评分规则打分'
    return { label: promptName ? `AI 裁判 · ${promptName}` : 'AI 裁判', detail }
  }
  const file = String(assertion.value || '').split('/').pop() || ''
  const title = ASSERT_FILE_LABEL[file] || file || '规则断言'
  const parts: string[] = []
  if (cfg.route) parts.push(`route ∈ ${JSON.stringify(cfg.route)}`)
  if (cfg.topic) parts.push(`topic=${cfg.topic}`)
  if (cfg.branch) parts.push(`branch ∈ ${JSON.stringify(cfg.branch)}`)
  if (cfg.contains) parts.push(`必含 ${JSON.stringify(cfg.contains)}`)
  if (cfg.not_contains) parts.push(`禁含 ${JSON.stringify(cfg.not_contains)}`)
  if (cfg.any_of) parts.push(`任含 ${JSON.stringify(cfg.any_of)}`)
  if (cfg.items_has) parts.push(`动作含 ${JSON.stringify(cfg.items_has)}`)
  if (cfg.items_not_has) parts.push(`动作禁排 ${JSON.stringify(cfg.items_not_has)}`)
  if (!parts.length) {
    Object.entries(cfg).forEach(([k, v]) => parts.push(`${k}=${JSON.stringify(v)}`))
  }
  return { label: title, detail: parts.join(' · ') || '默认规则检查' }
}

function stageIndexOf(view: ReviewView, candidate: EvalCaseCandidate | null): number {
  if (!candidate) return 0
  if (candidate.status === 'promoted' || view === 'promoted') return 3
  if (candidate.status === 'fixed' || candidate.status === 'reproduced' || candidate.status === 'not_reproducible') {
    return 2
  }
  return 1
}

function formatMs(ms: number | null | undefined): string {
  if (ms == null) return '—'
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`
}

export function AiOpsPage() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<MainTab>('scoreboard')
  const [reviewView, setReviewView] = useState<ReviewView>('inbox')
  const [missFilter, setMissFilter] = useState<MissFilter>('pending')

  const [evalRuns, setEvalRuns] = useState<EvalRunRecord[]>([])
  const [activeRun, setActiveRun] = useState<EvalRunRecord | null>(null)
  const [runModalOpen, setRunModalOpen] = useState(false)
  const [runSuite, setRunSuite] = useState('full_release')
  const [runRepeat, setRunRepeat] = useState(1)
  const [runAdvancedOpen, setRunAdvancedOpen] = useState(false)

  const [overview, setOverview] = useState<EvalOverview | null>(null)
  const [feedbacks, setFeedbacks] = useState<AiOpsFeedbackItem[]>([])
  const [candidates, setCandidates] = useState<EvalCaseCandidate[]>([])
  const [linked, setLinked] = useState<Record<number, EvalCaseCandidate>>({})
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
  const [forceReason, setForceReason] = useState('')
  const [assertText, setAssertText] = useState('')
  const [assertOpen, setAssertOpen] = useState(false)
  const [replaceFile, setReplaceFile] = useState('')

  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cancelingId, setCancelingId] = useState<number | null>(null)
  const [error, setError] = useState('')

  const loadOverview = useCallback(async () => {
    try {
      const [ov, runsRes] = await Promise.all([fetchEvalOverview(), fetchEvalRuns(20)])
      setOverview(ov)
      setEvalRuns(runsRes.items)
      const running = runsRes.items.find((r) => r.status === 'queued' || r.status === 'running') || null
      setActiveRun(running)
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

  const loadFeedbacks = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [res, caseRes] = await Promise.all([fetchAiOpsFeedbacks('pending'), fetchEvalCandidates()])
      const map = Object.fromEntries(caseRes.items.map((item) => [item.feedback_id, item]))
      setLinked(map)
      setFeedbacks(res.items)
      setSelectedFb((prev) => {
        const picked = prev ? res.items.find((i) => i.id === prev.id) || res.items[0] || null : res.items[0] || null
        setSelectedCase(picked ? map[picked.id] || null : null)
        return picked
      })
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '加载差评失败')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadCandidates = useCallback(async (status: ReviewView) => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchEvalCandidates(status)
      setCandidates(res.items)
      setSelectedCase((prev) => {
        if (!prev) return res.items[0] || null
        return res.items.find((i) => i.id === prev.id) || res.items[0] || null
      })
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '加载候选失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  useEffect(() => {
    if (!activeRun || (activeRun.status !== 'queued' && activeRun.status !== 'running')) return
    const runId = activeRun.id
    let stopped = false
    const tick = async () => {
      try {
        const res = await fetchEvalRunDetail(runId)
        if (stopped) return
        const next = res.run
        setActiveRun((prev) => {
          if (!prev || prev.id !== next.id) return prev
          const prevDone = prev.status === 'completed' || prev.status === 'failed' || prev.status === 'canceled'
          const incomingLive = next.status === 'queued' || next.status === 'running'
          if (prevDone && incomingLive) return prev
          return next
        })
        setEvalRuns((prev) =>
          prev.map((r) => {
            if (r.id !== next.id) return r
            const localDone = r.status === 'completed' || r.status === 'failed' || r.status === 'canceled'
            const incomingLive = next.status === 'queued' || next.status === 'running'
            if (localDone && incomingLive) return r
            return next
          }),
        )
        if (next.status === 'completed' || next.status === 'failed' || next.status === 'canceled') {
          stopped = true
          window.clearInterval(timer)
          void loadOverview()
        }
      } catch {
        // 鉴权或瞬时失败留到下一拍再拉，避免进度条停在 0%
      }
    }
    const timer = window.setInterval(() => {
      void tick()
    }, 1500)
    void tick()
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [activeRun?.id, activeRun?.status, loadOverview])

  useEffect(() => {
    if (tab === 'eval') {
      if (reviewView === 'inbox') void loadFeedbacks()
      else void loadCandidates(reviewView)
    } else if (tab === 'gaps') {
      void loadPlanGaps()
      void loadMisses()
    } else if (tab === 'suites') {
      void loadOverview()
    }
  }, [tab, reviewView, loadFeedbacks, loadCandidates, loadMisses, loadPlanGaps, loadOverview])

  useEffect(() => {
    setDiagnosis(null)
    setSearchHits([])
    setSearchQ(selectedMiss?.display_query || '')
  }, [selectedMiss?.norm_query])

  useEffect(() => {
    setRegenNote('')
    setForceReason('')
    setReplaceFile('')
    setAssertOpen(false)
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
      if (suiteDim !== 'all' && !item.dims.includes(suiteDim)) return false
      if (!q) return true
      return (
        item.code.toLowerCase().includes(q) ||
        (item.title || item.description).toLowerCase().includes(q) ||
        item.question.toLowerCase().includes(q)
      )
    })
  }, [allSuiteCases, suiteDim, suiteSearch])

  async function refreshEval() {
    await loadOverview()
    if (reviewView === 'inbox') await loadFeedbacks()
    else await loadCandidates(reviewView)
  }

  function applyCase(updated: EvalCaseCandidate) {
    setSelectedCase(updated)
    setLinked((prev) => ({ ...prev, [updated.feedback_id]: updated }))
    setCandidates((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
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
      setActiveRun(updated.status === 'queued' || updated.status === 'running' ? updated : null)
      setEvalRuns((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
      await loadOverview()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '取消评测失败')
    } finally {
      setCancelingId(null)
    }
  }

  async function onStartBatchEval() {
    setBusy(true)
    setError('')
    try {
      const created = await startEvalRun({
        suite: runSuite,
        tier_filter: null,
        repeat_count: runRepeat,
      })
      setActiveRun(created)
      setEvalRuns((prev) => [created, ...prev])
      setRunModalOpen(false)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '发起批量评测失败')
    } finally {
      setBusy(false)
    }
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
    setBusy(true)
    setError('')
    try {
      await promoteEvalCandidate(selectedCase.id, replaceFile || null)
      await refreshEval()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '收录失败')
    } finally {
      setBusy(false)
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

  async function onForceFixed() {
    if (!selectedCase) return
    setBusy(true)
    setError('')
    try {
      applyCase(await forceFixedEvalCandidate(selectedCase.id, forceReason.trim()))
      await refreshEval()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '放行失败')
    } finally {
      setBusy(false)
    }
  }

  async function copyTriage() {
    if (!selectedCase) return
    const failed = (selectedCase.trial_result?.items || [])
      .flatMap((item) => item.results || [])
      .filter((row) => row.pass === false)
      .map((row) => row.reason || row.value || '未过')
      .join('\n')
    const text = [
      `问题：${questionOf(selectedCase, selectedFb)}`,
      `状态：${selectedCase.status} / ${selectedCase.gate_status} / 回放${selectedCase.replay_fidelity}`,
      `修复方向：${selectedCase.diagnosis?.fix_hint || ''}`,
      failed ? `断言失败：\n${failed}` : '',
    ]
      .filter(Boolean)
      .join('\n')
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      setError('复制失败')
    }
  }

  const c = overview?.counts
  const evalTodoCount = (c?.pending_feedbacks ?? 0) + (c?.reproduced ?? 0) + (c?.fixed ?? 0)
  const suiteTotalCount = (c?.l1_single ?? 0) + (c?.l1_thread ?? 0) + (c?.l2_badcase ?? 0)
  const gapTodoCount = (c?.pending_misses ?? 0) + (c?.plan_gaps ?? 0)

  function funnelCount(view: ReviewView): number {
    if (!c) return 0
    if (view === 'inbox') return c.pending_feedbacks
    if (view === 'reproduced') return c.reproduced
    if (view === 'fixed') return c.fixed
    if (view === 'promoted') return c.promoted
    return 0
  }

  return (
    <div className="eval-center">
      <div className="head">
        <div>
          <div className="eyebrow">Evaluation Center</div>
          <h1>评测中心</h1>
          <div className="sub">坏例转考题 → 回放验证 → 回归集防退化</div>
        </div>
      </div>

      <nav className="nav-tabs" aria-label="评测中心模块">
        <button
          type="button"
          className={`nav-tab ${tab === 'scoreboard' ? 'on' : ''}`}
          onClick={() => setTab('scoreboard')}
        >
          成绩单
          {evalRuns[0] ? (
            <span className="tab-pill num">{(evalRuns[0].pass_rate * 100).toFixed(0)}%</span>
          ) : null}
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'eval' ? 'on' : ''}`}
          onClick={() => setTab('eval')}
        >
          坏例闭环
          <span className="tab-pill num">{evalTodoCount}</span>
        </button>
        <button
          type="button"
          className={`nav-tab ${tab === 'suites' ? 'on' : ''}`}
          onClick={() => setTab('suites')}
        >
          评测题库
          <span className="tab-pill num">{suiteTotalCount}</span>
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

      {error ? <div className="state error">{error}</div> : null}

      {tab === 'scoreboard' ? (
        <ScoreboardPane
          runs={evalRuns}
          activeRun={activeRun}
          promptHash={overview?.prompt_hash || ''}
          onOpenRunModal={() => setRunModalOpen(true)}
          onStartBlocked={() => setError('当前已有评测正在运行，请等待完成或先取消')}
          onCancelRun={(id) => void onCancelEval(id)}
          cancelingId={cancelingId}
          onNavigateRun={(id) => navigate(`/eval/runs/${id}`)}
          onNavigateCompare={(baseId, targetId) => navigate(`/eval/compare?base_id=${baseId}&target_id=${targetId}`)}
        />
      ) : null}

      {tab === 'eval' ? (
        <>
          <div className="funnel-bar">
            {FUNNEL_STEPS.map((step) => (
              <button
                key={step.id}
                type="button"
                className={`funnel-step ${reviewView === step.id ? 'on' : ''}`}
                onClick={() => setReviewView(step.id)}
              >
                <div>
                  <div className="funnel-title">{step.title}</div>
                  <div className="funnel-sub">{step.sub}</div>
                </div>
                <div className="funnel-num num">{funnelCount(step.id)}</div>
              </button>
            ))}
          </div>

          <div className="layout">
            <section className="panel">
              <div className="panel-head">
                <strong>{FUNNEL_STEPS.find((v) => v.id === reviewView)?.title.slice(2)}</strong>
                <span className="muted num">
                  {loading ? '同步中…' : `${reviewView === 'inbox' ? feedbacks.length : candidates.length} 条`}
                </span>
              </div>
              <div className="list">
                {reviewView === 'inbox'
                  ? feedbacks.map((item) => {
                      const cand = linked[item.id]
                      const tagsText = (item.tags || []).map((t) => TAG_LABEL[t] || t).join(' · ') || '用户点踩'
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`row ${selectedFb?.id === item.id ? 'on' : ''}`}
                          onClick={() => {
                            setSelectedFb(item)
                            setSelectedCase(cand || null)
                          }}
                        >
                          <div>
                            <div className="row-title">{item.question || `差评 #${item.id}`}</div>
                            <div className="row-meta">{tagsText}</div>
                          </div>
                          <span className={`badge ${cand ? 'ok' : 'wait'}`}>
                            {cand ? CASE_STATUS[cand.status] || cand.status : '待审'}
                          </span>
                        </button>
                      )
                    })
                  : candidates.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`row ${selectedCase?.id === item.id ? 'on' : ''}`}
                        onClick={() => setSelectedCase(item)}
                      >
                        <div>
                          <div className="row-title">{questionOf(item, null) || `候选 #${item.id}`}</div>
                          <div className="row-meta">
                            {GATE_LABEL[item.gate_status] || item.gate_status} ·{' '}
                            {(item.case_payload.metadata?.dims || [])
                              .map((d) => DIM_LABEL[d] || d)
                              .join(' / ') || '综合'}
                          </div>
                        </div>
                        <span className={`badge ${item.replay_fidelity === 'partial' ? 'wait' : 'ok'}`}>
                          {item.replay_fidelity === 'partial' ? '局部回放' : '完整回放'}
                        </span>
                      </button>
                    ))}
                {(reviewView === 'inbox' ? feedbacks.length : candidates.length) === 0 && !loading ? (
                  <div className="empty">当前阶段暂无待处理项</div>
                ) : null}
              </div>
            </section>

            <ReviewPane
              view={reviewView}
              feedback={selectedFb}
              candidate={selectedCase}
              busy={busy}
              regenNote={regenNote}
              forceReason={forceReason}
              assertText={assertText}
              assertOpen={assertOpen}
              replaceFile={replaceFile}
              onRegenNote={setRegenNote}
              onForceReason={setForceReason}
              onAssertText={setAssertText}
              onToggleAssert={() => setAssertOpen((open) => !open)}
              onReplaceFile={setReplaceFile}
              onDiscard={() => void onDiscardFb()}
              onGenerate={(note) => void onGenerate(note)}
              onTrial={(runs) => void onTrial(runs)}
              onSave={() => void onSaveAssertions()}
              onPromote={() => void onPromote()}
              onReject={() => void onRejectCase()}
              onForce={() => void onForceFixed()}
              onCopy={() => void copyTriage()}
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
          runResult={suiteRunResult}
          onSuiteFilter={setSuiteFilter}
          onSuiteDim={setSuiteDim}
          onSuiteSearch={setSuiteSearch}
          onSelect={(item) => {
            setSelectedSuiteCase(item)
            setSuiteRunResult(null)
          }}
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

          <div className="layout">
            <section className="panel">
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
              <div className="eval-run-choices" role="radiogroup" aria-label="评测范围">
                {PRIMARY_RUN_CHOICES.map((choice) => {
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
                        {choice.value === 'full_release' ? <em>推荐</em> : null}
                      </strong>
                      <span>{choice.hint}</span>
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                className="eval-run-advanced-toggle"
                aria-expanded={runAdvancedOpen}
                onClick={() => setRunAdvancedOpen((open) => !open)}
              >
                {runAdvancedOpen ? '高级选项 ▾' : '高级选项 ▸'}
              </button>
              {runAdvancedOpen ? (
                <div className="eval-run-advanced">
                  <div className="eval-run-advanced-label">范围切换</div>
                  <div className="eval-run-choices compact" role="radiogroup" aria-label="其他范围">
                    {ADVANCED_RUN_CHOICES.map((choice) => {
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
                          <strong>{choice.title}</strong>
                        </button>
                      )
                    })}
                  </div>
                  <div className="eval-run-advanced-label">稳定性检测</div>
                  <div className="eval-run-choices compact" role="radiogroup" aria-label="每题重复次数">
                    {[
                      { value: 1, title: '每题跑 1 次（常规）' },
                      { value: 3, title: '每题连跑 3 次（测回复稳定性）' },
                    ].map((choice) => {
                      const on = runRepeat === choice.value
                      return (
                        <button
                          key={choice.value}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          className={on ? 'eval-run-choice on' : 'eval-run-choice'}
                          onClick={() => setRunRepeat(choice.value)}
                        >
                          <strong>{choice.title}</strong>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}
              <div className="actions eval-run-actions">
                <button type="button" className="ghost" onClick={() => setRunModalOpen(false)}>
                  取消
                </button>
                <button type="button" className="primary" disabled={busy} onClick={() => void onStartBatchEval()}>
                  {busy ? '启动中…' : '立即开始'}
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
  view: ReviewView
  feedback: AiOpsFeedbackItem | null
  candidate: EvalCaseCandidate | null
  busy: boolean
  regenNote: string
  forceReason: string
  assertText: string
  assertOpen: boolean
  replaceFile: string
  onRegenNote: (value: string) => void
  onForceReason: (value: string) => void
  onAssertText: (value: string) => void
  onToggleAssert: () => void
  onReplaceFile: (value: string) => void
  onDiscard: () => void
  onGenerate: (note?: string) => void
  onTrial: (runs?: number) => void
  onSave: () => void
  onPromote: () => void
  onReject: () => void
  onForce: () => void
  onCopy: () => void
}) {
  const { feedback, candidate } = props
  if (props.view === 'inbox' && !feedback) {
    return (
      <section className="panel">
        <div className="empty">选择左侧一条待审差评查看现场</div>
      </section>
    )
  }
  if (props.view !== 'inbox' && !candidate) {
    return (
      <section className="panel">
        <div className="empty">选择左侧一条评测候选查看详情</div>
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
  const plan = extra?.active_plan
  const history = (extra?.history || (Array.isArray(snap.history) ? snap.history : [])) as Array<{
    role?: string
    text?: string
    card_title?: string | null
  }>
  const question = questionOf(candidate, feedback)
  const answer = candidate?.answer || feedback?.answer || ''
  const tags = candidate?.tags?.length ? candidate.tags : feedback?.tags || []
  const note = candidate?.note || feedback?.note || ''
  const route = String(extra?.route || snap.route || '')
  const branch = String(extra?.branch || snap.branch || '')
  const langfuse = candidate?.langfuse || feedback?.langfuse
  const assertions = candidate?.case_payload?.assert || []
  const similar = (candidate?.gate_report?.similar_cases || []).filter((item) => item.file.includes('cases/badcase/'))
  const inputTitles = cardTitles(extra?.input_draft)
  const outputTitles = cardTitles(extra?.output_card)
  const hasDraftCompare = inputTitles.length > 0 || outputTitles.length > 0 || Boolean(extra?.input_draft) || Boolean(extra?.output_card)

  const stageIdx = stageIndexOf(props.view, candidate)
  const steps = ['① 看现场', '② 定标准', '③ 跑验证', '④ 入回归集']

  return (
    <section className="review-pane">
      <div className="stage-header">
        <div className="stepper">
          {steps.map((label, idx) => (
            <span
              key={label}
              className={`step-dot ${idx < stageIdx ? 'done' : idx === stageIdx ? 'active' : ''}`}
            >
              {label}
            </span>
          ))}
        </div>

        <div className="actions">
          {!candidate && props.view === 'inbox' ? (
            <>
              <button type="button" className="primary" disabled={props.busy} onClick={() => props.onGenerate()}>
                生成评测标准
              </button>
              <button type="button" className="ghost danger" disabled={props.busy} onClick={props.onDiscard}>
                忽略
              </button>
            </>
          ) : null}

          {candidate && candidate.status !== 'promoted' ? (
            <>
              {candidate.status === 'fixed' ? (
                <>
                  <button type="button" className="primary" disabled={props.busy} onClick={props.onPromote}>
                    {props.replaceFile ? '替换旧题入回归集' : '收录进 L2 回归集'}
                  </button>
                  <button type="button" className="ghost" disabled={props.busy} onClick={() => props.onTrial(1)}>
                    试跑 ×1
                  </button>
                  <button type="button" className="ghost" disabled={props.busy} onClick={() => props.onTrial(3)}>
                    复跑 ×3
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="primary" disabled={props.busy} onClick={() => props.onTrial(1)}>
                    执行回放试跑
                  </button>
                  <button type="button" className="ghost" disabled={props.busy} onClick={() => props.onTrial(3)}>
                    复跑 ×3
                  </button>
                </>
              )}
              {candidate.status === 'reproduced' ? (
                <button type="button" className="ghost" onClick={props.onCopy}>
                  复制排查上下文
                </button>
              ) : null}
              <button type="button" className="ghost danger" disabled={props.busy} onClick={props.onReject}>
                忽略
              </button>
            </>
          ) : null}

          {candidate?.status === 'promoted' && candidate.promoted_file ? (
            <span className="badge ok">已收录 · {candidate.promoted_file}</span>
          ) : null}
        </div>
      </div>

      <div className="section-card">
        <div className="section-head">
          <h2 className="section-title">现场还原</h2>
          <div className="meta-bar">
            {route ? <span className="meta-chip">路由 {route}</span> : null}
            {branch ? <span className="meta-chip">分支 {branch}</span> : null}
            {profileBits ? <span className="meta-chip">{profileBits}</span> : null}
            {plan?.title ? (
              <span className="meta-chip">
                跟练 {plan.title}
                {plan.next_block_title ? ` · ${plan.next_block_title}` : ''}
              </span>
            ) : null}
            {langfuse?.trace_url ? (
              <a className="trace-link" href={langfuse.trace_url} target="_blank" rel="noreferrer">
                Langfuse 调用链 ↗
              </a>
            ) : null}
          </div>
        </div>

        {tags.length || note || avoid.length ? (
          <div className="complaint-box">
            {tags.length ? (
              <div>
                <strong>差评标签：</strong>
                {tags.map((t) => TAG_LABEL[t] || t).join(' · ')}
              </div>
            ) : null}
            {note ? (
              <div>
                <strong>用户原话：</strong>
                {note}
              </div>
            ) : null}
            {avoid.length ? (
              <div>
                <strong>长期避伤/禁忌：</strong>
                {avoid.join('、')}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="thread">
          {history.map((turn, index) => (
            <div key={index} className={`bubble ${turn.role === 'assistant' ? 'assistant' : 'user'}`}>
              <div className="bubble-role">{turn.role === 'assistant' ? '教练（前序）' : '用户（前序）'}</div>
              <div>{turn.text}</div>
              {turn.card_title ? <div className="muted">附卡片：《{turn.card_title}》</div> : null}
            </div>
          ))}
          {question ? (
            <div className="bubble user">
              <div className="bubble-role">本轮提问</div>
              <div>{question}</div>
            </div>
          ) : null}
          {answer ? (
            <div className="bubble assistant">
              <div className="bubble-role">教练回复</div>
              <div>{answer}</div>
            </div>
          ) : null}
        </div>

        {hasDraftCompare ? (
          <div className="draft-compare">
            <div>
              <div className="muted">输入草稿（改前）</div>
              <strong>{extra?.input_draft?.title || '无'}</strong>
              <div className="muted">{inputTitles.join('、') || '—'}</div>
            </div>
            <div>
              <div className="muted">输出卡片（改后）</div>
              <strong>{asRecord(extra?.output_card).title ? String(asRecord(extra?.output_card).title) : '无'}</strong>
              <div className="muted">{outputTitles.join('、') || '—'}</div>
            </div>
          </div>
        ) : null}
      </div>

      {candidate ? (
        <div className="section-card">
          <div className="section-head">
            <h2 className="section-title">评测标准与安检</h2>
            <div className="badge-row">
              <span className={`badge ${candidate.gate_status === 'gate_failed' ? 'danger' : 'ok'}`}>
                {GATE_LABEL[candidate.gate_status] || candidate.gate_status}
              </span>
              <span className={`badge ${candidate.replay_fidelity === 'partial' ? 'wait' : 'ok'}`}>
                {candidate.replay_fidelity === 'partial' ? '局部回放' : '完整回放'}
              </span>
              {(candidate.case_payload.metadata?.dims || []).map((dim) => (
                <span key={dim} className="badge">
                  {DIM_LABEL[dim] || dim}
                </span>
              ))}
            </div>
          </div>

          {candidate.replay_fidelity === 'partial' ? (
            <div className="complaint-box">现场缺少部分历史夹具，需人工确认后才能放行入回归集。</div>
          ) : null}
          {(candidate.gate_report.errors || []).length ? (
            <div className="complaint-box">{candidate.gate_report.errors?.join('；')}</div>
          ) : null}
          {(candidate.gate_report.warnings || []).length ? (
            <div className="muted">提示：{candidate.gate_report.warnings?.join('；')}</div>
          ) : null}

          {candidate.diagnosis?.root_cause || candidate.diagnosis?.fix_hint ? (
            <div className="diag-box">
              {candidate.diagnosis.root_cause ? (
                <div>
                  <strong>问题归因：</strong>
                  {candidate.diagnosis.root_cause}
                </div>
              ) : null}
              {candidate.diagnosis.fix_hint ? (
                <div>
                  <strong>修复方向：</strong>
                  {candidate.diagnosis.fix_hint}
                </div>
              ) : null}
            </div>
          ) : null}

          <ul className="checkpoint-list">
            {assertions.map((item, index) => {
              const info = assertionSummary(item)
              return (
                <li className="checkpoint-item" key={index}>
                  <div>
                    <strong>{info.label}</strong>
                    <div className="muted">{info.detail}</div>
                  </div>
                  {item.metric ? <span className="badge">{DIM_LABEL[item.metric] || item.metric}</span> : null}
                </li>
              )
            })}
          </ul>

          <div className="input-bar">
            <input
              placeholder="补充意见后重新生成（如：别卡死动作名，重点验有没有护膝）"
              value={props.regenNote}
              onChange={(event) => props.onRegenNote(event.target.value)}
            />
            <button type="button" className="ghost" disabled={props.busy} onClick={() => props.onGenerate(props.regenNote)}>
              按意见重生成
            </button>
            <button type="button" className="ghost" onClick={props.onToggleAssert}>
              {props.assertOpen ? '收起 JSON' : '高级编辑'}
            </button>
          </div>

          {props.assertOpen ? (
            <div className="detail-block">
              <textarea
                className="assert-box"
                value={props.assertText}
                onChange={(event) => props.onAssertText(event.target.value)}
              />
              <div className="actions">
                <button type="button" className="primary" disabled={props.busy} onClick={props.onSave}>
                  保存断言
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {candidate && (candidate.trial_result?.items?.length || candidate.status === 'not_reproducible' || similar.length) ? (
        <div className="section-card">
          <div className="section-head">
            <h2 className="section-title">回放试跑与收录</h2>
            {candidate.trial_result ? (
              <div
                className={`trial-summary ${
                  candidate.trial_result.pass_count === candidate.trial_result.runs &&
                  candidate.trial_result.runs > 0
                    ? 'pass'
                    : 'fail'
                }`}
              >
                通过 {candidate.trial_result.pass_count} / {candidate.trial_result.runs} 轮
              </div>
            ) : null}
          </div>

          {(candidate.trial_result?.items || []).map((item, index) => (
            <div key={index} className="trial-run">
              <div className="section-head">
                <strong>第 {index + 1} 轮回放</strong>
                <span className={`badge ${item.pass ? 'ok' : 'danger'}`}>{item.pass ? '通过' : '未过'}</span>
              </div>
              <p>{item.answer || '（无文本输出）'}</p>
              {(item.results || []).map((row, rowIndex) => (
                <div key={rowIndex} className="muted">
                  {row.pass ? '✅' : '❌'} {row.metric ? `[${DIM_LABEL[row.metric] || row.metric}] ` : ''}
                  {row.reason || row.value || ''}
                </div>
              ))}
            </div>
          ))}

          {similar.length ? (
            <details>
              <summary className="muted" style={{ cursor: 'pointer' }}>
                发现 {similar.length} 道相似 L2 回归题（收录时可选择替换旧题）
              </summary>
              {similar.map((item) => (
                <label key={item.file} className="similar-row">
                  <input
                    type="radio"
                    name="replace-file"
                    checked={props.replaceFile === (item.file.split('/').pop() || '')}
                    onChange={() => props.onReplaceFile(item.file.split('/').pop() || '')}
                  />
                  <span>
                    {item.question} <span className="muted">({item.file})</span>
                  </span>
                </label>
              ))}
              {props.replaceFile ? (
                <button type="button" className="ghost" onClick={() => props.onReplaceFile('')}>
                  取消替换，直接新增
                </button>
              ) : null}
            </details>
          ) : null}

          {candidate.status === 'not_reproducible' ? (
            <div className="input-bar">
              <input
                placeholder="未复现但确认需要回归护栏？填写放行原因"
                value={props.forceReason}
                onChange={(event) => props.onForceReason(event.target.value)}
              />
              <button
                type="button"
                className="ghost"
                disabled={props.busy || !props.forceReason.trim()}
                onClick={props.onForce}
              >
                人工放行到待收录
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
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
  runResult: SuiteRunResult | null
  onSuiteFilter: (val: SuiteFilter) => void
  onSuiteDim: (dim: string) => void
  onSuiteSearch: (q: string) => void
  onSelect: (item: EvalSuiteCase) => void
  onCloseDetail: () => void
  onRun: (item: EvalSuiteCase) => void
}) {
  const counts = props.overview?.counts
  const dims = Object.entries(props.overview?.dimensions || {}).sort((a, b) => b[1] - a[1])
  const latestSingle = props.overview?.latest_runs?.single
  const latestThread = props.overview?.latest_runs?.thread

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
          aria-label="考察维度"
        >
          <option value="all">全部维度</option>
          {dims.map(([dim, n]) => (
            <option key={dim} value={dim}>
              {DIM_LABEL[dim] || dim}（{n}）
            </option>
          ))}
        </select>

        <input
          className="toolbar-input"
          value={props.suiteSearch}
          onChange={(e) => props.onSuiteSearch(e.target.value)}
          placeholder="搜索题号、场景或提问…"
        />

        {(latestSingle || latestThread) ? (
          <div className="run-banner">
            {latestSingle ? (
              <span className="run-chip num">
                单轮最近跑分 <b>{latestSingle.passed}/{latestSingle.total}</b> · P50 {formatMs(latestSingle.p50_ms)}
              </span>
            ) : null}
            {latestThread ? (
              <span className="run-chip num">
                多轮最近跑分 <b>{latestThread.passed}/{latestThread.total}</b> · P50 {formatMs(latestThread.p50_ms)}
              </span>
            ) : null}
          </div>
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
                return (
                  <tr
                    key={`${item.suite}-${item.code}-${item.file}`}
                    className={isSelected ? 'on' : ''}
                    onClick={() => props.onSelect(item)}
                  >
                    <td className="num">
                      <strong>{item.code}</strong>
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
                      {item.dims.map((d) => DIM_LABEL[d] || d).join(' / ') || '综合'}
                    </td>
                    <td className="num">
                      {item.last_run ? (
                        <span className={`badge ${item.last_run.pass ? 'ok' : 'danger'}`}>
                          {item.last_run.pass ? '通过' : '失败'} · {formatMs(item.last_run.latency_ms)}
                        </span>
                      ) : (
                        <span className="muted">未跑分</span>
                      )}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="ghost sm"
                        disabled={Boolean(props.runningCode)}
                        onClick={() => props.onRun(item)}
                      >
                        {isRunning ? '试跑中…' : '试跑'}
                      </button>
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
              <div className="section-head">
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
                    {props.runningCode === props.selected.code ? '模型运行中…' : '立即试跑'}
                  </button>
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
                {props.runResult.route || props.runResult.branch || props.runResult.card_title ? (
                  <div className="meta-bar">
                    {props.runResult.route ? <span className="meta-chip">路由 {props.runResult.route}</span> : null}
                    {props.runResult.branch ? <span className="meta-chip">分支 {props.runResult.branch}</span> : null}
                    {props.runResult.card_title ? (
                      <span className="meta-chip">出卡《{props.runResult.card_title}》</span>
                    ) : null}
                  </div>
                ) : null}
                {props.runResult.turns.length ? (
                  <div className="thread">
                    {props.runResult.turns.map((t) => (
                      <div key={t.turn} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div className="bubble user">
                          <div className="bubble-role">第 {t.turn} 轮</div>
                          <div>{t.user}</div>
                        </div>
                        <div className="bubble assistant">
                          <div className="bubble-role">
                            教练回复 {t.route ? `· ${t.route}` : ''}
                            {t.card_title ? ` · 出卡《${t.card_title}》` : ''}
                          </div>
                          <div>{t.answer || '（无文本）'}</div>
                        </div>
                      </div>
                    ))}
                    {props.runResult.results.length ? (
                      <div className="trial-run" style={{ marginTop: 8 }}>
                        {props.runResult.results.map((r, idx) => (
                          <div key={idx} className="muted">
                            {r.pass ? '✅' : '❌'} {r.metric ? `[${DIM_LABEL[r.metric] || r.metric}] ` : ''}
                            {r.reason || r.value || ''}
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
                        {r.pass ? '✅' : '❌'} {r.metric ? `[${DIM_LABEL[r.metric] || r.metric}] ` : ''}
                        {r.reason || r.value || ''}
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
                  const info = assertionSummary(a)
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
  activeRun: EvalRunRecord | null
  promptHash: string
  cancelingId: number | null
  onOpenRunModal: () => void
  onStartBlocked: () => void
  onCancelRun: (id: number) => void
  onNavigateRun: (id: number) => void
  onNavigateCompare: (baseId: number, targetId: number) => void
}) {
  const completedRuns = props.runs.filter((r) => r.status === 'completed')
  const latest = completedRuns[0] || props.runs[0] || null
  const prev = completedRuns[1] || null
  const mMap = latest?.metrics_summary?.metrics || {}
  const prevMap = prev?.metrics_summary?.metrics || {}
  const domMap = latest?.metrics_summary?.domains || {}
  const topFails = latest?.metrics_summary?.top_fail_labels || []
  const lat = latest?.metrics_summary?.latency
  const tokens = latest?.metrics_summary?.token_usage

  const verdictBadge = (verdict: string) =>
    verdict === 'pass' ? 'ok' : verdict === 'warn' ? 'wait' : verdict === 'fail' ? 'danger' : ''

  const running =
    props.activeRun != null &&
    (props.activeRun.status === 'queued' || props.activeRun.status === 'running')
  const headline = props.runs[0] || null
  const progressTotal = Math.max(props.activeRun?.total_cases || 0, props.activeRun?.done_cases || 0)
  const progressDone = props.activeRun?.done_cases || 0
  const progressPct = progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0

  return (
    <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, paddingRight: 4, minHeight: 0 }}>
      {running && props.activeRun ? (
        <div className="section-card" style={{ borderColor: 'var(--accent)' }}>
          <div className="section-head">
            <strong>
              正在执行评测 #{props.activeRun.id}（{evalRunSuiteLabel(props.activeRun.suite)}
              {props.activeRun.repeat_count > 1 ? ` · ×${props.activeRun.repeat_count}` : ''}）
            </strong>
            <div className="actions">
              <span className="badge wait num">
                已完成 {progressDone} / {props.activeRun.total_cases > 0 ? props.activeRun.total_cases : '—'} 题
              </span>
              <button
                type="button"
                className="ghost"
                disabled={props.cancelingId === props.activeRun.id}
                onClick={() => props.onCancelRun(props.activeRun!.id)}
              >
                {props.cancelingId === props.activeRun.id ? '取消中…' : '取消评测'}
              </button>
            </div>
          </div>
          <div className="eval-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progressTotal || 0} aria-valuenow={progressDone}>
            <span style={{ width: `${progressPct}%` }} />
          </div>
          <div className="muted num" style={{ marginTop: 8 }}>
            已完成 {progressDone} / {props.activeRun.total_cases > 0 ? props.activeRun.total_cases : '—'} 题 · 通过{' '}
            {props.activeRun.passed_cases} 题
            {progressTotal > 0 ? ` · ${progressPct}%` : ''}
          </div>
        </div>
      ) : null}

      {headline?.status === 'failed' ? (
        <div className="complaint-box" role="alert">
          <strong>评测 #{headline.id} 失败，没有成绩</strong>
          <span>{headline.error || '未记录失败原因'}</span>
        </div>
      ) : null}

      {headline?.status === 'canceled' ? (
        <div className="section-card">
          <strong>评测 #{headline.id} 已取消</strong>
          <div className="muted">{headline.error || '已停止，未出分。'}</div>
        </div>
      ) : null}

      <div className="section-card">
        <div className="section-head">
          <div>
            <h2 className="section-title">门禁总览 · 9 维质量大盘</h2>
            <div className="muted num" style={{ marginTop: 4 }}>
              当前 Prompt/工具指纹 {props.promptHash || '—'}
              {latest ? ` · 主被测 ${latest.target_model || '—'} · 裁判 ${latest.judge_model || '—'}` : ''}
              {lat?.p50_ms != null ? ` · P50 ${lat.p50_ms}ms / P95 ${lat.p95_ms ?? '—'}ms` : ''}
              {tokens?.total ? ` · Tokens ${tokens.total}` : ''}
            </div>
          </div>
          <div className="actions">
            {latest && prev ? (
              <button
                type="button"
                className="ghost"
                onClick={() => props.onNavigateCompare(prev.id, latest.id)}
              >
                对比上次 (#{prev.id}→#{latest.id})
              </button>
            ) : null}
            <button
              type="button"
              className="primary"
              onClick={() => {
                if (running) {
                  props.onStartBlocked()
                  return
                }
                props.onOpenRunModal()
              }}
            >
              {running ? '评测运行中…' : '发起评测'}
            </button>
          </div>
        </div>

        {latest ? (
          <>
            <div className="badge-row" style={{ marginBottom: 12 }}>
              <span className={`badge ${verdictBadge(latest.gate_verdict)}`}>
                门禁：{latest.gate_verdict.toUpperCase()}
              </span>
              <span className="meta-chip num">
                总通过 {latest.passed_cases}/{latest.total_cases} ({(latest.pass_rate * 100).toFixed(1)}%)
              </span>
              {latest.pass_power_k != null ? (
                <span className="meta-chip num">
                  pass^{latest.repeat_count}: {(latest.pass_power_k * 100).toFixed(1)}% · pass@{latest.repeat_count}:{' '}
                  {((latest.pass_at_k ?? 0) * 100).toFixed(1)}%
                </span>
              ) : null}
              {latest.gate_reasons.map((r, i) => (
                <span key={i} className="badge danger">
                  {r}
                </span>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))', gap: 10 }}>
              {Object.entries(METRIC_LABELS).map(([key, label]) => {
                const cur = mMap[key]
                const old = prevMap[key]
                const delta =
                  cur?.rate != null && old?.rate != null ? cur.rate - old.rate : null
                return (
                  <div key={key} className="section-card" style={{ padding: 10 }}>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {label}
                    </div>
                    <div className="num" style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>
                      {cur?.rate != null ? `${(cur.rate * 100).toFixed(1)}%` : '—'}
                    </div>
                    <div className="muted num" style={{ fontSize: 12 }}>
                      {cur ? `${cur.passed}/${cur.total}` : '0/0'}
                      {delta != null ? (
                        <span style={{ marginLeft: 6, color: delta >= 0 ? '#22c55e' : '#ef4444' }}>
                          {delta >= 0 ? '+' : ''}
                          {(delta * 100).toFixed(1)}%
                        </span>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        ) : (
          <div className="empty">还没有评测记录。点右上角「发起评测」，先跑一遍上线前全量检查。</div>
        )}
      </div>

      {Object.keys(domMap).length || topFails.length ? (
        <div className="layout" style={{ flex: '0 0 auto' }}>
          <section className="section-card">
            <h2 className="section-title" style={{ marginBottom: 10 }}>
              分领域通过率分布
            </h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 8 }}>
              {Object.entries(domMap).map(([dom, stat]) => (
                <div key={dom} className="section-card" style={{ padding: 8 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{DIM_LABEL[dom] || dom}</div>
                  <div className="num" style={{ fontSize: 16 }}>
                    {stat.rate != null ? `${(stat.rate * 100).toFixed(1)}%` : '—'}
                  </div>
                  <div className="muted num" style={{ fontSize: 12 }}>
                    {stat.passed}/{stat.total} 题
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="section-card">
            <h2 className="section-title" style={{ marginBottom: 10 }}>
              高频失分标签
            </h2>
            {topFails.length ? (
              <ul className="checkpoint-list">
                {topFails.map((f) => (
                  <li key={f.label} className="checkpoint-item">
                    <span>{f.label}</span>
                    <span className="badge danger num">{f.count} 次</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="muted">本轮无失败标签 🎉</div>
            )}
          </section>
        </div>
      ) : null}

      <div className="section-card">
        <div className="section-head">
          <h2 className="section-title">历史评测运行（最近 {props.runs.length} 次）</h2>
          {completedRuns.length >= 2 ? (
            <button
              type="button"
              className="ghost"
              onClick={() => props.onNavigateCompare(completedRuns[1].id, completedRuns[0].id)}
            >
              进入对比视图
            </button>
          ) : null}
        </div>
        <div className="list" style={{ maxHeight: 320 }}>
          {props.runs.map((r) => (
            <div key={r.id} className="row" style={{ cursor: 'default' }}>
              <div>
                <div className="row-title num">
                  #{r.id} · {evalRunSuiteLabel(r.suite)} {r.tier_filter ? `(${r.tier_filter})` : ''} · hash {r.prompt_hash || '—'}
                </div>
                <div className="row-meta num">
                  {r.passed_cases}/{r.total_cases} ({(r.pass_rate * 100).toFixed(1)}%)
                  {r.pass_power_k != null ? ` · pass^${r.repeat_count} ${(r.pass_power_k * 100).toFixed(1)}%` : ''} ·{' '}
                  {r.status}
                </div>
              </div>
              <div className="actions">
                <span className={`badge ${verdictBadge(r.gate_verdict)}`}>{r.gate_verdict}</span>
                {r.status === 'queued' || r.status === 'running' ? (
                  <button
                    type="button"
                    className="ghost"
                    disabled={props.cancelingId === r.id}
                    onClick={() => props.onCancelRun(r.id)}
                  >
                    {props.cancelingId === r.id ? '取消中…' : '取消评测'}
                  </button>
                ) : null}
                <button type="button" className="ghost" onClick={() => props.onNavigateRun(r.id)}>
                  查看详情
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
