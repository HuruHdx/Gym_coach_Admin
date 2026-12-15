export const EVAL_RUN_SUITE_LABEL: Record<string, string> = {
  full_release: '全量上线评测（74 题）',
  v2_single: '单轮快速检查（58 题）',
  smoke: '精简抽查（46 题）',
  core_long: '多轮对话（16 题）',
  core_single: '单轮核心',
  fat_loss: '减脂专项',
  multi_intent: '多意图',
}

export function evalRunSuiteLabel(suite: string | null | undefined): string {
  if (!suite) return ''
  return EVAL_RUN_SUITE_LABEL[suite] || suite
}
