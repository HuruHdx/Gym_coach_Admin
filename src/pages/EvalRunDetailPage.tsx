import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  fetchEvalRunDetail,
  rejudgeEvalRunItem,
  type EvalRunItemRecord,
  type EvalRunRecord,
} from '../lib/api'
import { EVAL_METRIC_LABEL, evalDomainLabel, evalRunSuiteLabel, visibleAssertText } from '../lib/evalLabels'
import './AiOpsPage.css'

const VERDICT_LABEL: Record<string, string> = {
  pass: '门禁通过 PASS',
  warn: '预警 WARN',
  fail: '未过门禁 FAIL',
  pending: '运行中',
}

export function EvalRunDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const metricQuery = searchParams.get('metric') || ''
  const caseQuery = searchParams.get('case') || ''
  const runId = Number(id || 0)
  const [run, setRun] = useState<EvalRunRecord | null>(null)
  const [items, setItems] = useState<EvalRunItemRecord[]>([])
  const [selectedCode, setSelectedCode] = useState<string>(caseQuery)
  const [filterMode, setFilterMode] = useState<'all' | 'failed' | 'p0'>(
    searchParams.get('failed') === '1' || metricQuery ? 'failed' : 'all',
  )
  const [domainFilter, setDomainFilter] = useState<string>('all')
  const [metricFilter, setMetricFilter] = useState(metricQuery)
  const [loading, setLoading] = useState(true)
  const [rejudgingId, setRejudgingId] = useState<number | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!runId) return
    setLoading(true)
    setError('')
    try {
      const res = await fetchEvalRunDetail(runId)
      setRun(res.run)
      setItems(res.items)
      if (!selectedCode && res.items.length) {
        const firstFail = res.items.find((i) => !i.passed) || res.items[0]
        setSelectedCode(firstFail.case_code)
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '加载评测详情失败')
    } finally {
      setLoading(false)
    }
  }, [runId, selectedCode])

  useEffect(() => {
    void load()
  }, [load])

  const domains = useMemo(
    () => Array.from(new Set(items.map((i) => i.domain).filter(Boolean))),
    [items],
  )

  const groupedCases = useMemo(() => {
    const failsMetric = (samples: EvalRunItemRecord[], metric: string) =>
      samples.some((sample) => {
        const details = sample.assertions_detail || []
        if (details.some((row) => row.metric === metric && row.pass === false)) return true
        return sample.domain === metric && !sample.passed
      })
    const map = new Map<string, EvalRunItemRecord[]>()
    for (const it of items) {
      if (domainFilter !== 'all' && it.domain !== domainFilter) continue
      const arr = map.get(it.case_code) || []
      arr.push(it)
      map.set(it.case_code, arr)
    }
    const list = Array.from(map.entries()).map(([code, samples]) => ({
      code,
      title: samples[0]?.case_title || code,
      domain: samples[0]?.domain || 'other',
      p0: samples.some((s) => s.p0),
      allPassed: samples.every((s) => s.passed),
      passCount: samples.filter((s) => s.passed).length,
      samples,
    }))
    return list.filter((g) => {
      if (metricFilter && !failsMetric(g.samples, metricFilter)) return false
      if (filterMode === 'failed') return !g.allPassed
      if (filterMode === 'p0') return g.p0
      return true
    })
  }, [items, domainFilter, filterMode, metricFilter])

  const activeSamples = useMemo(() => {
    const match = groupedCases.find((g) => g.code === selectedCode)
    return (match || groupedCases[0])?.samples || []
  }, [groupedCases, selectedCode])

  async function onRejudge(itemId: number) {
    setRejudgingId(itemId)
    setError('')
    try {
      const updated = await rejudgeEvalRunItem(itemId, 'qwen4-max')
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '复判失败')
    } finally {
      setRejudgingId(null)
    }
  }

  return (
    <div className="eval-center" style={{ overflowY: 'auto', paddingRight: 4 }}>
      <div className="head">
        <div>
          <div className="eyebrow">
            <Link to="/eval" style={{ color: 'inherit', textDecoration: 'none' }}>
              ← 返回评测中心
            </Link>
          </div>
          <h1>
            运行 #{runId} {run ? `· ${evalRunSuiteLabel(run.suite)}` : ''}
          </h1>
          <div className="sub num">
            {run ? (
              <>
                通过 {run.passed_cases}/{run.total_cases} ({(run.pass_rate * 100).toFixed(1)}%)
                {run.pass_power_k != null ? ` · pass^${run.repeat_count} ${(run.pass_power_k * 100).toFixed(1)}%` : ''}
                {run.pass_at_k != null ? ` · pass@${run.repeat_count} ${(run.pass_at_k * 100).toFixed(1)}%` : ''}
                {run.prompt_hash ? ` · hash ${run.prompt_hash}` : ''}
              </>
            ) : loading ? (
              '加载中…'
            ) : (
              '无数据'
            )}
          </div>
        </div>
        {run ? (
          <div className="actions">
            <span className={`badge ${run.gate_verdict === 'pass' ? 'ok' : run.gate_verdict === 'warn' ? 'wait' : 'danger'}`}>
              {VERDICT_LABEL[run.gate_verdict] || run.gate_verdict}
            </span>
            <Link className="ghost" to={`/eval/compare?target_id=${run.id}`}>
              对比历史运行
            </Link>
          </div>
        ) : null}
      </div>

      {error ? <div className="state error">{error}</div> : null}

      {run?.status === 'failed' ? (
        <div className="complaint-box" role="alert" style={{ marginBottom: 12 }}>
          <strong>这次评测失败了，没有完整成绩单。</strong>
          <span>{run.error || '未记录失败原因'}</span>
        </div>
      ) : null}

      {run?.status === 'canceled' ? (
        <div className="section-card" style={{ marginBottom: 12 }}>
          <strong>这次评测已取消。</strong>
          <div className="muted">{run.error || '已停止，未出分。'}</div>
        </div>
      ) : null}

      {run?.gate_reasons?.length ? (
        <div className="complaint-box" style={{ marginBottom: 12 }}>
          <strong>门禁判定：</strong>
          {run.gate_reasons.join('；')}
        </div>
      ) : null}

      <div className="layout">
        <section className="panel">
          <div className="panel-head">
            <strong>考题列表（{groupedCases.length}）</strong>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className={`chip ${filterMode === 'all' ? 'on' : ''}`} onClick={() => setFilterMode('all')}>
                全部
              </button>
              <button type="button" className={`chip ${filterMode === 'failed' ? 'on' : ''}`} onClick={() => setFilterMode('failed')}>
                仅失败
              </button>
              <button type="button" className={`chip ${filterMode === 'p0' ? 'on' : ''}`} onClick={() => setFilterMode('p0')}>
                P0
              </button>
            </div>
          </div>
          {metricFilter ? (
            <div className="metric-filter-note">
              正在看「{EVAL_METRIC_LABEL[metricFilter] || metricFilter}」里没通过的题
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  setMetricFilter('')
                  setFilterMode('all')
                  const next = new URLSearchParams(searchParams)
                  next.delete('metric')
                  next.delete('failed')
                  setSearchParams(next, { replace: true })
                }}
              >
                清除筛选
              </button>
            </div>
          ) : null}
          {domains.length > 1 ? (
            <div className="domain-filter">
              <select
                className="toolbar-select"
                value={domainFilter}
                aria-label="按领域筛选"
                onChange={(e) => setDomainFilter(e.target.value)}
              >
                <option value="all">全领域</option>
                {domains.map((d) => (
                  <option key={d} value={d}>
                    {evalDomainLabel(d)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="list">
            {groupedCases.map((g) => (
              <button
                key={g.code}
                type="button"
                className={`row ${activeSamples[0]?.case_code === g.code ? 'on' : ''}`}
                onClick={() => setSelectedCode(g.code)}
              >
                <div>
                  <div className="row-title">
                    {g.p0 ? '🚨 ' : ''}
                    {g.title}
                  </div>
                  <div className="row-meta num">
                    {g.code} · {evalDomainLabel(g.domain)} · {g.passCount}/{g.samples.length} 通过
                  </div>
                </div>
                <span className={`badge ${g.allPassed ? 'ok' : 'danger'}`}>{g.allPassed ? '通过' : '失败'}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="review-pane">
          {activeSamples.map((sample, sIdx) => (
            <div key={sample.id} className="section-card">
              <div className="section-head">
                <h2 className="section-title">
                  {activeSamples.length > 1 ? `第 ${sIdx + 1} 次采样 · ` : ''}
                  {sample.case_code}
                </h2>
                <div className="badge-row">
                  <span className={`badge ${sample.passed ? 'ok' : 'danger'}`}>{sample.passed ? 'PASS' : 'FAIL'}</span>
                  {sample.latency_ms != null ? <span className="meta-chip num">{sample.latency_ms}ms</span> : null}
                  {sample.route ? <span className="meta-chip">{sample.route}</span> : null}
                  {sample.raw_metadata?.langfuse?.trace_url ? (
                    <a
                      className="langfuse-btn"
                      href={sample.raw_metadata.langfuse.trace_url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Langfuse ↗
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="ghost"
                    disabled={rejudgingId === sample.id}
                    onClick={() => void onRejudge(sample.id)}
                  >
                    {rejudgingId === sample.id ? '复判中…' : '用 qwen4-max 复判'}
                  </button>
                </div>
              </div>

              {sample.raw_metadata?.tool_calls?.length ? (
                <div className="meta-bar" style={{ marginBottom: 8 }}>
                  <span className="muted" style={{ fontSize: 12 }}>
                    工具链路：
                  </span>
                  {sample.raw_metadata.tool_calls.map((tc, tcIdx) => (
                    <span key={`${tc}-${tcIdx}`} className="meta-chip num">
                      {tc}
                    </span>
                  ))}
                </div>
              ) : null}

              {sample.fail_reasons?.length ? (
                <div className="meta-bar" style={{ marginBottom: 8 }}>
                  {sample.fail_reasons.map((r) => (
                    <span key={r} className="badge danger">
                      {r}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="thread">
                {sample.raw_metadata?.turns?.length ? (
                  sample.raw_metadata.turns.map((t, idx) => {
                    const turnNo = t.turn ?? (t.index != null ? t.index + 1 : idx + 1)
                    const confirm = t.profile_confirm_card
                    const confirmLine = confirm
                      ? `确认卡《${confirm.title || '未命名'}》：${(confirm.items || [])
                          .map((item) => `${item.title || ''}(${item.subtitle || ''})`)
                          .join('、')}`
                      : ''
                    const cardLine =
                      t.card_title && t.card_items?.length ? t.card_items.join(' · ') : ''
                    return (
                    <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div className="bubble user">
                        <div className="bubble-role">第 {turnNo} 轮 用户</div>
                        <div>{t.user || t.text || '（无文本）'}</div>
                      </div>
                      <div className="bubble assistant">
                        <div className="bubble-role">
                          教练 {t.route ? `· ${t.route}` : ''}
                          {t.card_title ? ` · 出卡《${t.card_title}》` : ''}
                        </div>
                        <div style={{ whiteSpace: 'pre-wrap' }}>{t.answer || t.text_block || '（无文本）'}</div>
                        {confirmLine ? (
                          <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
                            {confirmLine}
                          </div>
                        ) : null}
                        {cardLine ? (
                          <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>
                            {cardLine}
                          </div>
                        ) : null}
                      </div>
                    </div>
                    )
                  })
                ) : (
                  <>
                    <div className="bubble user">
                      <div className="bubble-role">提问</div>
                      <div>{sample.question}</div>
                    </div>
                    <div className="bubble assistant">
                      <div className="bubble-role">模型输出</div>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{sample.answer || '（无文本）'}</div>
                    </div>
                  </>
                )}
              </div>

              <div style={{ marginTop: 10 }}>
                <strong>逐条断言（{sample.assertions_detail.length}）</strong>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                  {sample.assertions_detail.map((a, aIdx) => {
                    const reason = String(a.reason || '').trim()
                    const checkpoint = String(a.value || '').trim()
                    const showJudge = a.type === 'llm-rubric' && Boolean(reason)
                    const showCheckpoint =
                      Boolean(checkpoint) && !checkpoint.includes('file://') && !checkpoint.endsWith('.js')
                    const scoreLabel = a.score != null ? ` · ${a.score} 分` : ''
                    return (
                      <div key={aIdx} className={`assert-line ${a.pass ? '' : 'fail'}`}>
                        {showJudge ? (
                          <>
                            <div>
                              {a.pass ? '✅' : '❌'} 裁判理由{scoreLabel}：{reason}
                            </div>
                            {showCheckpoint ? (
                              <details>
                                <summary>查看评分标准</summary>
                                <div>{checkpoint}</div>
                              </details>
                            ) : null}
                          </>
                        ) : (
                          <div>
                            {a.pass ? '✅' : '❌'} {visibleAssertText(a)}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              {sample.rejudge_result ? (
                <div className="diag-box" style={{ marginTop: 10 }}>
                  <div>
                    <strong>复判 ({sample.rejudge_result.model})：</strong>
                    <span className={`badge ${sample.rejudge_result.pass ? 'ok' : 'danger'}`}>
                      {sample.rejudge_result.pass ? 'PASS' : 'FAIL'} · 分数 {sample.rejudge_result.score}
                    </span>
                  </div>
                  <div className="muted" style={{ marginTop: 4 }}>
                    {sample.rejudge_result.reason}
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}
