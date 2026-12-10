import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CreateExerciseModal } from '../components/CreateExerciseModal'
import { FilterSelect } from '../components/FilterSelect'
import {
  batchSetCoachCore,
  deleteExercise,
  fetchExercises,
  mediaSrc,
  patchReviewFlag,
  type ExerciseListItem,
  type ExerciseListResult,
} from '../lib/api'
import {
  GEARS,
  MUSCLES,
  PLAN_SLOT_ROLES,
  SUB_REGIONS,
  formatUpdatedAt,
  parseBoolParam,
} from '../lib/exerciseUi'
import { rememberExercisesReturn, takeExercisesScroll } from '../lib/listReturn'
import './ExercisesPage.css'

const PAGE_SIZE = 30

const LIBRARY_TABS = [
  { id: 'core', label: '精选主力' },
  { id: 'pictured', label: '有图扩展' },
  { id: 'pool', label: '无图冷库（H5 隐藏）' },
  { id: 'hidden', label: '已下架' },
] as const

type LibraryTab = (typeof LIBRARY_TABS)[number]['id']

/**
 * 四个 Tab 都落在现有 scope + coach_core 上。
 * scope=active 与 coach_core=true 都进「精选主力」，避免两个参数各选一个 Tab。
 * 只有搜索词、又没写 scope/coach_core 时搜全库。
 */
function resolveLibraryView(params: URLSearchParams): {
  tab: LibraryTab | null
  scope: 'active' | 'pool' | 'hidden' | 'all'
  coachCore: boolean | undefined
} {
  const scopeRaw = params.get('scope')
  const coreRaw = params.get('coach_core')
  const hasQuery = Boolean((params.get('q') || '').trim())
  const coachCore = parseBoolParam(coreRaw)

  if (scopeRaw === 'pool') return { tab: 'pool', scope: 'pool', coachCore }
  if (scopeRaw === 'hidden') return { tab: 'hidden', scope: 'hidden', coachCore }
  if (scopeRaw === 'all') return { tab: null, scope: 'all', coachCore }
  if (coreRaw === 'true' || scopeRaw === 'active') {
    if (coreRaw === 'false') return { tab: 'pictured', scope: 'active', coachCore: false }
    return { tab: 'core', scope: 'active', coachCore: true }
  }
  if (coreRaw === 'false') return { tab: 'pictured', scope: 'active', coachCore: false }
  if (hasQuery) return { tab: null, scope: 'all', coachCore: undefined }
  return { tab: 'core', scope: 'active', coachCore: true }
}

function tabFilters(tab: LibraryTab): Record<string, string | null> {
  if (tab === 'core') return { scope: 'active', coach_core: 'true' }
  if (tab === 'pictured') return { scope: 'active', coach_core: 'false' }
  if (tab === 'pool') return { scope: 'pool', coach_core: null }
  return { scope: 'hidden', coach_core: null }
}

function statusLabel(item: ExerciseListItem): { text: string; wait: boolean } {
  if (!item.is_valid_exercise) return { text: '已下架', wait: true }
  if (item.needs_review) return { text: '待复核', wait: true }
  if (item.media_state === 'none') return { text: '无图待补', wait: true }
  if (item.coach_core) return { text: '主力', wait: false }
  return { text: '可用', wait: false }
}

function mediaBadge(item: ExerciseListItem): { text: string; tone: 'ready' | 'neutral' | 'wait' } {
  if (item.has_demo && item.has_highlight) return { text: '示范 + 教学', tone: 'ready' }
  if (item.has_demo) return { text: '循环示范', tone: 'ready' }
  if (item.has_highlight) return { text: '教学视频', tone: 'ready' }
  if (item.media_state === 'frames_only') return { text: '起止静图', tone: 'neutral' }
  if (item.media_state === 'none') return { text: '无图待补', tone: 'wait' }
  return { text: '待补视频', tone: 'neutral' }
}

function slotRoleLabels(roles: string[] | undefined): string {
  if (!roles?.length) return ''
  return roles
    .map((r) => PLAN_SLOT_ROLES.find((x) => x.value === r)?.label || r)
    .slice(0, 2)
    .join(' / ')
}

function pageWindow(current: number, total: number): Array<number | '…'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const pages = new Set<number>([1, total, current, current - 1, current + 1])
  if (current <= 3) [2, 3, 4].forEach((n) => pages.add(n))
  if (current >= total - 2) [total - 1, total - 2, total - 3].forEach((n) => pages.add(n))
  const sorted = [...pages].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b)
  const out: Array<number | '…'> = []
  sorted.forEach((n, idx) => {
    if (idx > 0 && n - sorted[idx - 1] > 1) out.push('…')
    out.push(n)
  })
  return out
}

