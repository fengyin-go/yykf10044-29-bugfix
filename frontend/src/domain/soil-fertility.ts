import {
  StorageFullError,
  listRows,
  nextSequence,
  persist,
  saveRows,
} from '@/data/local-store'
import type {
  CredentialCheck,
  CredentialReason,
  FertilizerApplication,
  SoilConfirmTx,
  SoilCredential,
} from '@/data/types'

/**
 * 土样确认办理 + 施肥配肥核对。
 *
 * 背景：手机存储写满时「确认样本」曾经只改内存、没真正落盘，
 * 列表残留「已确认」，重开详情却还是草稿（假确认）。本模块把
 * 「确认样本」做成一笔可追溯的办理，账本与样本表是两份独立数据：
 *  - 每次尝试都有唯一办理号和本地导出凭据；
 *  - 存储写满 → 样本表保持原状（仍是草稿/待确认），失败办理另立账本；
 *    账本是独立小记录，能写就落盘（重开不丢），写不进也不影响样本表；
 *  - 清出空间重确认 → 新办理号办成，样本真正写成「已确认」并落盘，
 *    旧凭据据此被识别为失败旧记录；
 *  - 施肥员只能拿「能追到当前办成办理号」的凭据为对应样地确认配肥，
 *    同一样本的凭据不能代用到别的样地，同一办理只产生一次实用配肥。
 */

export const SOIL_MODULE = 'soil'
export const FERTILIZER_MODULE = 'fertilizer'
export const SOIL_TX_STORAGE_KEY = 'nursery-marker:soil-confirm-tx'
export const FERT_APP_STORAGE_KEY = 'nursery-marker:fertilizer-application'
export const PLOT_CHECK_STORAGE_KEY = 'nursery-marker:plot-check'
export const SOIL_TX_SEQ_KEY = 'nursery-marker:soil-confirm-seq'
export const CREDENTIAL_KIND = 'soil-sample-credential'

// 施肥员在自己离线界面登记过现场核对的样地。
let plotChecks: Set<string> | null = null
// 土样确认办理账本：失败与办成的办理都在，凭据是否有效全靠它裁决。
let txLedger: SoilConfirmTx[] | null = null
// 实际配肥记录：与施肥模块里的记录一一对应。
let applications: FertilizerApplication[] | null = null

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(key)
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function loadPlotChecks(): Set<string> {
  if (plotChecks === null) {
    plotChecks = new Set(readJson<string[]>(PLOT_CHECK_STORAGE_KEY, []))
  }
  return plotChecks
}

function loadTxLedger(): SoilConfirmTx[] {
  if (txLedger === null) {
    txLedger = readJson<SoilConfirmTx[]>(SOIL_TX_STORAGE_KEY, [])
  }
  return txLedger
}

function loadApplications(): FertilizerApplication[] {
  if (applications === null) {
    applications = readJson<FertilizerApplication[]>(FERT_APP_STORAGE_KEY, [])
  }
  return applications
}

/** 测试辅助：清掉账本缓存，模拟重开应用后从本机存储重新读取。 */
export function reloadLedgers(): void {
  plotChecks = null
  txLedger = null
  applications = null
}

function persistPlotChecks(): void {
  persist(PLOT_CHECK_STORAGE_KEY, JSON.stringify([...loadPlotChecks()]))
}

function persistTxLedger(): void {
  persist(SOIL_TX_STORAGE_KEY, JSON.stringify(loadTxLedger()))
}

function persistApplications(): void {
  persist(FERT_APP_STORAGE_KEY, JSON.stringify(loadApplications()))
}

/**
 * 存储写满期间，失败办理可能只留在内存账本里、没写进本机。
 * 存储恢复后，在任何凭据核对/办理前先把这些失败办理补落盘，
 * 保证重开应用后旧凭据依然能被追到、并被裁决为失败旧记录。
 * 注意：以本机存储里的账本为基准合并，避免把内存里的新条目当成已落盘。
 */
function flushPendingFailedTx(): void {
  const stored = readJson<SoilConfirmTx[]>(SOIL_TX_STORAGE_KEY, [])
  const storedNos = new Set(stored.map((item) => item.办理号))
  const missing = loadTxLedger().filter((item) => !storedNos.has(item.办理号))
  if (!missing.length) return
  try {
    persist(SOIL_TX_STORAGE_KEY, JSON.stringify([...stored, ...missing]))
  } catch {
    /* 存储仍不可用：继续保留内存留痕，下次再补写。 */
  }
}

function nowText(): string {
  return new Date().toISOString()
}

function nextHandlingNo(): string {
  // 序号单调递增且独立持久化：账本写失败也不会让两次办理拿到同一个号。
  const seq = nextSequence(SOIL_TX_SEQ_KEY)
  const rand = Math.random().toString(36).slice(2, 8)
  return `SOIL-TX-${String(seq).padStart(4, '0')}-${Date.now().toString(36)}-${rand}`
}

