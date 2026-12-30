import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ImagePlus, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react'
import {
  createAdminFood,
  deleteAdminFood,
  deleteAdminFoodImage,
  fetchAdminFoods,
  foodImgSrc,
  patchAdminFood,
  uploadAdminFoodImage,
  type AdminFoodCookState,
  type AdminFoodCreatePayload,
  type AdminFoodItem,
  type AdminFoodListResult,
  type AdminFoodQuery,
  type AdminFoodScope,
  type AdminFoodServingUnit,
} from '../lib/api'
import { toast } from '../feedback'
import './FoodsPage.css'

const PAGE_SIZE = 30

const DEFAULT_CATEGORIES = [
  '主食谷薯',
  '肉蛋水产',
  '豆奶乳品',
  '蔬菜菌菇',
  '水果',
  '坚果油脂',
  '饮品补剂',
  '常见熟食外食',
] as const

const COOK_STATE_LABEL: Record<string, string> = {
  raw: '生',
  cooked: '熟',
  ready: '即食',
}

const SCOPE_TABS: Array<{ key: AdminFoodScope; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'core', label: '核心常用' },
  { key: 'extended', label: '国标扩展' },
  { key: 'custom', label: '人工定制' },
]

type ServingDraft = {
  unit: string
  grams: string
  hint: string
}

type FoodFormState = {
  name_zh: string
  aliasesText: string
  category: string
  cook_state: AdminFoodCookState
  kcal: string
  protein_g: string
  carb_g: string
  fat_g: string
  fiber_g: string
  gi: string
  sodium_mg: string
  is_core: boolean
  servings: ServingDraft[]
}

function emptyForm(): FoodFormState {
  return {
    name_zh: '',
    aliasesText: '',
    category: '常见熟食外食',
    cook_state: 'ready',
    kcal: '',
    protein_g: '0',
    carb_g: '0',
    fat_g: '0',
    fiber_g: '',
    gi: '',
    sodium_mg: '',
    is_core: true,
    servings: [],
  }
}

function itemToForm(item: AdminFoodItem): FoodFormState {
  const cs = item.cook_state === 'cooked' || item.cook_state === 'ready' ? item.cook_state : 'raw'
  return {
    name_zh: item.name_zh,
    aliasesText: (item.aliases || []).join('、'),
    category: item.category,
    cook_state: cs,
    kcal: String(item.kcal),
    protein_g: String(item.protein_g),
    carb_g: String(item.carb_g),
    fat_g: String(item.fat_g),
    fiber_g: item.fiber_g != null ? String(item.fiber_g) : '',
    gi: item.gi != null ? String(item.gi) : '',
    sodium_mg: item.sodium_mg != null ? String(item.sodium_mg) : '',
    is_core: Boolean(item.is_core),
    servings: (item.servings || []).map((s) => ({
      unit: s.unit,
      grams: String(s.grams),
      hint: s.hint || '',
    })),
  }
}

function fmtNum(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, '')
}

