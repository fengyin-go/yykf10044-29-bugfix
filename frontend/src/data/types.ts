/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}

/** 土样确认办理的最终结局：只有办成（已落盘）或失败（例如存储写满）。 */
export type SoilTxOutcome = '办成' | '失败'

/**
 * 一次「确认样本」办理尝试。
 * 无论存储是否写满都登记在此账本里：
 * - 失败的办理留下凭据，施肥端据此识别「旧凭据」；
 * - 办成的办理与样本、样地绑定，是唯一可追溯的真实确认。
 */
export type SoilConfirmTx = {
  /** 办理号，每次确认尝试唯一，重开会原样保留。 */
  办理号: string
  soilId: number
  样本登记编号: string
  样地编号: string
  outcome: SoilTxOutcome
  status: string
  /** 本次尝试是否真正写进了本机存储。 */
  persisted: boolean
  createdAt: string
  reason?: string
}

/** 本地导出的样本凭据，施肥员离线界面拿到的就是它。 */
export type SoilCredential = {
  kind: 'soil-sample-credential'
  办理号: string
  soilId: number
  样本登记编号: string
  样地编号: string
  createdAt: string
}

/** 凭据核对结论的原因码，方便两个入口（土壤样本 / 施肥记录）做同一套判断。 */
export type CredentialReason =
  | 'credential-broken'
  | 'credential-unknown'
  | 'confirm-failed-stale'
  | 'plot-not-checked'
  | 'plot-mismatch'
  | 'sample-not-confirmed'
  | 'ready'

export type CredentialCheck = {
  ok: boolean
  reason: CredentialReason
  message: string
  办理号: string
  soilId: number
  样地编号: string
  outcome: SoilTxOutcome | null
  persisted: boolean
  /** 是否已产生过实用配肥（同一办理只允许一次）。 */
  applied: boolean
}

/** 一条实际配肥记录：写回施肥模块，且与某个办成的土样办理号绑定。 */
export type FertilizerApplication = {
  id: number
  办理号: string
  fertilizerId: number
  soilId: number
  样地编号: string
  createdAt: string
}