function nextApplicationId(): number {
  return loadApplications().reduce((max, item) => Math.max(max, item.id), 0) + 1
}

function findSoilRow(soilId: number) {
  return listRows(SOIL_MODULE).find((row) => Number(row.id) === Number(soilId))
}

/** 某个样本当前真正落盘的状态（重开应用后读的也是这份）。 */
export function soilStatus(soilId: number): string | undefined {
  return findSoilRow(soilId)?.status
}

function buildCredential(tx: SoilConfirmTx): SoilCredential {
  return {
    kind: CREDENTIAL_KIND,
    办理号: tx.办理号,
    soilId: tx.soilId,
    样本登记编号: tx.样本登记编号,
    样地编号: tx.样地编号,
    createdAt: tx.createdAt,
  }
}

/** 本地导出样本凭据：离线界面之间传递的就是这段 JSON 文本。 */
export function exportCredential(tx: SoilConfirmTx): string {
  return JSON.stringify(buildCredential(tx))
}

export function parseCredential(raw: string): SoilCredential | null {
  try {
    const data = JSON.parse(raw) as Partial<SoilCredential>
    if (
      !data ||
      data.kind !== CREDENTIAL_KIND ||
      typeof data.办理号 !== 'string' ||
      typeof data.soilId !== 'number' ||
      typeof data.样地编号 !== 'string'
    ) {
      return null
    }
    return data as SoilCredential
  } catch {
    return null
  }
}

function findTx(handlingNo: string): SoilConfirmTx | undefined {
  return loadTxLedger().find((item) => item.办理号 === handlingNo)
}

/** 该办理号是否已经产生过实用配肥。 */
export function handlingApplied(handlingNo: string): boolean {
  return loadApplications().some((item) => item.办理号 === handlingNo)
}

/** 该样本是否已有办成且落盘的确认办理。 */
export function confirmedTxOfSoil(soilId: number): SoilConfirmTx | undefined {
  const matches = loadTxLedger().filter(
    (item) => item.soilId === Number(soilId) && item.outcome === '办成' && item.persisted,
  )
  return matches.length ? matches[matches.length - 1] : undefined
}

const REASON_MESSAGE: Record<CredentialReason, string> = {
  'credential-broken': '凭据内容已损坏，无法识别',
  'credential-unknown': '凭据没有对应的办理记录，不能据此确认配肥',
  'confirm-failed-stale': '该凭据来自一次存储写入失败的旧办理，样本并未真正确认，需向土壤样本入口索取重发的新凭据',
  'plot-not-checked': '施肥员尚未登记该样地的现场核对，配肥暂缓待核',
  'plot-mismatch': '该凭据绑定的是其他样地的土样，不能代用到当前样地',
  'sample-not-confirmed': '凭据对应的样本当前未处于已确认状态，配肥不能采用',
  ready: '凭据有效，对应样本已确认，可办理配肥',
}

/**
 * 核对一张本地导出的样本凭据。
 * 系统据此判断它对应的是「已保存的办理」还是「此前失败留下的旧记录」。
 */
export function verifyCredential(raw: string, targetPlot: string): CredentialCheck {
  flushPendingFailedTx()
  const credential = parseCredential(raw)
  const base = {
    办理号: credential?.办理号 ?? '',
    soilId: credential?.soilId ?? 0,
    样地编号: credential?.样地编号 ?? '',
    outcome: null,
    persisted: false,
    applied: false,
  }
  if (!credential) {
    return { ok: false, reason: 'credential-broken', message: REASON_MESSAGE['credential-broken'], ...base }
  }

  const tx = findTx(credential.办理号)
  if (!tx) {
    return { ok: false, reason: 'credential-unknown', message: REASON_MESSAGE['credential-unknown'], ...base }
  }

  const common = {
    ...base,
    办理号: tx.办理号,
    soilId: tx.soilId,
    样地编号: tx.样地编号,
    outcome: tx.outcome,
    persisted: tx.persisted,
    applied: handlingApplied(tx.办理号),
  }

  // 存储写满那一次尝试留下的旧凭据：办理失败、样本没存上，一律拦下。
  if (tx.outcome === '失败' || !tx.persisted) {
    return { ok: false, reason: 'confirm-failed-stale', message: REASON_MESSAGE['confirm-failed-stale'], ...common }
  }

  const row = findSoilRow(tx.soilId)
  if (!row || row.status !== '已确认') {
    return { ok: false, reason: 'sample-not-confirmed', message: REASON_MESSAGE['sample-not-confirmed'], ...common }
  }

  // 施肥员必须先在自己的离线界面登记现场核对的样地，再谈凭据是否匹配。
  if (!loadPlotChecks().has(targetPlot)) {
    return { ok: false, reason: 'plot-not-checked', message: REASON_MESSAGE['plot-not-checked'], ...common }
  }

  // 凭据与样地强绑定：#3 的凭据不能代用到 #1 的样地。
  if (targetPlot && tx.样地编号 !== targetPlot) {
    return { ok: false, reason: 'plot-mismatch', message: REASON_MESSAGE['plot-mismatch'], ...common }
  }

  return { ok: true, reason: 'ready', message: REASON_MESSAGE.ready, ...common }
}

