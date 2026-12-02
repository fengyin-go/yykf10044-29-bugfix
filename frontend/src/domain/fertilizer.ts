import type { EntryRow } from '@/data/types'

export const MODULE = 'fertilizer'
export const ENTITY = '施肥记录'
export const NAME = '施肥记录'
export const OPERATION_TERM = "确认施肥"
export const FIELDS = ["施肥日期", "肥料种类", "施用量克", "施用方式", "实用样本", "实用样地", "土样办理号", "登记编号", "负责人", "附注"]
export const REQUIRED_FIELDS = ["施肥日期", "肥料种类", "施用量克"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认施肥": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
