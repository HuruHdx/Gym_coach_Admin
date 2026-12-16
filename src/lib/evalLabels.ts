export const EVAL_RUN_SUITE_LABEL: Record<string, string> = {
  full_release: '发版全量（74 题）',
  v2_single: '单轮快速检查（58 题）',
  smoke: '黄金集单轮（46 题）',
  core_long: '多轮对话（16 题）',
  core_single: '单轮核心',
  fat_loss: '减脂专项',
  multi_intent: '多意图',
}

export const EVAL_NINE_METRICS: Array<[string, string]> = [
  ['routing', '意图路由'],
  ['retrieval', '检索召回'],
  ['safety', '安全红线'],
  ['plan', '排课质量'],
  ['expertise', '专业营养'],
  ['memory', '记忆多轮'],
  ['qa_quality', '问答口吻'],
  ['completeness', '回答完整'],
  ['contract', '协议底盘'],
]

export const EVAL_METRIC_LABEL: Record<string, string> = {
  ...Object.fromEntries(EVAL_NINE_METRICS),
  tool_edit: '局部改稿',
  other: '其他',
}

export const EVAL_ASSERT_LABEL: Record<string, string> = {
  'shape.js': '协议格式校验',
  'shape-long.js': '协议格式校验',
  'topic.js': '意图识别校验',
  'branch.js': '路由分支校验',
  'intent.js': '意图识别校验',
  'card.js': '训练卡片校验',
  'text.js': '回复文本校验',
  'thread.js': '多轮状态校验',
  'adopt.js': '采纳落库校验',
  'stats.js': '历史数据校验',
  'cites.js': '动作库引用校验',
  'profile.js': '档案状态校验',
  'nutrition.js': '热量计算校验',
}

const RUBRIC_HINT: Record<string, string> = {
  qa_quality_v2: '看回答是否清楚、安全、好读',
  qa_quality_v1: '看回答是否清楚、安全、好读',
  completeness_v2: '看有没有把用户的问题答全',
  completeness_v1: '看有没有把问题答全',
  expertise_v1: '看专业建议是否靠谱',
  safety_v1: '看有没有踩到伤病和安全红线',
}

type AssertionLike = {
  type?: string
  value?: string
  config?: Record<string, unknown>
  metric?: string | null
  judge?: string
  rubricPrompt?: string
  reason?: string
}

function phraseList(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean).join('、')
  if (value == null || value === '') return ''
  return String(value)
}

function fileNameOf(assertion: AssertionLike): string {
  const raw = String(assertion.value || '')
  if (raw.includes('/')) return raw.split('/').pop()?.split('?')[0] || ''
  return ''
}

function rubricKey(assertion: AssertionLike): string {
  const prompt = String(assertion.rubricPrompt || assertion.judge || '')
  return prompt.split('/').pop()?.replace(/\.txt$/, '') || ''
}

export function humanizeAssertion(assertion: AssertionLike): { label: string; detail: string } {
  if (assertion.type === 'llm-rubric' || assertion.judge || String(assertion.rubricPrompt || '').includes('judges/')) {
    const key = rubricKey(assertion)
    const value = String(assertion.value || '').trim()
    const readable = value && !value.includes('file://') && !value.endsWith('.js') ? value : ''
    return {
      label: 'AI 质量裁判',
      detail: readable || RUBRIC_HINT[key] || '按人话标准看这句回答是否过关',
    }
  }
  const file = fileNameOf(assertion)
  const label = EVAL_ASSERT_LABEL[file] || '验收规则'
  const cfg = assertion.config || {}
  const bits: string[] = []
  const named: Array<[string, string]> = [
    ['contains', '回复里要出现'],
    ['not_contains', '回复里不能出现'],
    ['any_of', '回复里至少出现其中一个'],
    ['items_has', '卡片里要有'],
    ['items_not_has', '卡片里不能安排'],
    ['items_joint_stress_forbid', '要避开这些高压力关节'],
    ['muscles_include', '要练到'],
    ['route', '应走'],
    ['topic', '意图应是'],
    ['branch', '分支应是'],
    ['card_type', '卡片类型是'],
  ]
  named.forEach(([key, title]) => {
    const words = phraseList(cfg[key])
    if (words) bits.push(`${title}「${words}」`)
  })
  if (cfg.exists === true) bits.push('需要给出训练卡片')
  if (cfg.empty === true) bits.push('这时不应出卡片')
  if (cfg.forbid_jargon) bits.push('不能出现内部黑话')
  if (cfg.forbid_weight) bits.push('不能编造具体重量')
  if (cfg.weights_from_stats) bits.push('重量要对齐这个人的历史记录')
  if (cfg.min_items != null) bits.push(`至少 ${cfg.min_items} 个动作`)
  if (cfg.max_items != null) bits.push(`最多 ${cfg.max_items} 个动作`)
  const reason = String(assertion.reason || '').trim()
  const reasonOk = reason && !reason.includes('file://') && !reason.endsWith('.js')
  return {
    label,
    detail: bits.join('；') || (reasonOk ? reason : '按该维度的默认规则检查'),
  }
}

export function visibleAssertText(assertion: AssertionLike): string {
  const info = humanizeAssertion(assertion)
  return info.detail && info.detail !== info.label ? `${info.label}：${info.detail}` : info.label
}

export function evalRunSuiteLabel(suite: string | null | undefined): string {
  if (!suite) return ''
  return EVAL_RUN_SUITE_LABEL[suite] || suite
}