/** 施肥员登记自己现场核对过的样地（自己负责的样地才能继续办配肥）。 */
export function registerPlotCheck(plotNo: string): { ok: boolean; message: string } {
  const plot = plotNo.trim()
  if (!plot) {
    return { ok: false, message: '样地编号不能为空' }
  }
  try {
    loadPlotChecks().add(plot)
    persistPlotChecks()
    return { ok: true, message: `已登记样地 ${plot} 的现场核对` }
  } catch (error) {
    loadPlotChecks().delete(plot)
    if (error instanceof StorageFullError) {
      return { ok: false, message: error.message }
    }
    return { ok: false, message: '样地核对登记失败' }
  }
}

export function isPlotChecked(plotNo: string): boolean {
  return loadPlotChecks().has(plotNo)
}

/** 施肥员已在自己离线界面登记过现场核对的全部样地。 */
export function listPlotChecks(): string[] {
  return [...loadPlotChecks()]
}

export type ConfirmSoilResult = {
  ok: boolean
  message: string
  soilId: number
  办理号: string
  status: string
  credential: string
  persisted: boolean
}

/**
 * 确认土壤样本（一笔办理）。
 *
 * 关键次序：先落失败/成功办理的独立账本，再改样本表。
 * 存储写满时样本表写入抛错 → 样本状态原样保留（草稿还是草稿），
 * 账本里这条办理标为失败；账本与样本表相互独立，列表、重开、施肥
 * 三个入口都不会把它算作完成。清出空间后再次确认另开新办理号办成。
 */
export function confirmSoilSample(soilId: number): ConfirmSoilResult {
  flushPendingFailedTx()
  const rows = listRows(SOIL_MODULE)
  const index = rows.findIndex((row) => Number(row.id) === Number(soilId))
  if (index < 0) {
    return {
      ok: false,
      message: `没有找到编号为 ${soilId} 的土壤样本`,
      soilId,
      办理号: '',
      status: '',
      credential: '',
      persisted: false,
    }
  }

  const row = rows[index]
  const plotNo = String(row.样地编号 ?? '').trim()
  const handlingNo = nextHandlingNo()
  const createdAt = nowText()

  const updated = {
    ...row,
    status: '已确认',
    pending: false,
  }
  const nextRows = [...rows]
  nextRows[index] = updated

  try {
    // saveRows 内部先落盘后改缓存：写满会抛 StorageFullError，缓存不动。
    saveRows(SOIL_MODULE, nextRows)
  } catch (error) {
    const failed: SoilConfirmTx = {
      办理号: handlingNo,
      soilId: Number(soilId),
      样本登记编号: String(row.登记编号 ?? ''),
      样地编号: plotNo,
      outcome: '失败',
      status: String(row.status),
      persisted: false,
      createdAt,
      reason: error instanceof StorageFullError ? error.message : '样本确认写入失败',
    }
    // 失败办理写独立账本：账本是另一份小数据，存储恢复后即可落盘，
    // 即使此刻仍写不进，内存账本也保证本次会话的凭据裁决正确。
    loadTxLedger().push(failed)
    try {
      persistTxLedger()
    } catch {
      /* 存储仍满：内存留痕，恢复空间后的下一次办理会补写。 */
    }
    return {
      ok: false,
      message: `存储写入失败，样本 ${soilId} 仍为「${row.status}」，本次确认不能算作完成`,
      soilId: Number(soilId),
      办理号: handlingNo,
      status: String(row.status),
      credential: exportCredential(failed),
      persisted: false,
    }
  }

  const succeeded: SoilConfirmTx = {
    办理号: handlingNo,
    soilId: Number(soilId),
    样本登记编号: String(row.登记编号 ?? ''),
    样地编号: plotNo,
    outcome: '办成',
    status: '已确认',
    persisted: true,
    createdAt,
  }
  // 先把存储满期间只留在内存的失败办理补落盘，再追加本次办成条目，
  // 保证失败凭据与本次办成凭据在重开后都能被追到。
  flushPendingFailedTx()
  loadTxLedger().push(succeeded)
  try {
    persistTxLedger()
  } catch (error) {
    // 样本已落盘但账本没写全：回滚样本状态，保证「没有账本就没有确认」。
    saveRows(SOIL_MODULE, rows)
    loadTxLedger().pop()
    const message = error instanceof StorageFullError ? error.message : '办理账本写入失败'
    return {
      ok: false,
      message,
      soilId: Number(soilId),
      办理号: handlingNo,
      status: String(row.status),
      credential: '',
      persisted: false,
    }
  }

  return {
    ok: true,
    message: `土壤样本 ${soilId} 已确认并保存到本机，办理号 ${handlingNo}`,
    soilId: Number(soilId),
    办理号: handlingNo,
    status: '已确认',
    credential: exportCredential(succeeded),
    persisted: true,
  }
}

