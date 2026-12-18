import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  fetchOverview,
  fetchRuntimeAnomalies,
  fetchRuntimeOverview,
  mediaSrc,
  type OverviewStats,
  type RuntimeAnomaliesResult,
  type RuntimeDays,
  type RuntimeOverview,
} from '../lib/api'
import './DashboardPage.css'

type DashView = 'runtime' | 'assets'
type AnomalyKind = 'all' | 'tool_error' | 'verify_reject' | 'fallback' | 'slow'

const DAYS_OPTIONS: Array<{ value: RuntimeDays; label: string }> = [
  { value: 1, label: '24h' },
  { value: 7, label: '7天' },
  { value: 30, label: '30天' },
]

const ANOMALY_FILTERS: Array<{ value: AnomalyKind; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'tool_error', label: '工具报错' },
  { value: 'verify_reject', label: '3A打回' },
  { value: 'fallback', label: '降级' },
  { value: 'slow', label: '慢请求' },
]

const MODEL_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)']

function heatClass(pct: number) {
  if (pct >= 80) return 'heat hot'
  if (pct >= 40) return 'heat mid'
  return 'heat'
}

function formatMsAsSec(ms: number | null | undefined): string {
  if (ms == null) return '—'
  return `${(ms / 1000).toFixed(1)} s`
}

function formatTokens(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—'
  return Math.round(n).toLocaleString()
}

function formatCost(n: number | null | undefined): string {
  if (n == null) return '—'
  if (n > 0 && n < 0.01) return `¥ ${n.toFixed(4)}`
  return `¥ ${n.toFixed(2)}`
}

function formatDelta(pct: number | null | undefined): { text: string; tone: 'up' | 'down' | 'flat' } | null {
  if (pct == null) return null
  if (pct === 0) return { text: '0% 同比上期', tone: 'flat' }
  const sign = pct > 0 ? '+' : ''
  return {
    text: `${sign}${pct.toFixed(1)}% 同比上期`,
    tone: pct > 0 ? 'up' : 'down',
  }
}

