import { useMemo, useState, type FormEvent } from 'react'
import { createExercise } from '../lib/api'
import {
  BODY_MUSCLES,
  GEARS,
  MODALITIES,
  MUSCLES,
  PLAN_SLOT_ROLES,
  SUB_REGIONS,
  parseSubRegions,
  toggleSubRegion,
} from '../lib/exerciseUi'
import './CreateExerciseModal.css'

type Props = {
  onCancel: () => void
  onCreated: (id: string) => void
  initialNameZh?: string
  initialAliases?: string
}

export function CreateExerciseModal({
  onCancel,
  onCreated,
  initialNameZh = '',
  initialAliases = '',
}: Props) {
  const [nameZh, setNameZh] = useState(initialNameZh)
  const [nameEn, setNameEn] = useState('')
  const [muscle, setMuscle] = useState<string>('胸')
  const [secondaryMuscles, setSecondaryMuscles] = useState<string[]>([])
  const [subRegion, setSubRegion] = useState('')
  const [slotRoles, setSlotRoles] = useState<string[]>(['assist'])
  const [gear, setGear] = useState<string>('哑铃')
  const [modality, setModality] = useState<string>('抗阻')
  const [coachCore, setCoachCore] = useState(false)
  const [aliases, setAliases] = useState(initialAliases)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const subOptions = useMemo(() => SUB_REGIONS[muscle] || [], [muscle])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const name = nameZh.trim()
    if (!name) {
      setError('请填写中文名')
      return
    }
    setBusy(true)
    setError('')
    try {
      const created = await createExercise({
        name_zh: name,
        name_en: nameEn.trim() || undefined,
        muscle,
        secondary_muscles: secondaryMuscles.filter((m) => m !== muscle),
        sub_region: subRegion || null,
        slot_roles: slotRoles,
        gear,
        modality,
        coach_core: coachCore,
        needs_review: true,
        aliases: aliases
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      })
      onCreated(created.id)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '创建失败')
      setBusy(false)
    }
  }

  return (
    <div className="create-modal" role="dialog" aria-modal="true">
      <form className="create-card" onSubmit={onSubmit}>
        <div className="create-head">
          <strong>新建动作</strong>
          <span>创建后进入编辑页补要领与示范视频</span>
        </div>

        <div className="create-grid">
          <label>
            中文名 *
            <input
              value={nameZh}
              onChange={(e) => setNameZh(e.target.value)}
              placeholder="例如：上斜哑铃飞鸟"
              autoFocus
            />
          </label>
          <label>
            英文名
            <input
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              placeholder="可选，默认用中文名"
            />
          </label>
          <label>
            主练部位
            <select
              value={muscle}
              onChange={(e) => {
                const nextMuscle = e.target.value
                setMuscle(nextMuscle)
                setSecondaryMuscles((prev) => prev.filter((m) => m !== nextMuscle))
                setSubRegion('')
              }}
            >
              {MUSCLES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label>
            器械
            <select value={gear} onChange={(e) => setGear(e.target.value)}>
              {GEARS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="create-span-2">
            协同部位（可选，同步 H5 人体小人 & AI 排课）
            <div className="create-chips">
              {BODY_MUSCLES.filter((m) => m !== muscle).map((m) => {
                const on = secondaryMuscles.includes(m)
                return (
                  <button
                    key={m}
                    type="button"
                    className={`create-chip ${on ? 'on' : ''}`}
                    onClick={() =>
                      setSecondaryMuscles((prev) =>
                        on ? prev.filter((x) => x !== m) : [...prev, m],
                      )
                    }
                  >
                    {m}
                  </button>
                )
              })}
            </div>
          </label>
          <label className="create-span-2">
            靶区细分（可多选）
            <div className="create-chips">
              {subOptions.map((s) => {
                const on = parseSubRegions(subRegion).includes(s)
                return (
                  <button
                    key={s}
                    type="button"
                    className={`create-chip ${on ? 'on' : ''}`}
                    onClick={() => setSubRegion(toggleSubRegion(subRegion, s))}
                  >
                    {s}
                  </button>
                )
              })}
            </div>
          </label>
          <label className="create-span-2">
            动作定位
            <div className="create-chips">
              {PLAN_SLOT_ROLES.map((r) => {
                const on = slotRoles.includes(r.value)
                return (
                  <button
                    key={r.value}
                    type="button"
                    className={`create-chip ${on ? 'on' : ''}`}
                    onClick={() =>
                      setSlotRoles((prev) =>
                        on ? prev.filter((x) => x !== r.value) : [...prev, r.value],
                      )
                    }
                  >
                    {r.label}
                  </button>
                )
              })}
            </div>
          </label>
          <label>
            训练模态
            <select value={modality} onChange={(e) => setModality(e.target.value)}>
              {MODALITIES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label>
            精选主力
            <select
              value={coachCore ? '1' : '0'}
              onChange={(e) => setCoachCore(e.target.value === '1')}
            >
              <option value="0">否 · 普通动作</option>
              <option value="1">是 · H5/AI 优先</option>
            </select>
          </label>
        </div>

        <label className="create-aliases">
          别名（每行一个，可选）
          <textarea
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
            placeholder="飞鸟&#10;上斜飞鸟"
          />
        </label>

        {error ? <div className="create-error">{error}</div> : null}

        <div className="create-actions">
          <button type="button" className="ghost" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="submit" className="primary" disabled={busy || !nameZh.trim()}>
            {busy ? '创建中…' : '创建并进入精修'}
          </button>
        </div>
      </form>
    </div>
  )
}