function parseOptionalNumber(raw: string, label: string, min: number, max: number): number | null {
  const s = raw.trim()
  if (!s) return null
  const n = Number(s)
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${label} 需在 ${min}～${max} 之间`)
  }
  return n
}

function parseRequiredNumber(raw: string, label: string, min: number, max: number): number {
  const n = parseOptionalNumber(raw, label, min, max)
  if (n === null) throw new Error(`请填写${label}`)
  return n
}

export function FoodsPage() {
  const [params, setParams] = useSearchParams()
  const [draftQ, setDraftQ] = useState(params.get('q') || '')
  const [data, setData] = useState<AdminFoodListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  // 侧滑抽屉（新建 / 编辑）
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<AdminFoodItem | null>(null)
  const [form, setForm] = useState<FoodFormState>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [imgBusy, setImgBusy] = useState(false)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const query = useMemo((): AdminFoodQuery => {
    const scopeRaw = params.get('scope')
    const scope: AdminFoodScope =
      scopeRaw === 'core' || scopeRaw === 'extended' || scopeRaw === 'custom' ? scopeRaw : 'all'
    const csRaw = params.get('cook_state')
    const cook_state: AdminFoodCookState | undefined =
      csRaw === 'raw' || csRaw === 'cooked' || csRaw === 'ready' ? csRaw : undefined
    const page = Math.max(1, Number(params.get('page') || 1) || 1)
    return {
      q: params.get('q') || undefined,
      category: params.get('category') || undefined,
      scope,
      cook_state,
      page,
      page_size: PAGE_SIZE,
    }
  }, [params])

  useEffect(() => {
    setDraftQ(params.get('q') || '')
  }, [params])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchAdminFoods(query)
      .then((res) => {
        if (alive) setData(res)
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : '加载食物库失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [query, refreshTick])

  useEffect(() => {
    if (!drawerOpen) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving && !imgBusy) setDrawerOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen, saving, imgBusy])

  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (!value || (key === 'scope' && value === 'all')) next.delete(key)
    else next.set(key, value)
    next.delete('page')
    setParams(next)
  }

  function setPage(nextPage: number) {
    const next = new URLSearchParams(params)
    if (nextPage <= 1) next.delete('page')
    else next.set('page', String(nextPage))
    setParams(next)
  }

  function onSearch(e: FormEvent) {
    e.preventDefault()
    setFilter('q', draftQ.trim())
  }

  function openCreate() {
    setEditing(null)
    setForm(emptyForm())
    setDrawerOpen(true)
  }

  function openEdit(item: AdminFoodItem) {
    setEditing(item)
    setForm(itemToForm(item))
    setDrawerOpen(true)
  }

  // 4-4-9 热力学参考提示（仅提醒，不阻断合法零卡/高纤维/含酒精条目）
  const macroCheck = useMemo(() => {
    const kcal = Number(form.kcal)
    const p = Number(form.protein_g)
    const c = Number(form.carb_g)
    const f = Number(form.fat_g)
    if (![kcal, p, c, f].every((v) => Number.isFinite(v) && v >= 0)) return null
    const est = Math.round(p * 4 + c * 4 + f * 9)
    if (kcal <= 5 && est <= 10) return { est, warn: false }
    const diffRatio = kcal > 0 ? Math.abs(est - kcal) / kcal : est > 15 ? 1 : 0
    return { est, warn: diffRatio > 0.2 }
  }, [form.kcal, form.protein_g, form.carb_g, form.fat_g])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    let payload: AdminFoodCreatePayload
    try {
      const name_zh = form.name_zh.trim()
      if (!name_zh) throw new Error('请填写食物名称')
      const aliases = form.aliasesText
        .split(/[,，、;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const kcal = parseRequiredNumber(form.kcal, '热量', 0, 1200)
      const protein_g = parseRequiredNumber(form.protein_g, '蛋白质', 0, 100)
      const carb_g = parseRequiredNumber(form.carb_g, '碳水', 0, 100)
      const fat_g = parseRequiredNumber(form.fat_g, '脂肪', 0, 100)
      const fiber_g = parseOptionalNumber(form.fiber_g, '膳食纤维', 0, 100)
      const gi = parseOptionalNumber(form.gi, 'GI', 0, 200)
      const sodium_mg = parseOptionalNumber(form.sodium_mg, '钠', 0, 50000)

      const servings: AdminFoodServingUnit[] = []
      for (const row of form.servings) {
        const unit = row.unit.trim()
        const gramsRaw = row.grams.trim()
        if (!unit && !gramsRaw) continue
        if (!unit) throw new Error('请填写份量单位（如 碗 / 个 / 杯）')
        const grams = Number(gramsRaw)
        if (!Number.isFinite(grams) || grams <= 0 || grams > 5000) {
          throw new Error(`份量「${unit}」克数需大于 0 且不超过 5000`)
        }
        servings.push({
          unit,
          grams: Math.round(grams * 10) / 10,
          hint: row.hint.trim() || null,
        })
      }

      payload = {
        name_zh,
        aliases,
        category: form.category,
        cook_state: form.cook_state,
        kcal,
        protein_g,
        carb_g,
        fat_g,
        fiber_g,
        gi,
        sodium_mg,
        is_core: form.is_core,
        servings: servings.length > 0 ? servings : null,
      }
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '表单填写有误')
      return
    }

    setSaving(true)
    try {
      if (editing) {
        const updated = await patchAdminFood(editing.id, payload)
        setEditing(updated)
        setForm(itemToForm(updated))
        toast.ok(`已保存「${updated.name_zh}」，H5 秒级生效`)
      } else {
        const created = await createAdminFood(payload)
        setEditing(created)
        setForm(itemToForm(created))
        toast.ok(`已新增「${created.name_zh}」，可继续上传单品专属图`)
      }
      setRefreshTick((t) => t + 1)
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function onUploadImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !editing) return
    if (file.size > 5 * 1024 * 1024) {
      toast.err('图片大小不能超过 5MB')
      return
    }
    setImgBusy(true)
    try {
      const updated = await uploadAdminFoodImage(editing.id, file)
      setEditing(updated)
      toast.ok('单品专属图已上传并热生效')
      setRefreshTick((t) => t + 1)
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '上传图片失败')
    } finally {
      setImgBusy(false)
    }
  }

  async function onResetImage() {
    if (!editing || !editing.custom_image_url) return
    if (!window.confirm(`恢复「${editing.name_zh}」为默认 3D 食物图？`)) return
    setImgBusy(true)
    try {
      const updated = await deleteAdminFoodImage(editing.id)
      setEditing(updated)
      toast.ok('已恢复默认 3D 图')
      setRefreshTick((t) => t + 1)
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '重置图片失败')
    } finally {
      setImgBusy(false)
    }
  }

  async function onDeleteItem(item: AdminFoodItem) {
    if (item.source !== 'admin_custom') return
    if (
      !window.confirm(
        `删除后台自建食物「${item.name_zh}」？\n用户历史已记录的餐食快照名称与热量会保留，不受影响。`,
      )
    ) {
      return
    }
    setDeletingId(item.id)
    try {
      const res = await deleteAdminFood(item.id)
      toast.ok(
        res.unlinked_entries > 0
          ? `已删除「${item.name_zh}」（已保留 ${res.unlinked_entries} 条历史餐食快照）`
          : `已删除「${item.name_zh}」`,
      )
      if (editing?.id === item.id) {
        setDrawerOpen(false)
        setEditing(null)
      }
      if ((query.page || 1) > 1 && (data?.items?.length || 0) <= 1) {
        setPage((query.page || 1) - 1)
      } else {
        setRefreshTick((t) => t + 1)
      }
    } catch (err: unknown) {
      toast.err(err instanceof Error ? err.message : '删除失败')
    } finally {
      setDeletingId(null)
    }
  }

  const categories = data?.categories?.length ? data.categories : [...DEFAULT_CATEGORIES]
  const items = data?.items || []
  const total = data?.total || 0
  const page = query.page || 1
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const currentScope = query.scope || 'all'

  return (
    <div className="foods-page">
      <div className="head">
        <div>
          <div className="eyebrow">Food Catalog</div>
          <h1>食物库</h1>
          <div className="sub">
            管理每 100g 核心 7 项营养与专属图 · 保存即热生效，历史已记餐食快照不被篡改
          </div>
        </div>
        <button type="button" className="primary" onClick={openCreate}>
          <Plus size={16} strokeWidth={2} />
          <span>新增食物</span>
        </button>
      </div>

      <div className="scope-tabs" role="tablist" aria-label="食物池筛选">
        {SCOPE_TABS.map((tab) => {
          const count = data?.counts?.[tab.key]
          const active = currentScope === tab.key
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              className={`scope-tab${active ? ' on' : ''}`}
              onClick={() => setFilter('scope', tab.key)}
            >
              <span>{tab.label}</span>
              {count != null ? <span className="cnt">{count}</span> : null}
            </button>
          )
        })}
      </div>

      <div className="toolbar">
        <form className="search" onSubmit={onSearch}>
          <Search size={15} className="search-ico" aria-hidden="true" />
          <input
            value={draftQ}
            onChange={(e) => setDraftQ(e.target.value)}
            placeholder="搜名称、别名或编码（如 鸡胸肉 / 拿铁 / custom_）"
          />
          {draftQ ? (
            <button
              type="button"
              className="clear-btn"
              onClick={() => {
                setDraftQ('')
                setFilter('q', '')
              }}
              aria-label="清空搜索"
            >
              <X size={14} />
            </button>
          ) : null}
        </form>

        <select
          value={query.category || ''}
          onChange={(e) => setFilter('category', e.target.value)}
          aria-label="按分类筛选"
        >
          <option value="">全部分类</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>

        <select
          value={query.cook_state || ''}
          onChange={(e) => setFilter('cook_state', e.target.value)}
          aria-label="按生熟状态筛选"
        >
          <option value="">全部状态</option>
          <option value="raw">生（raw）</option>
          <option value="cooked">熟（cooked）</option>
          <option value="ready">即食/成品（ready）</option>
        </select>
      </div>

      {error ? <div className="state error">{error}</div> : null}

      <div className="meta-line">
        {loading
          ? '加载中…'
          : `筛选命中 ${total} 条 · 第 ${page} / ${totalPages} 页`}
      </div>

      <div className="table-wrap">
        <table className="foods-table">
          <thead>
            <tr>
              <th>食物（每 100g）</th>
              <th>分类 / 状态</th>
              <th className="num">热量</th>
              <th className="num">蛋白 / 碳水 / 脂肪</th>
              <th>常见份量</th>
              <th className="act-col">操作</th>
            </tr>
          </thead>
          <tbody>
            {!loading && items.length === 0 ? (
              <tr>
                <td colSpan={6} className="empty-cell">
                  没有匹配的食物条目，可调整筛选条件或点击右上角「新增食物」。
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const imgUrl = foodImgSrc(item)
                const servingSummary = (item.servings || [])
                  .slice(0, 2)
                  .map((s) => `1${s.unit}≈${fmtNum(s.grams)}g`)
                  .join(' · ')
                const isAdminCustom = item.source === 'admin_custom'
                return (
                  <tr key={item.id} onClick={() => openEdit(item)} className="clickable-row">
                    <td>
                      <div className="food-cell">
                        <div className="food-thumb">
                          {imgUrl ? (
                            <img
                              src={imgUrl}
                              alt=""
                              loading="lazy"
                              className={item.custom_image_url ? 'is-photo' : 'is-icon'}
                            />
                          ) : (
                            <span className="thumb-fallback">食</span>
                          )}
                          {item.custom_image_url ? (
                            <span className="photo-dot" title="已上传单品专属图" />
                          ) : null}
                        </div>
                        <div className="food-main">
                          <div className="food-name-row">
                            <span className="food-name">{item.name_zh}</span>
                            {item.is_core ? <span className="badge core">核心</span> : null}
                            {isAdminCustom ? (
                              <span className="badge custom">自建</span>
                            ) : item.is_customized ? (
                              <span className="badge edited">已编辑</span>
                            ) : null}
                          </div>
                          <div className="food-sub">
                            <span>{item.food_code}</span>
                            {item.aliases?.length ? (
                              <span> · 别名：{item.aliases.slice(0, 3).join(' / ')}</span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="cat-cell">
                        <span className="cat-text">{item.category}</span>
                        <span className={`state-pill state-${item.cook_state}`}>
                          {COOK_STATE_LABEL[item.cook_state] || item.cook_state}
                        </span>
                      </div>
                    </td>
                    <td className="num kcal-cell">
                      <strong>{fmtNum(item.kcal)}</strong>
                      <small> kcal</small>
                    </td>
                    <td className="num macro-cell">
                      <span className="m-p">蛋 {fmtNum(item.protein_g)}</span>
                      <span className="m-sep">/</span>
                      <span className="m-c">碳 {fmtNum(item.carb_g)}</span>
                      <span className="m-sep">/</span>
                      <span className="m-f">脂 {fmtNum(item.fat_g)}</span>
                    </td>
                    <td className="serving-cell">
                      {servingSummary || <span className="muted">—</span>}
                    </td>
                    <td
                      className="act-col"
                      onClick={(e) => {
                        e.stopPropagation()
                      }}
                    >
                      <div className="row-actions">
                        <button
                          type="button"
                          className="ghost-btn"
                          onClick={() => openEdit(item)}
                        >
                          <Pencil size={13} />
                          <span>编辑</span>
                        </button>
                        {isAdminCustom ? (
                          <button
                            type="button"
                            className="ghost-btn danger"
                            disabled={deletingId === item.id}
                            onClick={() => void onDeleteItem(item)}
                          >
                            <Trash2 size={13} />
                            <span>删</span>
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 ? (
        <div className="pager">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            上一页
          </button>
          <span className="pager-info">
            第 {page} / {totalPages} 页（共 {total} 条）
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage(page + 1)}
          >
            下一页
          </button>
        </div>
      ) : null}

      {drawerOpen ? (
        <div
          className="food-drawer-mask"
          role="presentation"
          onClick={() => {
            if (!saving && !imgBusy) setDrawerOpen(false)
          }}
        >
          <aside
            className="food-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={editing ? `编辑食物 ${editing.name_zh}` : '新增食物'}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-head">
              <div>
                <h2>{editing ? `编辑：${editing.name_zh}` : '新增食物'}</h2>
                <div className="drawer-sub">
                  {editing
                    ? `${editing.food_code} · 来源 ${editing.source}${editing.is_customized ? ' · 人工维护（重启不覆盖）' : ''}`
                    : '创建后台自定义常见单品 · 保存后立即可搜索'}
                </div>
              </div>
              <button
                type="button"
                className="icon-btn"
                disabled={saving || imgBusy}
                onClick={() => setDrawerOpen(false)}
                aria-label="关闭"
              >
                <X size={18} />
              </button>
            </div>

            <form className="drawer-body" onSubmit={onSubmit}>
              {editing ? (
                <section className="form-section image-section">
                  <div className="section-title">单品展示图</div>
                  <div className="image-box">
                    <div className="image-preview">
                      {foodImgSrc(editing) ? (
                        <img
                          src={foodImgSrc(editing)!}
                          alt={editing.name_zh}
                          className={editing.custom_image_url ? 'is-photo' : 'is-icon'}
                        />
                      ) : (
                        <span>无图</span>
                      )}
                    </div>
                    <div className="image-meta">
                      <div className="image-status">
                        {editing.custom_image_url
                          ? '当前使用：后台上传单品专属图'
                          : `当前使用：默认 3D 图标（${editing.icon_key}）`}
                      </div>
                      <div className="image-hint">
                        支持 JPEG / PNG / WebP（≤5MB），上传后 H5 列表与详情秒级切换
                      </div>
                      <div className="image-actions">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          hidden
                          onChange={(e) => void onUploadImage(e)}
                        />
                        <button
                          type="button"
                          className="secondary-btn"
                          disabled={imgBusy}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <ImagePlus size={14} />
                          <span>{imgBusy ? '处理中…' : editing.custom_image_url ? '更换专属图' : '上传专属图'}</span>
                        </button>
                        {editing.custom_image_url ? (
                          <button
                            type="button"
                            className="ghost-btn"
                            disabled={imgBusy}
                            onClick={() => void onResetImage()}
                          >
                            <RotateCcw size={13} />
                            <span>恢复默认 3D 图</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </section>
              ) : (
                <div className="create-tip">
                  先保存基础营养数据，创建成功后即可在同一抽屉内上传单品专属图。
                </div>
              )}

              <section className="form-section">
                <div className="section-title">基础信息</div>
                <div className="field-grid two">
                  <label className="field full">
                    <span>食物名称 *</span>
                    <input
                      required
                      maxLength={120}
                      value={form.name_zh}
                      onChange={(e) => setForm({ ...form, name_zh: e.target.value })}
                      placeholder="如：无糖豆浆 / 麦辣鸡腿堡"
                    />
                  </label>
                  <label className="field">
                    <span>分类 *</span>
                    <select
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                    >
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>生熟状态 *</span>
                    <select
                      value={form.cook_state}
                      onChange={(e) =>
                        setForm({ ...form, cook_state: e.target.value as AdminFoodCookState })
                      }
                    >
                      <option value="raw">生（raw）</option>
                      <option value="cooked">熟（cooked）</option>
                      <option value="ready">即食/成品（ready）</option>
                    </select>
                  </label>
                  <label className="field full">
                    <span>别名（逗号或顿号分隔）</span>
                    <input
                      value={form.aliasesText}
                      onChange={(e) => setForm({ ...form, aliasesText: e.target.value })}
                      placeholder="如：板烧堡、鸡腿汉堡"
                    />
                  </label>
                  <label className="check-field full">
                    <input
                      type="checkbox"
                      checked={form.is_core}
                      onChange={(e) => setForm({ ...form, is_core: e.target.checked })}
                    />
                    <span>纳入核心常用池（搜索排序优先置顶）</span>
                  </label>
                </div>
              </section>

              <section className="form-section">
                <div className="section-title">每 100g 营养成分</div>
                <div className="field-grid two">
                  <label className="field">
                    <span>热量 (kcal) *</span>
                    <input
                      required
                      type="number"
                      step="0.1"
                      min="0"
                      max="1200"
                      value={form.kcal}
                      onChange={(e) => setForm({ ...form, kcal: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>蛋白质 (g) *</span>
                    <input
                      required
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      value={form.protein_g}
                      onChange={(e) => setForm({ ...form, protein_g: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>碳水化合物 (g) *</span>
                    <input
                      required
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      value={form.carb_g}
                      onChange={(e) => setForm({ ...form, carb_g: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>脂肪 (g) *</span>
                    <input
                      required
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      value={form.fat_g}
                      onChange={(e) => setForm({ ...form, fat_g: e.target.value })}
                    />
                  </label>
                </div>

                {macroCheck ? (
                  <div className={`macro-check${macroCheck.warn ? ' warn' : ''}`}>
                    4-4-9 估算参考：<strong>{macroCheck.est} kcal</strong>
                    {macroCheck.warn
                      ? '（与填写热量偏差 >20%，若非高纤维/酒精饮料请复核）'
                      : '（宏量热量自洽）'}
                  </div>
                ) : null}

                <div className="field-grid three" style={{ marginTop: 12 }}>
                  <label className="field">
                    <span>膳食纤维 (g)</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      placeholder="留空"
                      value={form.fiber_g}
                      onChange={(e) => setForm({ ...form, fiber_g: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>GI 升糖指数</span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="200"
                      placeholder="留空"
                      value={form.gi}
                      onChange={(e) => setForm({ ...form, gi: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>钠 (mg)</span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="50000"
                      placeholder="留空"
                      value={form.sodium_mg}
                      onChange={(e) => setForm({ ...form, sodium_mg: e.target.value })}
                    />
                  </label>
                </div>
              </section>

              <section className="form-section">
                <div className="section-head-row">
                  <div className="section-title">常见份量换算（可选）</div>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() =>
                      setForm({
                        ...form,
                        servings: [...form.servings, { unit: '', grams: '', hint: '' }],
                      })
                    }
                  >
                    <Plus size={13} />
                    <span>添加份量</span>
                  </button>
                </div>
                {form.servings.length === 0 ? (
                  <div className="servings-empty">未配置份量，H5 默认按克重（g）记账</div>
                ) : (
                  <div className="servings-list">
                    {form.servings.map((row, idx) => (
                      <div key={idx} className="serving-row">
                        <input
                          className="s-unit"
                          placeholder="单位（碗/个/杯）"
                          value={row.unit}
                          onChange={(e) => {
                            const next = [...form.servings]
                            next[idx] = { ...row, unit: e.target.value }
                            setForm({ ...form, servings: next })
                          }}
                        />
                        <input
                          className="s-grams"
                          type="number"
                          step="1"
                          min="1"
                          max="5000"
                          placeholder="克数 g"
                          value={row.grams}
                          onChange={(e) => {
                            const next = [...form.servings]
                            next[idx] = { ...row, grams: e.target.value }
                            setForm({ ...form, servings: next })
                          }}
                        />
                        <input
                          className="s-hint"
                          placeholder="备注（可选，如 常规中杯）"
                          value={row.hint}
                          onChange={(e) => {
                            const next = [...form.servings]
                            next[idx] = { ...row, hint: e.target.value }
                            setForm({ ...form, servings: next })
                          }}
                        />
                        <button
                          type="button"
                          className="icon-btn danger"
                          aria-label="移除该份量"
                          onClick={() =>
                            setForm({
                              ...form,
                              servings: form.servings.filter((_, i) => i !== idx),
                            })
                          }
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <div className="drawer-foot">
                <div>
                  {editing && editing.source === 'admin_custom' ? (
                    <button
                      type="button"
                      className="danger-btn"
                      disabled={saving || deletingId === editing.id}
                      onClick={() => void onDeleteItem(editing)}
                    >
                      <Trash2 size={14} />
                      <span>删除自建食物</span>
                    </button>
                  ) : null}
                </div>
                <div className="drawer-foot-right">
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={saving}
                    onClick={() => setDrawerOpen(false)}
                  >
                    取消
                  </button>
                  <button type="submit" className="primary" disabled={saving}>
                    {saving ? '保存中…' : editing ? '保存并热生效' : '创建并热生效'}
                  </button>
                </div>
              </div>
            </form>
          </aside>
        </div>
      ) : null}
    </div>
  )
}
