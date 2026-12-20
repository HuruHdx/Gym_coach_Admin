import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import {
  compareEvalRuns,
  fetchEvalRuns,
  type EvalRunCompareResult,
  type EvalRunRecord,
} from '../lib/api'
import { EVAL_METRIC_LABEL, EVAL_NINE_METRICS, evalDomainLabel, evalRunSuiteLabel } from '../lib/evalLabels'
import './AiOpsPage.css'

const EPS = 0.0005

function fmtPct(v: number | null | undefined): string {
  if (v == null) return '—'
  return `${(v * 100).toFixed(1)}%`
}

function fmtDelta(v: number | null | undefined): string {
  if (v == null) return '无对照'
  if (Math.abs(v) < EPS) return '持平'
  return `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`
}

function deltaTone(v: number | null | undefined): 'up' | 'down' | 'flat' {
  if (v == null || Math.abs(v) < EPS) return 'flat'
  return v > 0 ? 'up' : 'down'
}

export function EvalComparePage() {
  const [params, setParams] = useSearchParams()
  const [runs, setRuns] = useState<EvalRunRecord[]>([])
  const [baseId, setBaseId] = useState<number>(Number(params.get('base_id') || 0))
  const [targetId, setTargetId] = useState<number>(Number(params.get('target_id') || 0))
  const [diff, setDiff] = useState<EvalRunCompareResult | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    void fetchEvalRuns(30).then((res) => {
      const done = res.items.filter((r) => r.status === 'completed')
      setRuns(done)
      if (!targetId && done[0]) setTargetId(done[0].id)
      if (!baseId && done[1]) setBaseId(done[1].id)
      else if (!baseId && done[0]) setBaseId(done[0].id)
    })
  }, [baseId, targetId])

  const loadDiff = useCallback(async () => {
    if (!baseId || !targetId) return
    setLoading(true)
    setError('')
    try {
      const out = await compareEvalRuns(baseId, targetId)
      setDiff(out)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '对比加载失败')
    } finally {
      setLoading(false)
    }
  }, [baseId, targetId])

  useEffect(() => {
    void loadDiff()
  }, [loadDiff])

  const baseRun = useMemo(() => runs.find((r) => r.id === baseId) || null, [runs, baseId])
  const targetRun = useMemo(() => runs.find((r) => r.id === targetId) || null, [runs, targetId])

  const metricRows = useMemo(() => {
    if (!diff) return []
    const entries = diff.metric_deltas || {}
    const orderedKeys: string[] = []
    for (const [k] of EVAL_NINE_METRICS) {
      if (k in entries) orderedKeys.push(k)
    }
    for (const k of Object.keys(entries)) {
      if (!orderedKeys.includes(k)) orderedKeys.push(k)
    }
    return orderedKeys.map((key) => {
      const val = entries[key]
      const label = EVAL_METRIC_LABEL[key] || key
      return {
        key,
        label,
        base: val?.base ?? null,
        target: val?.target ?? null,
        delta: val?.delta ?? null,
        basePct: val?.base != null ? Number((val.base * 100).toFixed(1)) : 0,
        targetPct: val?.target != null ? Number((val.target * 100).toFixed(1)) : 0,
        tone: deltaTone(val?.delta),
      }
    })
  }, [diff])

  const overallTone = deltaTone(diff?.pass_rate_delta)

  return (
    <div className="eval-center" style={{ overflowY: 'auto', paddingRight: 4 }}>
      <div className="head">
        <div>
          <div className="eyebrow">
            <Link to="/eval" style={{ color: 'inherit', textDecoration: 'none' }}>
              ← 返回评测中心
            </Link>
          </div>
          <h1>评测运行对比</h1>
          <div className="sub">9 维能力雷达与变化定位 · 退化题与修复题直达</div>
        </div>
        <div className="compare-pickers">
          <select
            className="toolbar-select"
            aria-label="选择基线运行"
            value={baseId || ''}
            onChange={(e) => {
              const next = Number(e.target.value)
              setBaseId(next)
              setParams({ base_id: String(next), target_id: String(targetId) })
            }}
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                基线 #{r.id} · {evalRunSuiteLabel(r.suite)} · {(r.pass_rate * 100).toFixed(1)}%
              </option>
            ))}
          </select>
          <span className="muted">→</span>
          <select
            className="toolbar-select"
            aria-label="选择当前运行"
            value={targetId || ''}
            onChange={(e) => {
              const next = Number(e.target.value)
              setTargetId(next)
              setParams({ base_id: String(baseId), target_id: String(next) })
            }}
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                当前 #{r.id} · {evalRunSuiteLabel(r.suite)} · {(r.pass_rate * 100).toFixed(1)}%
              </option>
            ))}
          </select>
        </div>
      </div>

      {error ? <div className="state error">{error}</div> : null}
      {loading ? <div className="state">对比计算中…</div> : null}

      {diff ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="section-card">
            <div className="section-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <h2 className="section-title">9 维能力对比</h2>
                {baseRun && targetRun ? (
                  <span className="muted num">
                    总通过率 {fmtPct(baseRun.pass_rate)} → {fmtPct(targetRun.pass_rate)}
                  </span>
                ) : null}
              </div>
              <div className="badge-row">
                <span
                  className={`badge num ${
                    overallTone === 'up' ? 'ok' : overallTone === 'down' ? 'danger' : ''
                  }`}
                >
                  总通过率 {fmtDelta(diff.pass_rate_delta)}
                </span>
                {diff.prompt_changed ? <span className="badge wait">Prompt / 裁判指纹已变化</span> : null}
                {diff.content_changed.length ? (
                  <span className="badge wait">{diff.content_changed.length} 道考题内容已修改</span>
                ) : null}
              </div>
            </div>

            <div className="compare-overview">
              <div className="compare-radar-box">
                <div className="compare-radar-chart">
                  <ResponsiveContainer width="100%" height={270}>
                    <RadarChart data={metricRows} outerRadius="72%">
                      <PolarGrid stroke="rgba(148, 163, 184, 0.22)" />
                      <PolarAngleAxis
                        dataKey="label"
                        tick={{ fill: '#94a3b8', fontSize: 11 }}
                      />
                      <PolarRadiusAxis
                        angle={90}
                        domain={[0, 100]}
                        tick={false}
                        axisLine={false}
                      />
                      <Radar
                        name={`基线 #${baseId}`}
                        dataKey="basePct"
                        stroke="#94a3b8"
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                        fill="#94a3b8"
                        fillOpacity={0.12}
                      />
                      <Radar
                        name={`当前 #${targetId}`}
                        dataKey="targetPct"
                        stroke="#22c55e"
                        strokeWidth={2}
                        fill="#22c55e"
                        fillOpacity={0.22}
                      />
                      <Tooltip
                        contentStyle={{
                          background: 'var(--surface-2, #151b23)',
                          border: '1px solid var(--line-strong, #2b3440)',
                          borderRadius: 8,
                          fontSize: 12,
                          color: 'var(--text-1, #f1f5f9)',
                        }}
                        formatter={(value, name) => [`${value}%`, String(name)]}
                      />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
                <div className="compare-legend">
                  <span className="compare-legend-item">
                    <i className="swatch base" />
                    基线 #{baseId}
                  </span>
                  <span className="compare-legend-item">
                    <i className="swatch target" />
                    当前 #{targetId}
                  </span>
                </div>
              </div>

              <div className="compare-metrics-grid">
                {metricRows.map((m) => (
                  <div key={m.key} className={`compare-metric-card tone-${m.tone}`}>
                    <div className="compare-metric-top">
                      <span className="compare-metric-name">{m.label}</span>
                      <span className={`compare-delta tone-${m.tone} num`}>{fmtDelta(m.delta)}</span>
                    </div>
                    <div className="compare-metric-vals num">
                      <span className="compare-metric-now">{fmtPct(m.target)}</span>
                      {m.base != null ? (
                        <span className="compare-metric-base">基线 {fmtPct(m.base)}</span>
                      ) : null}
                    </div>
                    <div className="compare-bars" aria-hidden="true">
                      <div className="compare-bar-track">
                        <div className="compare-bar-base" style={{ width: `${m.basePct}%` }} />
                        <div
                          className={`compare-bar-target tone-${m.tone}`}
                          style={{ width: `${m.targetPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="compare-case-grid">
            <section className="section-card">
              <div className="section-head">
                <h2 className="section-title">退化考题（{diff.regressions.length}）</h2>
                {diff.regressions.length ? <span className="muted">点击直达当前运行详情</span> : null}
              </div>
              {diff.regressions.length ? (
                <ul className="checkpoint-list">
                  {diff.regressions.map((r) => (
                    <li key={r.case_code}>
                      <Link
                        className="checkpoint-item compare-case-link"
                        to={`/eval/runs/${targetId}?case=${encodeURIComponent(r.case_code)}`}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="compare-case-title">
                            {r.p0 ? '🚨 ' : ''}
                            {r.case_code} · {r.case_title}
                          </div>
                          <div className="muted">{r.fail_reasons.join(' · ') || evalDomainLabel(r.domain)}</div>
                        </div>
                        <span className="badge danger">退化</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="muted">无退化考题 🎉</div>
              )}
            </section>

            <section className="section-card">
              <div className="section-head">
                <h2 className="section-title">修复考题（{diff.fixes.length}）</h2>
                {diff.fixes.length ? <span className="muted">点击直达当前运行详情</span> : null}
              </div>
              {diff.fixes.length ? (
                <ul className="checkpoint-list">
                  {diff.fixes.map((f) => (
                    <li key={f.case_code}>
                      <Link
                        className="checkpoint-item compare-case-link"
                        to={`/eval/runs/${targetId}?case=${encodeURIComponent(f.case_code)}`}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="compare-case-title">
                            {f.case_code} · {f.case_title}
                          </div>
                          <div className="muted">{evalDomainLabel(f.domain)}</div>
                        </div>
                        <span className="badge ok">已修复</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="muted">暂无新增修复</div>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </div>
  )
}