export type ConfirmFertilizerResult = {
  ok: boolean
  message: string
  reason?: CredentialReason
  办理号: string
  soilId: number
  样地编号: string
  fertilizerId: number | null
  /** 同一办理号重放时为 true，不重复产生配肥记录。 */
  replayed: boolean
}

/**
 * 施肥员第一次尝试确认配肥：拿本地导出的样本凭据核对当前样地。
 *
 * - 旧凭据（失败办理）→ 拒绝，提示待核；
 * - 能追到当前办成办理号的凭据且样地一致、现场已核对 → 实际确认；
 * - 同一办理号重试只回放原结果，不会产生第二条实用配肥；
 * - 实用样本与样地写回实际配肥记录。
 */
export function confirmFertilizer(
  fertilizerId: number,
  rawCredential: string,
  targetPlot: string,
): ConfirmFertilizerResult {
  const fertRows = listRows(FERTILIZER_MODULE)
  const fertIndex = fertRows.findIndex((row) => Number(row.id) === Number(fertilizerId))
  if (fertIndex < 0) {
    return {
      ok: false,
      message: `没有找到编号为 ${fertilizerId} 的施肥记录`,
      reason: 'credential-unknown',
      办理号: '',
      soilId: 0,
      样地编号: targetPlot,
      fertilizerId: null,
      replayed: false,
    }
  }

  const check = verifyCredential(rawCredential, targetPlot)

  // 幂等重放：同一办成办理号已经办过配肥，直接回放，不再落第二条记录。
  if (check.办理号 && handlingApplied(check.办理号)) {
    const existing = loadApplications().find((item) => item.办理号 === check.办理号)
    return {
      ok: true,
      message: `该办理已确认过配肥，回放原结果（施肥记录 #${existing?.fertilizerId ?? fertilizerId}），不重复产生实用配肥`,
      办理号: check.办理号,
      soilId: check.soilId,
      样地编号: check.样地编号,
      fertilizerId: existing?.fertilizerId ?? Number(fertilizerId),
      replayed: true,
    }
  }

  if (!check.ok) {
    return {
      ok: false,
      message: check.message,
      reason: check.reason,
      办理号: check.办理号,
      soilId: check.soilId,
      样地编号: targetPlot,
      fertilizerId: null,
      replayed: false,
    }
  }

  const handlingNo = check.办理号
  const updatedFert = {
    ...fertRows[fertIndex],
    status: '已确认',
    pending: false,
    实用样本: String(check.soilId),
    实用样地: targetPlot,
    土样办理号: handlingNo,
  }
  const nextFertRows = [...fertRows]
  nextFertRows[fertIndex] = updatedFert

  const application: FertilizerApplication = {
    id: nextApplicationId(),
    办理号: handlingNo,
    fertilizerId: Number(fertilizerId),
    soilId: check.soilId,
    样地编号: targetPlot,
    createdAt: nowText(),
  }

  try {
    saveRows(FERTILIZER_MODULE, nextFertRows)
    loadApplications().push(application)
    persistApplications()
  } catch (error) {
    // 配肥记录或应用账本没写全：回滚内存，本次不算确认成功。
    applications = loadApplications().filter((item) => item.办理号 !== handlingNo)
    const message = error instanceof StorageFullError ? error.message : '配肥记录写入失败'
    return {
      ok: false,
      message,
      reason: 'sample-not-confirmed',
      办理号: handlingNo,
      soilId: check.soilId,
      样地编号: targetPlot,
      fertilizerId: null,
      replayed: false,
    }
  }

  return {
    ok: true,
    message: `施肥记录 ${fertilizerId} 已确认，采用土壤样本 ${check.soilId}（样地 ${targetPlot}），办理号 ${handlingNo}`,
    办理号: handlingNo,
    soilId: check.soilId,
    样地编号: targetPlot,
    fertilizerId: Number(fertilizerId),
    replayed: false,
  }
}

export function listSoilConfirmTx(): SoilConfirmTx[] {
  return loadTxLedger().map((item) => ({ ...item }))
}

export function listApplications(): FertilizerApplication[] {
  return loadApplications().map((item) => ({ ...item }))
}
