import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { fetchOverview, mediaSrc, type OverviewStats } from '../lib/api'
import './DashboardPage.css'

function heatClass(pct: number) {
  if (pct >= 80) return 'heat hot'
  if (pct >= 40) return 'heat mid'
  return 'heat'
}

export function DashboardPage() {
  const navigate = useNavigate()
  const [data, setData] = useState<OverviewStats | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    setLoading(true)
    fetchOverview()
      .then((res) => {
        if (alive) setData(res)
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
  }, [])

  const t = data?.totals

  return (
    <div className="dash">
      <div className="head">
        <div>
          <div className="eyebrow">H5 Content Operations</div>
          <h1>工作台</h1>
          <div className="sub">聚焦 H5 精选动作可用率、计划缺图与用户未命中待办</div>
        </div>
        <div className="head-cta">
          <button type="button" className="cta-primary" onClick={() => navigate('/studio')}>
            打开内容工坊 →
          </button>
        </div>
      </div>

      {loading ? <div className="state">加载工作台…</div> : null}
      {error ? <div className="state error">{error}</div> : null}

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
            <div className="stat-meta">
              H5 可见池 <span className="num">{(t.active_catalog_count ?? 0).toLocaleString()}</span> 个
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

      {data ? (
        <div className="main-grid">
          <div className="stack">
            <section className="panel">
              <div className="panel-head">
                <div className="panel-title">
                  H5 高优待补动作 <span className="panel-note">优先补「计划引用多 + 主力缺示范」</span>
                </div>
                <div className="panel-head-links">
                  {(data.totals?.core_missing_media ?? 0) > 0 ? (
                    <Link
                      className="link-btn soft-miss"
                      to="/exercises?scope=active&coach_core=true&media_state=none"
                    >
                      看无图主力 ({data.totals?.core_missing_media}) →
                    </Link>
                  ) : null}
                  <Link className="link-btn" to="/exercises?scope=active&coach_core=true&has_demo=false">
                    看全部缺示范 →
                  </Link>
                </div>
              </div>
              {data.priority_todos?.length ? (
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
                    {data.priority_todos.map((item) => {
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
                          <td className="num">
                            {item.plan_refs ? `${item.plan_refs} 处` : '主力库'}
                          </td>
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
                <div className="panel-title">最近编辑的动作</div>
                <Link className="link-btn" to="/exercises">
                  打开动作库 →
                </Link>
              </div>
              <table className="asset-table">
                <thead>
                  <tr>
                    <th>动作</th>
                    <th>部位 / 器械</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((item) => (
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
                            <div className="task-meta num">#{item.id}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="tag">{item.muscle}</span>{' '}
                        <span className="tag">{item.gear}</span>
                      </td>
                      <td>
                        <span className={`task-state ${item.has_demo ? '' : 'wait'}`}>
                          {item.has_demo
                            ? '有示范'
                            : item.needs_review
                              ? '待复核'
                              : '无视频'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <div className="stack">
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
                {data.coverage.map((row) => (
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

            <section className="panel">
              <div className="panel-head">
                <div className="panel-title">库容概览</div>
                <span className="panel-note">区分精选与生肉</span>
              </div>
              <div className="health">
                <div
                  className="health-ring"
                  style={{ ['--ring-pct' as string]: `${t?.demo_core_rate ?? t?.enrich_rate ?? 0}%` }}
                >
                  <strong className="num">{t?.demo_core_rate ?? 0}%</strong>
                </div>
                <div className="health-copy">
                  <div className="health-row">
                    <span>H5 精选正式库</span>
                    <b className="num">{(t?.active_exercises ?? 0).toLocaleString()}</b>
                  </div>
                  <div className="health-row">
                    <span>主力要领已精修</span>
                    <b className="num">
                      {t?.enriched_core ?? 0} / {t?.coach_core ?? 0}
                    </b>
                  </div>
                  <div className="health-row">
                    <span>待复核动作</span>
                    <b className="num">{t?.needs_review ?? 0}</b>
                  </div>
                  <div className="health-row">
                    <span>底层参考库总计</span>
                    <b className="num">{(t?.exercises ?? 0).toLocaleString()}</b>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      ) : null}
    </div>
  )
}