export function ExercisesPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [draftQ, setDraftQ] = useState(params.get('q') || '')
  const [data, setData] = useState<ExerciseListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [creating, setCreating] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  const tableWrapRef = useRef<HTMLDivElement>(null)
  const restoreScrollRef = useRef(takeExercisesScroll())

  const view = useMemo(() => resolveLibraryView(params), [params])

  const query = useMemo(() => {
    const page = Math.max(1, Number(params.get('page') || 1) || 1)
    const sort = params.get('sort') || 'updated_desc'
    const mediaState = params.get('media_state') || undefined
    return {
      q: params.get('q') || undefined,
      muscle: params.get('muscle') || undefined,
      sub_region: params.get('sub_region') || undefined,
      gear: params.get('gear') || undefined,
      coach_core: view.coachCore,
      needs_review: parseBoolParam(params.get('needs_review')),
      has_demo: parseBoolParam(params.get('has_demo')),
      media_state: mediaState,
      scope: view.scope,
      sort,
      page,
      page_size: PAGE_SIZE,
    }
  }, [params, view])

  useEffect(() => {
    rememberExercisesReturn(params.toString(), tableWrapRef.current?.scrollTop || 0)
  }, [params])

  useEffect(() => {
    setDraftQ(params.get('q') || '')
  }, [params])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchExercises(query)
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
  }, [query])

  useEffect(() => {
    if (!data || loading) return
    const top = restoreScrollRef.current
    if (!top) return
    restoreScrollRef.current = 0
    requestAnimationFrame(() => {
      if (tableWrapRef.current) tableWrapRef.current.scrollTop = top
    })
  }, [data, loading])

  function openDetail(id: string) {
    rememberExercisesReturn(params.toString(), tableWrapRef.current?.scrollTop || 0)
    navigate(`/exercises/${id}`)
  }

  function patchFilters(next: Record<string, string | null>) {
    const copy = new URLSearchParams(params)
    Object.entries(next).forEach(([key, value]) => {
      if (value === null || value === '') copy.delete(key)
      else copy.set(key, value)
    })
    if (!('page' in next)) copy.delete('page')
    setParams(copy, { replace: true })
  }

  function onSearch(event: FormEvent) {
    event.preventDefault()
    patchFilters({ q: draftQ.trim() || null })
  }

  async function toggleReview(item: ExerciseListItem, event: MouseEvent) {
    event.stopPropagation()
    setBusyId(item.id)
    try {
      const res = await patchReviewFlag(item.id, !item.needs_review)
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((row) =>
                row.id === item.id ? { ...row, needs_review: res.needs_review } : row,
              ),
            }
          : prev,
      )
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '标记失败')
    } finally {
      setBusyId('')
    }
  }

  async function onDeleteRow(item: ExerciseListItem, event: MouseEvent) {
    event.stopPropagation()
    if (
      !window.confirm(
        `删除动作「${item.name_zh}」#${item.id}？\n别名和素材会一起删掉；计划里若引用过会解绑但保留动作名。`,
      )
    ) {
      return
    }
    setBusyId(item.id)
    setError('')
    try {
      await deleteExercise(item.id)
      setData((prev) =>
        prev
          ? {
              ...prev,
              total: Math.max(0, prev.total - 1),
              items: prev.items.filter((row) => row.id !== item.id),
            }
          : prev,
      )
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusyId('')
    }
  }

  const total = data?.total ?? 0
  const page = data?.page ?? query.page
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1
  const to = Math.min(page * PAGE_SIZE, total)
  const pages = pageWindow(page, pageCount)
  const subRegionOpts = query.muscle ? SUB_REGIONS[query.muscle] || [] : []

  function toggleSelect(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  async function onBatchCore(coachCore: boolean) {
    if (!selectedIds.length || batchBusy) return
    setBatchBusy(true)
    setError('')
    try {
      await batchSetCoachCore({ ids: selectedIds, coach_core: coachCore })
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((row) =>
                selectedIds.includes(row.id) ? { ...row, coach_core: coachCore } : row,
              ),
            }
          : prev,
      )
      setSelectedIds([])
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '批量更新主力失败')
    } finally {
      setBatchBusy(false)
    }
  }

  async function onResetAllCore() {
    if (batchBusy) return
    if (!window.confirm('确认重置全库「主力动作」标记？\n重置后所有动作主力标记将清空，方便重新挑选。')) {
      return
    }
    setBatchBusy(true)
    setError('')
    try {
      await batchSetCoachCore({ reset_all: true })
      setSelectedIds([])
      const fresh = await fetchExercises(query)
      setData(fresh)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '重置主力失败')
    } finally {
      setBatchBusy(false)
    }
  }

  return (
    <div className="ex-list">
      {creating ? (
        <CreateExerciseModal
          onCancel={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false)
            navigate(`/exercises/${id}`)
          }}
        />
      ) : null}
      <div className="head">
        <div>
          <div className="eyebrow">Exercise Library</div>
          <h1>动作库</h1>
          <div className="sub num">
            {loading && !data ? '加载中…' : `${total.toLocaleString()} 个动作`}
            {query.muscle ? ` · ${query.muscle}` : ''}
            {query.sub_region ? ` · ${query.sub_region}` : ''}
            {query.gear ? ` · ${query.gear}` : ''}
            {view.scope === 'all' ? ' · 全库' : ''}
            {query.has_demo === false ? ' · 缺循环示范' : ''}
            {query.media_state === 'none' ? ' · 仅看无图' : ''}
            {query.needs_review ? ' · 待复核' : ''}
            {total > 0 ? ` · 第 ${page}/${pageCount} 页` : ''}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className="chip"
            disabled={batchBusy}
            title="一键清空全库所有自动/历史主力标记，重新挑选"
            onClick={() => void onResetAllCore()}
          >
            重置主力
          </button>
          <button type="button" className="create-btn" onClick={() => setCreating(true)}>
            ＋ 新建动作
          </button>
        </div>
      </div>

      <div className="scope-tabs">
        {LIBRARY_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`scope-tab ${view.tab === t.id ? 'on' : ''}`}
            onClick={() => patchFilters(tabFilters(t.id))}
          >
            {t.label}
          </button>
        ))}
      </div>

      <form className="toolbar" onSubmit={onSearch}>
        <label className="field grow">
          <svg className="search-ico" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M16.5 16.5 21 21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <input
            value={draftQ}
            onChange={(e) => setDraftQ(e.target.value)}
            placeholder="中文名 / 英文名 / 别名 / ID"
          />
        </label>
        <FilterSelect
          value={query.muscle || ''}
          placeholder="全部部位"
          options={MUSCLES.map((m) => ({ value: m, label: m }))}
          onChange={(value) => patchFilters({ muscle: value || null, sub_region: null })}
        />
        <FilterSelect
          value={query.gear || ''}
          placeholder="全部器械"
          options={GEARS.map((g) => ({ value: g, label: g }))}
          onChange={(value) => patchFilters({ gear: value || null })}
        />
        <FilterSelect
          value={query.sort || 'updated_desc'}
          placeholder="排序"
          options={[
            { value: 'updated_desc', label: '最新更新' },
            { value: 'core', label: '主力优先' },
            { value: 'name', label: '按名称' },
          ]}
          onChange={(value) => patchFilters({ sort: value || 'updated_desc' })}
        />
        <button
          type="button"
          className={`chip ${query.has_demo === false ? 'on' : ''}`}
          onClick={() =>
            patchFilters(
              query.has_demo === false
                ? { has_demo: null }
                : { has_demo: 'false', media_state: null },
            )
          }
        >
          缺循环示范
        </button>
        <button
          type="button"
          className={`chip ${query.media_state === 'none' ? 'on' : ''}`}
          onClick={() =>
            patchFilters(
              query.media_state === 'none'
                ? { media_state: null }
                : { media_state: 'none', has_demo: null },
            )
          }
        >
          仅看无图
        </button>
        <button
          type="button"
          className={`chip ${query.needs_review ? 'on' : ''}`}
          onClick={() => patchFilters({ needs_review: query.needs_review ? null : 'true' })}
        >
          待复核
        </button>
      </form>

      {subRegionOpts.length > 0 ? (
        <div className="sub-region-strip">
          <span className="sub-region-label">细分：</span>
          <button
            type="button"
            className={`chip sm ${!query.sub_region ? 'on' : ''}`}
            onClick={() => patchFilters({ sub_region: null })}
          >
            全部{query.muscle}
          </button>
          {subRegionOpts.map((sub) => (
            <button
              key={sub}
              type="button"
              className={`chip sm ${query.sub_region === sub ? 'on' : ''}`}
              onClick={() => patchFilters({ sub_region: query.sub_region === sub ? null : sub })}
            >
              {sub}
            </button>
          ))}
        </div>
      ) : null}

      {selectedIds.length > 0 ? (
        <div className="batch-bar">
          <span>已选 {selectedIds.length} 个动作</span>
          <button type="button" className="chip on" disabled={batchBusy} onClick={() => void onBatchCore(true)}>
            设为「主力」
          </button>
          <button type="button" className="chip" disabled={batchBusy} onClick={() => void onBatchCore(false)}>
            取消「主力」
          </button>
          <button type="button" className="chip" onClick={() => setSelectedIds([])}>
            取消选择
          </button>
        </div>
      ) : null}

      <section className="panel">
        {error ? <div className="state error">{error}</div> : null}
        {loading && !data ? <div className="state">加载动作列表…</div> : null}
        {data ? (
          <>
            <div className="table-wrap" ref={tableWrapRef}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 32 }} />
                    <th>动作</th>
                    <th>部位 / 协同 / 器械</th>
                    <th>视频与示范</th>
                    <th>别名</th>
                    <th>状态</th>
                    <th>更新</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => {
                    const st = statusLabel(item)
                    const mb = mediaBadge(item)
                    const roleText = slotRoleLabels(item.slot_roles)
                    return (
                      <tr key={item.id} onClick={() => openDetail(item.id)}>
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`选择 ${item.name_zh}`}
                            checked={selectedIds.includes(item.id)}
                            onChange={() => toggleSelect(item.id)}
                          />
                        </td>
                        <td>
                          <div className="asset">
                            <span className="thumb">
                              {mediaSrc(item.thumb_url) ? (
                                <img src={mediaSrc(item.thumb_url)!} alt="" />
                              ) : (
                                '—'
                              )}
                            </span>
                            <div>
                              {item.name_zh}
                              <small className="num">
                                #{item.id}
                                {item.name_en ? ` · ${item.name_en}` : ''}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="class-tags">
                            {item.muscle ? <span className="tag accent">{item.muscle}</span> : null}
                            {item.sub_region ? <span className="tag">{item.sub_region}</span> : null}
                            {item.secondary_muscles?.length ? (
                              <span className="tag">协 {item.secondary_muscles.join('·')}</span>
                            ) : null}
                            {item.gear ? <span className="tag">{item.gear}</span> : null}
                            {roleText ? <span className="tag">{roleText}</span> : null}
                          </div>
                        </td>
                        <td>
                          <span className={`media-pill ${mb.tone === 'ready' ? 'ready' : ''} ${mb.tone === 'wait' ? 'wait' : ''}`}>
                            {mb.text}
                          </span>
                        </td>
                        <td>
                          {(item.aliases || []).slice(0, 3).map((alias) => (
                            <span className="tag" key={alias}>
                              {alias}
                            </span>
                          ))}
                          {!item.aliases?.length ? '—' : null}
                        </td>
                        <td>
                          <span className={`status ${st.wait ? 'wait' : ''}`}>{st.text}</span>
                        </td>
                        <td className="num">{formatUpdatedAt(item.updated_at)}</td>
                        <td>
                          <div className="row-actions">
                            <button
                              type="button"
                              className={`mark-btn ${item.needs_review ? 'on' : ''}`}
                              disabled={busyId === item.id}
                              onClick={(e) => toggleReview(item, e)}
                            >
                              {item.needs_review ? '取消待修' : '标记待修'}
                            </button>
                            <button
                              type="button"
                              className="mark-btn danger"
                              disabled={busyId === item.id}
                              onClick={(e) => void onDeleteRow(item, e)}
                            >
                              删除
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {!data.items.length ? <div className="state">没有匹配的动作</div> : null}
            <div className="pagination">
              <span className="num">
                显示 {from}–{to} / {total.toLocaleString()}
              </span>
              <div className="pager">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => patchFilters({ page: String(page - 1) })}
                >
                  上一页
                </button>
                {pages.map((item, idx) =>
                  item === '…' ? (
                    <span key={`e-${idx}`} className="pager-ellipsis">
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      className={item === page ? 'on' : ''}
                      disabled={loading}
                      onClick={() => patchFilters({ page: String(item) })}
                    >
                      {item}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  disabled={page >= pageCount || loading}
                  onClick={() => patchFilters({ page: String(page + 1) })}
                >
                  下一页
                </button>
              </div>
            </div>
          </>
        ) : null}
      </section>
    </div>
  )
}
