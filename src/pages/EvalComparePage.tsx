import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  compareEvalRuns,
  fetchEvalRuns,
  type EvalRunCompareResult,
  type EvalRunRecord,
} from '../lib/api'
import { evalRunSuiteLabel } from '../lib/evalLabels'
import './AiOpsPage.css'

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
          <div className="sub">9 维指标 Delta · 退化题与修复题定位</div>
        </div>
        <div className="actions">
          <select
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
              <h2 className="section-title">总览 Delta</h2>
              <div className="badge-row">
                <span className={`badge ${diff.pass_rate_delta >= 0 ? 'ok' : 'danger'} num`}>
                  总通过率 {diff.pass_rate_delta >= 0 ? '+' : ''}
                  {(diff.pass_rate_delta * 100).toFixed(1)}%
                </span>
                {diff.prompt_changed ? <span className="badge wait">Prompt / 裁判指纹已变化</span> : null}
                {diff.content_changed.length ? (
                  <span className="badge wait">{diff.content_changed.length} 道考题内容已修改</span>
                ) : null}
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
              {Object.entries(diff.metric_deltas).map(([m, val]) => (
                <div key={m} className="section-card" style={{ padding: 10 }}>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {m}
                  </div>
                  <div className="num" style={{ fontSize: 18, fontWeight: 700 }}>
                    {val.target != null ? `${(val.target * 100).toFixed(1)}%` : '—'}
                  </div>
                  <div
                    className="num"
                    style={{
                      fontSize: 12,
                      color: val.delta == null ? 'var(--text-3)' : val.delta >= 0 ? 'var(--ok-text, #22c55e)' : '#ef4444',
                    }}
                  >
                    {val.delta != null ? `${val.delta >= 0 ? '+' : ''}${(val.delta * 100).toFixed(1)}%` : '无对照'}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="layout">
            <section className="section-card">
              <div className="section-head">
                <h2 className="section-title">退化考题（{diff.regressions.length}）</h2>
              </div>
              {diff.regressions.length ? (
                <ul className="checkpoint-list">
                  {diff.regressions.map((r) => (
                    <li key={r.case_code} className="checkpoint-item">
                      <div>
                        <strong>
                          {r.p0 ? '🚨 ' : ''}
                          {r.case_code} · {r.case_title}
                        </strong>
                        <div className="muted">{r.fail_reasons.join(' · ') || r.domain}</div>
                      </div>
                      <span className="badge danger">退化</span>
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
              </div>
              {diff.fixes.length ? (
                <ul className="checkpoint-list">
                  {diff.fixes.map((f) => (
                    <li key={f.case_code} className="checkpoint-item">
                      <div>
                        <strong>
                          {f.case_code} · {f.case_title}
                        </strong>
                        <div className="muted">{f.domain}</div>
                      </div>
                      <span className="badge ok">已修复</span>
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
