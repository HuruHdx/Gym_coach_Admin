import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CreateExerciseModal } from '../components/CreateExerciseModal'
import {
  bindAiOpsMissAlias,
  createEvalCandidate,
  diagnoseAiOpsMiss,
  discardAiOpsFeedback,
  fetchAiOpsFeedbacks,
  fetchAiOpsMisses,
  fetchAiOpsPlanGaps,
  fetchEvalCandidates,
  fetchExercises,
  forceFixedEvalCandidate,
  patchEvalCandidate,
  promoteEvalCandidate,
  rejectEvalCandidate,
  resolveAiOpsMiss,
  trialEvalCandidate,
  type AiOpsFeedbackItem,
  type AiOpsMissDiagnose,
  type AiOpsMissItem,
  type AiOpsPlanGapItem,
  type EvalAssertion,
  type EvalCaseCandidate,
  type ExerciseListItem,
} from '../lib/api'
import './AiOpsPage.css'

type MainTab = 'misses' | 'feedbacks'
type MissFilter = 'pending' | 'done'
type ReviewView = 'inbox' | 'reproduced' | 'fixed' | 'promoted'

const REVIEW_VIEWS: Array<{ id: ReviewView; label: string }> = [
  { id: 'inbox', label: '待审差评' },
  { id: 'reproduced', label: '待修 Bug 池' },
  { id: 'fixed', label: '待入集' },
  { id: 'promoted', label: '已入 L2' },
]

const CASE_STATUS: Record<string, string> = {
  draft: '草案',
  not_reproducible: '未复现',
  reproduced: '待修',
  fixed: '待入集',
  promoted: '已入 L2',
  rejected: '已忽略',
}