/** 库内 naive UTC（无 Z/偏移）按 UTC 解析后再转本地显示。 */
function parseUtcIso(iso: string): Date {
  const s = iso.trim()
  if (/[zZ]$/.test(s) || /[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s)
  return new Date(`${s}Z`)
}

function formatClock(iso: string | null): string {
  if (!iso) return '—'
  const d = parseUtcIso(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19) || iso
  return d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function tagToneClass(tone: string): string {
  if (tone === 'danger') return 'danger'
  return 'warn'
}

export function DashboardPage() {
  const navigate = useNavigate()
  const [view, setView] = useState<DashView>('runtime')
  const [days, setDays] = useState<RuntimeDays>(7)
  const [anomalyKind, setAnomalyKind] = useState<AnomalyKind>('all')
  const [detailText, setDetailText] = useState<string | null>(null)

  const [runtime, setRuntime] = useState<RuntimeOverview | null>(null)
  const [anomalies, setAnomalies] = useState<RuntimeAnomaliesResult | null>(null)
  const [runtimeLoading, setRuntimeLoading] = useState(true)
  const [runtimeError, setRuntimeError] = useState('')
  const [anomaliesLoading, setAnomaliesLoading] = useState(false)

  const [assets, setAssets] = useState<OverviewStats | null>(null)
  const [assetsLoading, setAssetsLoading] = useState(false)
  const [assetsError, setAssetsError] = useState('')
  const [assetsLoaded, setAssetsLoaded] = useState(false)

  useEffect(() => {
    if (view !== 'runtime') return
    let alive = true
    setRuntimeLoading(true)
    setRuntimeError('')
    fetchRuntimeOverview(days)
      .then((ov) => {
        if (!alive) return
        setRuntime(ov)
      })
      .catch((err: unknown) => {
        if (!alive) return
        setRuntimeError(err instanceof Error ? err.message : '加载运行监控失败')
        setRuntime(null)
      })
      .finally(() => {
        if (alive) setRuntimeLoading(false)
      })
    return () => {
      alive = false
    }
  }, [view, days])

  useEffect(() => {
    if (view !== 'runtime') return
    let alive = true
    setAnomaliesLoading(true)
    fetchRuntimeAnomalies({ days, kind: anomalyKind, limit: 50 })
      .then((an) => {
        if (alive) setAnomalies(an)
      })
      .catch(() => {
        if (alive) setAnomalies({ items: [], counts: { all: 0, tool_error: 0, verify_reject: 0, fallback: 0, slow: 0 } })
      })
      .finally(() => {
        if (alive) setAnomaliesLoading(false)
      })
    return () => {
      alive = false
    }
  }, [view, days, anomalyKind])

  useEffect(() => {
    if (view !== 'assets' || assetsLoaded) return
    let alive = true
    setAssetsLoading(true)
    setAssetsError('')
    fetchOverview()
      .then((res) => {
        if (alive) {
          setAssets(res)
          setAssetsLoaded(true)
        }
      })
      .catch((err: unknown) => {
        if (alive) setAssetsError(err instanceof Error ? err.message : '加载内容资产失败')
      })
      .finally(() => {
        if (alive) setAssetsLoading(false)
      })
    return () => {
      alive = false
    }
  }, [view, assetsLoaded])

  const kpi = runtime?.kpi
  const delta = formatDelta(kpi?.requests_delta_pct)
  const sparkData = useMemo(
    () => (runtime?.daily_series || []).map((d) => ({ v: d.requests, label: d.label })),
    [runtime],
  )
  const trendData = useMemo(
    () =>
      (runtime?.daily_series || []).map((d) => ({
        label: d.label,
        requests: d.requests,
        cost: Number(d.cost_cny.toFixed(4)),
      })),
    [runtime],
  )
  const modelDisplay = useMemo(() => {
    const models = runtime?.model_breakdown || []
    if (models.length <= 3) return models
    const top = models.slice(0, 2)
    const rest = models.slice(2)
    return [
      ...top,
      {
        model: '其他',
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: rest.reduce((s, m) => s + m.total_tokens, 0),
        cost_cny: rest.reduce((s, m) => s + m.cost_cny, 0),
        share_pct: rest.reduce((s, m) => s + m.share_pct, 0),
      },
    ]
  }, [runtime?.model_breakdown])

  const tools = runtime?.tool_health || []
  const maxToolMs = Math.max(1, ...tools.map((t) => t.avg_ms || 0))
  const t = assets?.totals
  const emptyRuntime = !runtimeLoading && !runtimeError && (kpi?.total_requests ?? 0) === 0

  return (
    <div className="dash">
      <div className="dash-head">
        <div className="dash-head-left">
          <h1>工作台</h1>
          <div className="seg" role="tablist" aria-label="工作台视图">
            <button
              type="button"
              role="tab"
              className={view === 'runtime' ? 'on' : ''}
              aria-selected={view === 'runtime'}
              onClick={() => setView('runtime')}
            >
              AI 运行与成本
            </button>
            <button
              type="button"
              role="tab"
              className={view === 'assets' ? 'on' : ''}
              aria-selected={view === 'assets'}
              onClick={() => setView('assets')}
            >
              内容资产
            </button>
          </div>
        </div>
        {view === 'runtime' ? (
          <div className="seg days" role="tablist" aria-label="时间窗">
            {DAYS_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="tab"
                className={days === opt.value ? 'on' : ''}
                aria-selected={days === opt.value}
                onClick={() => setDays(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        ) : (
          <button type="button" className="cta-primary" onClick={() => navigate('/studio')}>
            打开内容工坊 →
          </button>
        )}
      </div>

      {view === 'runtime' ? (
        <>
          {runtimeLoading ? <div className="state">加载运行监控…</div> : null}
          {runtimeError ? <div className="state error">{runtimeError}</div> : null}
          {emptyRuntime ? (
            <div className="empty-hero">
              <strong>暂无 H5 对话数据</strong>
              <p>选定时间窗内还没有对话主链记录。有真实流量后会自动汇总请求、费用与异常。</p>
            </div>
          ) : null}

          {kpi ? (
            <section className="kpi-row" aria-label="运行 KPI">
              <article className="kpi-card">
                <div className="kpi-label">H5 对话请求</div>
                <div className="kpi-value num">{kpi.total_requests.toLocaleString()} 次</div>
                <div className="kpi-foot">
                  {delta ? <span className={`delta ${delta.tone}`}>{delta.text}</span> : <span className="muted">暂无环比</span>}
                  <div className="spark" aria-hidden="true">
                    {sparkData.some((d) => d.v > 0) ? (
                      <ResponsiveContainer width="100%" height={36}>
                        <ComposedChart data={sparkData} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                          <Line
                            type="monotone"
                            dataKey="v"
                            stroke="var(--chart-line)"
                            strokeWidth={1.5}
                            dot={false}
                            isAnimationActive={false}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    ) : null}
                  </div>
                </div>
              </article>

              <article className="kpi-card">
                <div className="kpi-label">预估总费用</div>
                <div className="kpi-value num">{formatCost(kpi.estimated_cost_cny)}</div>
                <div className="kpi-sub muted">
                  单次均耗 <span className="num">{formatTokens(kpi.avg_tokens_per_request)}</span> Token
                </div>
              </article>

              <article className="kpi-card">
                <div className="kpi-label">响应耗时 P95</div>
                <div className="kpi-value num">{formatMsAsSec(kpi.p95_ms)}</div>
                <div className="kpi-sub muted">
                  P50 <span className="num">{formatMsAsSec(kpi.p50_ms)}</span>
                </div>
              </article>

              <article className="kpi-card">
                <div className="kpi-label">工具异常与护栏</div>
                <div className="kpi-value num">{`${(kpi.tool_error_rate * 100).toFixed(1)}%`}</div>
                <div className="kpi-sub">
                  <span className={`soft-pill ${kpi.verify_reject_count || kpi.fallback_count ? 'warn' : 'ok'}`}>
                    3A 自愈 {kpi.verify_reject_count} 次 · 降级 {kpi.fallback_count} 次
                  </span>
                </div>
              </article>
            </section>
          ) : null}

          {runtime ? (
            <>
              <section className="mid-grid">
                <article className="panel chart-panel">
                  <div className="panel-head">
                    <div className="panel-title">请求量与费用趋势</div>
                  </div>
                  <div className="chart-body">
                    {trendData.length ? (
                      <ResponsiveContainer width="100%" height={260}>
                        <ComposedChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 6" stroke="var(--line)" vertical={false} />
                          <XAxis
                            dataKey="label"
                            tick={{ fill: 'var(--text-3)', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            yAxisId="req"
                            tick={{ fill: 'var(--text-3)', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                            width={36}
                          />
                          <YAxis
                            yAxisId="cost"
                            orientation="right"
                            tick={{ fill: 'var(--text-3)', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                            width={40}
                            tickFormatter={(v: number) => `¥${v}`}
                          />
                          <Tooltip
                            contentStyle={{
                              border: '1px solid var(--line)',
                              borderRadius: 10,
                              background: 'color-mix(in srgb, var(--surface) 92%, transparent)',
                              backdropFilter: 'blur(8px)',
                              boxShadow: 'none',
                              fontSize: 12,
                            }}
                            formatter={(value, name) => {
                              const n = typeof value === 'number' ? value : Number(value)
                              if (name === 'cost') return [formatCost(n), '费用']
                              return [Number.isFinite(n) ? n.toLocaleString() : '—', '请求']
                            }}
                            labelFormatter={(label) => String(label)}
                          />
                          <Bar
                            yAxisId="req"
                            dataKey="requests"
                            fill="var(--chart-bar)"
                            activeBar={{ fill: 'var(--chart-bar-hover)' }}
                            radius={[6, 6, 0, 0]}
                            maxBarSize={28}
                          />
                          <Line
                            yAxisId="cost"
                            type="monotone"
                            dataKey="cost"
                            stroke="var(--chart-line)"
                            strokeWidth={2}
                            dot={false}
                            activeDot={{ r: 4 }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="panel-empty">暂无趋势数据</div>
                    )}
                  </div>
                </article>

                <article className="panel">
                  <div className="panel-head">
                    <div className="panel-title">模型费用分布</div>
                  </div>
                  <div className="model-body">
                    {modelDisplay.length ? (
                      <>
                        <div className="stack-bar" aria-hidden="true">
                          {modelDisplay.map((m, i) => (
                            <span
                              key={m.model}
                              style={{
                                width: `${Math.max(m.share_pct, 0)}%`,
                                background: MODEL_COLORS[i % MODEL_COLORS.length],
                              }}
                              title={`${m.model} ${m.share_pct.toFixed(0)}%`}
                            />
                          ))}
                        </div>
                        <ul className="model-list">
                          {modelDisplay.map((m, i) => (
                            <li key={m.model}>
                              <span
                                className="dot"
                                style={{ background: MODEL_COLORS[i % MODEL_COLORS.length] }}
                              />
                              <span className="model-name">{m.model}</span>
                              <span className="num model-share">{m.share_pct.toFixed(0)}%</span>
                              <span className="num model-cost">{formatCost(m.cost_cny)}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      <div className="panel-empty">暂无模型用量</div>
                    )}
                  </div>
                </article>
              </section>

              <section className="bot-grid">
                <article className="panel">
                  <div className="panel-head">
                    <div className="panel-title">工具健康度</div>
                  </div>
                  {tools.length ? (
                    <table className="tool-table">
                      <thead>
                        <tr>
                          <th>工具名</th>
                          <th>调用次数</th>
                          <th>异常 · 自愈</th>
                          <th>平均耗时</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tools.map((tool) => (
                          <tr key={tool.tool_name}>
                            <td>
                              <code>{tool.tool_name}</code>
                            </td>
                            <td className="num">{tool.calls.toLocaleString()}</td>
                            <td className="num">
                              {tool.error_count}
                              <span className="sep">/</span>
                              {tool.reject_count}
                            </td>
                            <td>
                              <div className="latency">
                                <span className="num">
                                  {tool.avg_ms != null ? `${tool.avg_ms.toLocaleString()} ms` : '—'}
                                </span>
                                <span className="lat-bar" aria-hidden="true">
                                  <i
                                    style={{
                                      width: `${tool.avg_ms != null ? Math.max(8, (tool.avg_ms / maxToolMs) * 100) : 0}%`,
                                    }}
                                  />
                                </span>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="panel-empty">暂无工具调用</div>
                  )}
                </article>

                <article className="panel">
                  <div className="panel-head">
                    <div className="panel-title">异常对话雷达</div>
                    <div className="seg tiny" role="tablist" aria-label="异常筛选">
                      {ANOMALY_FILTERS.map((f) => (
                        <button
                          key={f.value}
                          type="button"
                          role="tab"
                          className={anomalyKind === f.value ? 'on' : ''}
                          aria-selected={anomalyKind === f.value}
                          onClick={() => setAnomalyKind(f.value)}
                        >
                          {f.label}
                          {anomalies?.counts ? (
                            <span className="num">
                              {f.value === 'all' ? anomalies.counts.all : anomalies.counts[f.value]}
                            </span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className={`anomaly-list${anomaliesLoading ? ' is-loading' : ''}`}>
                    {anomaliesLoading && !anomalies?.items?.length ? (
                      <div className="panel-empty">筛选中…</div>
                    ) : null}
                    {(anomalies?.items || []).map((item) => (
                      <div className="anomaly-row" key={`${item.trace_id}-${item.created_at}`}>
                        <div className="anomaly-main">
                          <span className="anomaly-time num">{formatClock(item.created_at)}</span>
                          <span className="anomaly-text" title={item.user_text}>
                            用户：{item.user_text || '（无原文）'}
                          </span>
                          <span className="anomaly-tags">
                            {item.tags.map((tag) => (
                              <span key={`${tag.kind}-${tag.label}`} className={`tag-pill ${tagToneClass(tag.tone)}`}>
                                {tag.label}
                              </span>
                            ))}
                          </span>
                        </div>
                        {item.langfuse_url ? (
                          <a className="anomaly-link" href={item.langfuse_url} target="_blank" rel="noreferrer">
                            Langfuse ↗
                          </a>
                        ) : (
                          <button
                            type="button"
                            className="anomaly-link"
                            onClick={() => setDetailText(item.detail || '暂无详情')}
                          >
                            详情
                          </button>
                        )}
                      </div>
                    ))}
                    {!anomaliesLoading && !anomalies?.items?.length ? (
                      <div className="panel-empty">当前筛选下没有异常对话</div>
                    ) : null}
                  </div>
                </article>
              </section>
            </>
          ) : null}
        </>
      ) : null}

      {view === 'assets' ? (
        <>
          {assetsLoading ? <div className="state">加载内容资产…</div> : null}
          {assetsError ? <div className="state error">{assetsError}</div> : null}

          {t ? (
            <section className="stats stats-4" aria-label="核心待办">
              <button
                type="button"
                className="stat"
                onClick={() => navigate('/exercises?scope=active&coach_core=true')}
              >
                <div className="stat-label">H5 精选主力</div>
                <div className="stat-value num">{t.coach_core.toLocaleString()}</div>
                <div className="stat-meta">
                  有图 <span className="num">{(t.core_with_media ?? 0).toLocaleString()}</span>
                  （缺图{' '}
                  <span className={`num ${(t.core_missing_media ?? 0) > 0 ? 'soft-miss' : ''}`}>
                    {(t.core_missing_media ?? 0).toLocaleString()}
                  </span>
                  ）· 动态示范 <span className="num">{(t.core_with_demo ?? 0).toLocaleString()}</span>
                </div>
              </button>
              <button type="button" className="stat" onClick={() => navigate('/plans')}>
                <div className="stat-label">已发布计划动作</div>
                <div className="stat-value num">{(t.plan_rows_total ?? 0).toLocaleString()}</div>
                <div className={`stat-meta ${(t.plan_rows_missing_demo ?? 0) > 0 ? 'alert' : ''}`}>
                  {(t.plan_rows_missing_demo ?? 0) > 0
                    ? `${t.plan_rows_missing_demo} 行缺示范/视频 →`
                    : '全部已配齐示范'}
                </div>
              </button>
              <button type="button" className="stat" onClick={() => navigate('/eval')}>
                <div className="stat-label">评测中心待办</div>
                <div className="stat-value num">
                  {((t.pending_misses ?? 0) + (t.pending_feedbacks ?? 0)).toLocaleString()}
                </div>
                <div
                  className={`stat-meta ${
                    (t.pending_misses ?? 0) + (t.pending_feedbacks ?? 0) > 0 ? 'alert' : ''
                  }`}
                >
                  {t.pending_feedbacks ?? 0} 差评 · {t.pending_misses ?? 0} 未命中待看 →
                </div>
              </button>
              <button type="button" className="stat" onClick={() => navigate('/studio')}>
                <div className="stat-label">内容工坊队列</div>
                <div className="stat-value num">{(t.studio_ready ?? 0).toLocaleString()}</div>
                <div className="stat-meta num">
                  待确认 {t.studio_ready ?? 0} · 处理中 {t.studio_processing ?? 0}
                </div>
              </button>
            </section>
          ) : null}

          {assets ? (
            <div className="main-grid assets-grid">
              <section className="panel">
                <div className="panel-head">
                  <div className="panel-title">
                    H5 高优待补动作 <span className="panel-note">优先补「计划引用多 + 主力缺示范」</span>
                  </div>
                  <div className="panel-head-links">
                    {(assets.totals?.core_missing_media ?? 0) > 0 ? (
                      <Link
                        className="link-btn soft-miss"
                        to="/exercises?scope=active&coach_core=true&media_state=none"
                      >
                        看无图主力 ({assets.totals?.core_missing_media}) →
                      </Link>
                    ) : null}
                    <Link className="link-btn" to="/exercises?scope=active&coach_core=true&has_demo=false">
                      看全部缺示范 →
                    </Link>
                  </div>
                </div>
                {assets.priority_todos?.length ? (
                  <table className="asset-table">
                    <thead>
                      <tr>
                        <th>动作</th>
                        <th>部位 / 器械</th>
                        <th>计划引用</th>
                        <th>缺失项</th>
                      </tr>
                    </thead>
                    <tbody>
                      {assets.priority_todos.map((item) => {
                        const missing: string[] = []
                        if (!item.has_demo) missing.push('循环示范')
                        if (!item.enriched) missing.push('要点')
                        return (
                          <tr key={item.id} onClick={() => navigate(`/exercises/${item.id}`)}>
                            <td>
                              <div className="exercise">
                                <span className="thumb">
                                  {mediaSrc(item.thumb_url) ? (
                                    <img src={mediaSrc(item.thumb_url)!} alt="" />
                                  ) : (
                                    '—'
                                  )}
                                </span>
                                <div>
                                  {item.name_zh}
                                  <div className="task-meta num">
                                    #{item.id}
                                    {item.coach_core ? ' · 主力' : ''}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td>
                              <span className="tag">{item.muscle}</span>{' '}
                              <span className="tag">{item.gear}</span>
                            </td>
                            <td className="num">{item.plan_refs ? `${item.plan_refs} 处` : '主力库'}</td>
                            <td>
                              <span className="task-state wait">{missing.join(' + ') || '待复核'}</span>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div className="panel-body">主力动作和已发布计划均已配齐示范。</div>
                )}
              </section>

              <section className="panel">
                <div className="panel-head">
                  <div className="panel-title">
                    8 大部位精选可用度 <span className="panel-note">主力动作循环/教学覆盖</span>
                  </div>
                </div>
                <div className="coverage">
                  <div className="matrix-head matrix-head-3">
                    <span />
                    <span>循环示范</span>
                    <span>教学视频</span>
                    <span>起势静图</span>
                  </div>
                  {assets.coverage.map((row) => (
                    <div className="matrix-row matrix-row-3" key={row.muscle}>
                      <button
                        type="button"
                        className="matrix-name"
                        onClick={() =>
                          navigate(
                            `/exercises?scope=active&coach_core=true&muscle=${encodeURIComponent(row.muscle)}`,
                          )
                        }
                      >
                        {row.muscle}
                        <small className="num">
                          {row.count} 主力
                          {row.active_count != null ? ` / ${row.active_count} 精选` : ''}
                        </small>
                      </button>
                      {(['demo', 'highlight_video', 'start'] as const).map((role) => {
                        const pct = row.slots[role] ?? 0
                        return (
                          <button
                            key={role}
                            type="button"
                            className={heatClass(pct)}
                            onClick={() =>
                              navigate(
                                `/exercises?scope=active&coach_core=true&muscle=${encodeURIComponent(row.muscle)}`,
                              )
                            }
                          >
                            <span className="num">{pct}%</span>
                          </button>
                        )
                      })}
                    </div>
                  ))}
                </div>
              </section>
            </div>
          ) : null}
        </>
      ) : null}

      {detailText ? (
        <div className="detail-mask" role="dialog" aria-modal="true" onClick={() => setDetailText(null)}>
          <div className="detail-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="detail-head">
              <strong>异常详情</strong>
              <button type="button" className="ghost" onClick={() => setDetailText(null)}>
                关闭
              </button>
            </div>
            <pre className="detail-body">{detailText}</pre>
          </div>
        </div>
      ) : null}
    </div>
  )
}
