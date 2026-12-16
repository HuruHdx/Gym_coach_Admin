/** H5 计划库展示栏目（仅前端分组；不影响 AI 教练筛选） */
export const SCENE_TAGS = [
  '热门计划',
  '女性专项',
  '新手入门',
  '进阶强化',
  '居家训练',
  '增肌专项',
  '减脂塑形',
  '博主同款',
] as const

/** AI 教练筛选用的训练实质目标（多选） */
export const PLAN_GOAL_TAGS = ['增肌', '减脂', '力量', '塑形', '体能恢复'] as const

/** AI 教练筛选用的适用人群（单选） */
export const PLAN_AUDIENCE_OPTIONS = ['通用', '女性优先', '男性优先'] as const