const GATE_LABEL: Record<string, string> = {
  pending: '待安检',
  gate_passed: '安检通过',
  gate_failed: '安检失败',
  needs_review: '待人工看词条',
  judge_only: '主观裁判',
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function questionOf(item: EvalCaseCandidate | null, fb: AiOpsFeedbackItem | null) {
  const vars = asRecord(item?.case_payload?.vars)
  return String(vars.question || fb?.question || '')
}

function cardTitles(card: unknown) {
  const row = asRecord(card)
  const items = Array.isArray(row.items) ? row.items : []
  return items
    .map((item) => String(asRecord(item).title || ''))
    .filter(Boolean)
}

function checkpointText(assertion: EvalAssertion) {
  const config = assertion.config || {}
  if (assertion.type === 'llm-rubric') return assertion.value || assertion.judge || '裁判'
  const bits = Object.entries(config).map(([key, value]) => `${key}=${JSON.stringify(value)}`)
  const file = String(assertion.value || '').split('/').pop() || '断言'
  return `${file} ${bits.join(' ')}`.trim()
}

const VERDICT_LABEL: Record<string, string> = {
  has_match: '库里有，没认出来',
  missing_exercise: '库里没有',
  non_exercise: '非动作问法',
}

export function AiOpsPage() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<MainTab>('misses')
  const [missFilter, setMissFilter] = useState<MissFilter>('pending')
  const [reviewView, setReviewView] = useState<ReviewView>('inbox')
  const [misses, setMisses] = useState<AiOpsMissItem[]>([])
  const [feedbacks, setFeedbacks] = useState<AiOpsFeedbackItem[]>([])
  const [candidates, setCandidates] = useState<EvalCaseCandidate[]>([])
  const [linked, setLinked] = useState<Record<number, EvalCaseCandidate>>({})
  const [selectedMiss, setSelectedMiss] = useState<AiOpsMissItem | null>(null)
  const [selectedFb, setSelectedFb] = useState<AiOpsFeedbackItem | null>(null)
  const [selectedCase, setSelectedCase] = useState<EvalCaseCandidate | null>(null)
  const [diagnosis, setDiagnosis] = useState<AiOpsMissDiagnose | null>(null)
  const [regenNote, setRegenNote] = useState('')
  const [forceReason, setForceReason] = useState('')
  const [assertText, setAssertText] = useState('')
  const [assertOpen, setAssertOpen] = useState(false)
  const [replaceFile, setReplaceFile] = useState('')
  const [searchQ, setSearchQ] = useState('')
  const [searchHits, setSearchHits] = useState<ExerciseListItem[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [planGaps, setPlanGaps] = useState<AiOpsPlanGapItem[]>([])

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
      const nextFb = (prev: AiOpsFeedbackItem | null) => {
        if (!prev) return res.items[0] || null
        return res.items.find((item) => item.id === prev.id) || res.items[0] || null
      }
      setSelectedFb((prev) => {
        const picked = nextFb(prev)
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
    void loadPlanGaps()
  }, [loadPlanGaps])

  useEffect(() => {
    if (tab === 'misses') void loadMisses()
    else if (reviewView === 'inbox') void loadFeedbacks()
    else void loadCandidates(reviewView)
  }, [tab, reviewView, loadMisses, loadFeedbacks, loadCandidates])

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

  async function onDiagnoseMiss() {
    if (!selectedMiss) return
    setBusy(true)
    setError('')
    try {
      const res = await diagnoseAiOpsMiss({
        norm_query: selectedMiss.norm_query,
        display_query: selectedMiss.display_query,
        examples: selectedMiss.examples,
      })
      setDiagnosis(res)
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
      await loadMisses()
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
      await loadMisses()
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
      await loadFeedbacks()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '忽略失败')
    } finally {
      setBusy(false)
    }
  }

  async function onGenerate(note?: string) {
    const feedbackId = selectedFb?.id || selectedCase?.feedback_id
    if (!feedbackId) return
    setBusy(true)
    setError('')
    try {
      const created = await createEvalCandidate(feedbackId, note)
      setLinked((prev) => ({ ...prev, [created.feedback_id]: created }))
      setSelectedCase(created)
      if (created.status === 'draft' || created.status === 'not_reproducible') {
        setReviewView('inbox')
        void loadFeedbacks()
      } else if (created.status === 'reproduced' || created.status === 'fixed' || created.status === 'promoted') {
        setReviewView(created.status)
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '生成失败')
    } finally {
      setBusy(false)
    }
  }

  function applyCase(next: EvalCaseCandidate) {
    setSelectedCase(next)
    setLinked((prev) => ({ ...prev, [next.feedback_id]: next }))
    setCandidates((prev) => prev.map((item) => (item.id === next.id ? next : item)))
    if (next.status === 'draft' || next.status === 'not_reproducible') {
      setReviewView('inbox')
      void loadFeedbacks()
    } else if (next.status === 'reproduced' || next.status === 'fixed' || next.status === 'promoted') {
      setReviewView(next.status)
    }
  }

  async function onTrial() {
    if (!selectedCase) return
    setBusy(true)
    setError('')
    try {
      applyCase(await trialEvalCandidate(selectedCase.id))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '试跑失败')
    } finally {
      setBusy(false)
    }
  }

  async function onSaveAssertions() {
    if (!selectedCase) return
    setBusy(true)
    setError('')
    try {
      const parsed = JSON.parse(assertText) as EvalAssertion[]
      if (!Array.isArray(parsed)) throw new Error('断言需要是数组')
      applyCase(await patchEvalCandidate(selectedCase.id, { assertions: parsed }))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function onPromote() {
    if (!selectedCase) return
    setBusy(true)
    setError('')
    try {
      applyCase(await promoteEvalCandidate(selectedCase.id, replaceFile || null))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '入集失败')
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
      setSelectedCase(null)
      if (reviewView !== 'inbox') await loadCandidates(reviewView)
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

  return (
    <div className="ai-ops">
      <div className="head">
        <div>
          <div className="eyebrow">AI Operations</div>
          <h1>未命中与反馈追踪</h1>
          <div className="sub">系统记未命中 · 审差评 · 试跑后入黄金集</div>
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={tab === 'misses' ? 'on' : ''} onClick={() => setTab('misses')}>
          未命中动作池
        </button>
        <button
          type="button"
          className={tab === 'feedbacks' ? 'on' : ''}
          onClick={() => setTab('feedbacks')}
        >
          差评与评测收件箱
        </button>
      </div>

      {planGaps.length ? (
        <div className="gap-banner">
          <div className="gap-banner-main">
            <strong>近期高频求计划但库空</strong>
            <span className="muted">荐模板 0 命中 · 可去工坊补内容</span>
          </div>
          <ul className="gap-list">
            {planGaps.map((g) => (
              <li key={g.key}>
                <span>
                  <b>{g.label}</b>
                  <span className="muted num"> · {g.count} 次</span>
                  {g.examples[0] ? <span className="muted"> · 「{g.examples[0]}」</span> : null}
                </span>
                <Link className="gap-link" to="/studio">
                  去工坊
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {loading ? <div className="state">加载中…</div> : null}
      {error ? <div className="state error">{error}</div> : null}

      {tab === 'misses' ? (
        <>
          <div className="filter-row">
            <button
              type="button"
              className={missFilter === 'pending' ? 'on' : ''}
              onClick={() => setMissFilter('pending')}
            >
              待处理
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
                <strong>未命中词</strong>
                <span className="muted num">{misses.length}</span>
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
                      {item.status}
                    </span>
                  </button>
                ))}
                {!misses.length && !loading ? <div className="empty">暂无未命中</div> : null}
              </div>
            </section>

            <section className="panel">
              {!selectedMiss ? (
                <div className="empty">选择左侧一条处理</div>
              ) : (
                <>
                  <div className="detail-block">
                    <h3>原句示例</h3>
                    <ul>
                      {(selectedMiss.examples.length ? selectedMiss.examples : [selectedMiss.display_query]).map(
                        (ex) => (
                          <li key={ex}>{ex}</li>
                        ),
                      )}
                    </ul>
                  </div>
                  <div className="detail-block">
                    <h3>系统 near_miss</h3>
                    {selectedMiss.near_miss.length ? (
                      <ul>
                        {selectedMiss.near_miss.map((n, idx) => (
                          <li key={`${n.name_zh}-${idx}`}>
                            {n.name_zh}
                            {n.exercise_id ? ` · ${n.exercise_id}` : ''}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted">无</p>
                    )}
                  </div>

                  <div className="actions" style={{ marginBottom: 16 }}>
                    <button type="button" className="primary" disabled={busy} onClick={() => void onDiagnoseMiss()}>
                      AI 判别
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy}
                      onClick={() => setCreateOpen(true)}
                    >
                      新建 SKU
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
                      <h3>AI 结论</h3>
                      <p>
                        <strong>{VERDICT_LABEL[diagnosis.verdict] || diagnosis.verdict}</strong>
                        {' · '}
                        {diagnosis.reason}
                      </p>
                      <div className="cand" style={{ marginTop: 10 }}>
                        {diagnosis.suggested_candidates.map((c) => (
                          <div className="cand-item" key={`${c.exercise_id}-${c.name_zh}`}>
                            <div>
                              <div>{c.name_zh}</div>
                              <div className="muted num">
                                {c.exercise_id || '—'}
                                {c.confidence != null ? ` · ${(c.confidence * 100).toFixed(0)}%` : ''}
                              </div>
                            </div>
                            {c.exercise_id ? (
                              <button
                                type="button"
                                className="primary"
                                disabled={busy}
                                onClick={() =>
                                  void onBind(
                                    c.exercise_id!,
                                    diagnosis.suggested_alias || selectedMiss.display_query,
                                  )
                                }
                              >
                                绑别名
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="detail-block">
                    <h3>搜库绑定</h3>
                    <div className="search-box">
                      <input
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder="搜动作名"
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
                            <div className="muted num">{hit.id}</div>
                          </div>
                          <button
                            type="button"
                            className="primary"
                            disabled={busy}
                            onClick={() => void onBind(hit.id)}
                          >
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
                              <div className="muted num">{n.exercise_id}</div>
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
      ) : (
        <>
          <div className="filter-row">
            {REVIEW_VIEWS.map((view) => (
              <button
                key={view.id}
                type="button"
                className={reviewView === view.id ? 'on' : ''}
                onClick={() => setReviewView(view.id)}
              >
                {view.label}
              </button>
            ))}
          </div>
          <div className="layout">
            <section className="panel">
              <div className="panel-head">
                <strong>{reviewView === 'inbox' ? '差评' : '候选'}</strong>
                <span className="muted num">{reviewView === 'inbox' ? feedbacks.length : candidates.length}</span>
              </div>
              <div className="list">
                {reviewView === 'inbox'
                  ? feedbacks.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`row ${selectedFb?.id === item.id ? 'on' : ''}`}
                        onClick={() => {
                          setSelectedFb(item)
                          setSelectedCase(linked[item.id] || null)
                        }}
                      >
                        <div>
                          <div className="row-title">{item.question || `FB-${item.id}`}</div>
                          <div className="row-meta">{(item.tags || []).join('+') || 'other'}</div>
                        </div>
                        <span className={`badge ${linked[item.id] ? '' : 'wait'}`}>
                          {linked[item.id] ? CASE_STATUS[linked[item.id].status] || linked[item.id].status : '待审'}
                        </span>
                      </button>
                    ))
                  : candidates.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`row ${selectedCase?.id === item.id ? 'on' : ''}`}
                        onClick={() => setSelectedCase(item)}
                      >
                        <div>
                          <div className="row-title">{questionOf(item, null) || `候选 ${item.id}`}</div>
                          <div className="row-meta">{GATE_LABEL[item.gate_status] || item.gate_status}</div>
                        </div>
                        <span className={`badge ${item.replay_fidelity === 'partial' ? 'wait' : ''}`}>
                          {item.replay_fidelity === 'partial' ? '局部' : '完整'}
                        </span>
                      </button>
                    ))}
                {(reviewView === 'inbox' ? feedbacks.length : candidates.length) === 0 && !loading ? (
                  <div className="empty">暂无记录</div>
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
              onTrial={() => void onTrial()}
              onSave={() => void onSaveAssertions()}
              onPromote={() => void onPromote()}
              onReject={() => void onRejectCase()}
              onForce={() => void onForceFixed()}
              onCopy={() => void copyTriage()}
            />
          </div>
        </>
      )}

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
  onTrial: () => void
  onSave: () => void
  onPromote: () => void
  onReject: () => void
  onForce: () => void
  onCopy: () => void
}) {
  const { feedback, candidate } = props
  if (props.view === 'inbox' && !feedback) return <section className="panel"><div className="empty">选择左侧一条处理</div></section>
  if (props.view !== 'inbox' && !candidate) return <section className="panel"><div className="empty">选择左侧一条处理</div></section>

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
  const route = String(extra?.route || snap.route || '—')
  const branch = String(extra?.branch || snap.branch || '—')
  const langfuse = candidate?.langfuse || feedback?.langfuse
  const assertions = candidate?.case_payload?.assert || []
  const similar = (candidate?.gate_report?.similar_cases || []).filter((item) => item.file.includes('cases/badcase/'))
  const inputTitles = cardTitles(extra?.input_draft)
  const outputTitles = cardTitles(extra?.output_card)

  return (
    <section className="panel review-pane">
      <div className="meta-bar">
        <span>route {route}</span>
        <span>branch {branch}</span>
        <span>{profileBits || '无画像'}</span>
        {extra?.chat_mode ? <span>{extra.chat_mode}</span> : null}
        {plan?.title ? (
          <span>
            跟练 {plan.title}
            {plan.next_block_title ? ` · 下一练 ${plan.next_block_title}` : ''}
          </span>
        ) : null}
        {langfuse?.trace_url ? (
          <a href={langfuse.trace_url} target="_blank" rel="noreferrer">
            去 Langfuse 看瀑布 ↗
          </a>
        ) : null}
      </div>

      <div className="thread">
        {history.map((turn, index) => (
          <div key={index} className={`bubble ${turn.role === 'assistant' ? 'assistant' : 'user'}`}>
            <div>{turn.text}</div>
            {turn.card_title ? <div className="muted">卡片 {turn.card_title}</div> : null}
          </div>
        ))}
        {question ? <div className="bubble user">{question}</div> : null}
        {answer ? <div className="bubble assistant">{answer}</div> : null}
      </div>

      <div className="draft-compare">
        <div>
          <div className="muted">输入草稿</div>
          <strong>{extra?.input_draft?.title || '无'}</strong>
          <div>{inputTitles.join('、') || '—'}</div>
        </div>
        <div>
          <div className="muted">输出卡片</div>
          <strong>{asRecord(extra?.output_card).title ? String(asRecord(extra?.output_card).title) : '无'}</strong>
          <div>{outputTitles.join('、') || '—'}</div>
        </div>
      </div>
      {tags.length ? <p className="muted">标签 {tags.join('、')}</p> : null}
      {note ? <p className="muted">点踩原话：{note}</p> : null}
      {avoid.length ? <div className="avoid">规避 {avoid.join('、')}</div> : null}

      {props.view === 'inbox' ? (
        <div className="actions">
          <button type="button" className="primary" disabled={props.busy} onClick={() => props.onGenerate()}>
            生成标准
          </button>
          <button type="button" className="ghost danger" disabled={props.busy} onClick={props.onDiscard}>
            忽略
          </button>
        </div>
      ) : null}

      {candidate ? (
        <>
          <div className="badge-row">
            <span className={`badge ${candidate.gate_status === 'gate_failed' ? 'wait' : ''}`}>
              {GATE_LABEL[candidate.gate_status] || candidate.gate_status}
            </span>
            <span className={`badge ${candidate.replay_fidelity === 'partial' ? 'wait' : ''}`}>
              回放{candidate.replay_fidelity === 'partial' ? '局部' : '完整'}
            </span>
            {(candidate.case_payload.metadata?.dims || []).map((dim) => (
              <span key={dim} className="badge">
                {dim}
              </span>
            ))}
          </div>
          {candidate.replay_fidelity === 'partial' ? (
            <p className="avoid">现场缺夹具或依赖更早对话，不能自动标为已修复。</p>
          ) : null}
          {(candidate.gate_report.errors || []).length ? (
            <p className="avoid">{candidate.gate_report.errors?.join('；')}</p>
          ) : null}
          {(candidate.gate_report.warnings || []).length ? (
            <p className="muted">{candidate.gate_report.warnings?.join('；')}</p>
          ) : null}

          <div className="detail-block">
            <h3>检查点</h3>
            <ul>
              {assertions.map((item, index) => (
                <li key={index}>{checkpointText(item)}</li>
              ))}
            </ul>
            {candidate.diagnosis?.fix_hint ? <p className="muted">{candidate.diagnosis.fix_hint}</p> : null}
          </div>

          {similar.length ? (
            <details className="detail-block">
              <summary>相似老题 {similar.length}</summary>
              {similar.map((item) => (
                <label key={item.file} className="similar-row">
                  <input
                    type="radio"
                    name="replace-file"
                    checked={props.replaceFile === (item.file.split('/').pop() || '')}
                    onChange={() => props.onReplaceFile(item.file.split('/').pop() || '')}
                  />
                  <span>
                    {item.question}
                    <span className="muted"> · {item.file}</span>
                  </span>
                </label>
              ))}
              <button type="button" className="ghost" onClick={() => props.onReplaceFile('')}>
                不替换
              </button>
            </details>
          ) : null}

          <div className="detail-block">
            <button type="button" className="ghost" onClick={props.onToggleAssert}>
              {props.assertOpen ? '收起断言' : '改断言'}
            </button>
            {props.assertOpen ? (
              <>
                <textarea className="assert-box" value={props.assertText} onChange={(event) => props.onAssertText(event.target.value)} />
                <button type="button" className="ghost" disabled={props.busy} onClick={props.onSave}>
                  保存
                </button>
              </>
            ) : null}
          </div>

          <label className="regen">
            补充一句意见
            <input value={props.regenNote} onChange={(event) => props.onRegenNote(event.target.value)} />
          </label>
          <button type="button" className="ghost" disabled={props.busy} onClick={() => props.onGenerate(props.regenNote)}>
            重新生成
          </button>

          {candidate.trial_result?.items?.length ? (
            <div className="detail-block">
              <h3>
                试跑 {candidate.trial_result.pass_count}/{candidate.trial_result.runs} 过
              </h3>
              {candidate.trial_result.items.map((item, index) => (
                <div key={index} className="trial-run">
                  <strong>{item.pass ? '通过' : '未过'}</strong>
                  <p>{item.answer}</p>
                  {(item.results || []).map((row, rowIndex) => (
                    <div key={rowIndex} className="muted">
                      {row.pass ? '过' : '挂'} {row.metric || row.type} {row.reason}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : null}

          <div className="actions">
            <button type="button" className="primary" disabled={props.busy || candidate.status === 'promoted'} onClick={props.onTrial}>
              进程内试跑
            </button>
            {candidate.status === 'reproduced' ? (
              <button type="button" className="ghost" onClick={props.onCopy}>
                复制排查摘要
              </button>
            ) : null}
            {candidate.status === 'fixed' ? (
              <button type="button" className="primary" disabled={props.busy} onClick={props.onPromote}>
                {props.replaceFile ? '替换旧题入 L2' : '确认入 L2'}
              </button>
            ) : null}
            {candidate.status !== 'promoted' ? (
              <button type="button" className="ghost danger" disabled={props.busy} onClick={props.onReject}>
                忽略
              </button>
            ) : null}
          </div>
          {candidate.status === 'not_reproducible' ? (
            <div className="regen">
              <input
                placeholder="放行原因"
                value={props.forceReason}
                onChange={(event) => props.onForceReason(event.target.value)}
              />
              <button type="button" className="ghost" disabled={props.busy || !props.forceReason.trim()} onClick={props.onForce}>
                人工放行
              </button>
            </div>
          ) : null}
          {candidate.promoted_file ? <p className="muted">{candidate.promoted_file}</p> : null}
        </>
      ) : null}
    </section>
  )
}
