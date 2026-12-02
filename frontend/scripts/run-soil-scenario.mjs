/**
 * 端到端场景验证：在 Node 内置 test runner 里模拟浏览器 localStorage，
 * 完整复现「存储写满 → 假确认修复 → 旧凭据拦截 → 重发凭据 → 幂等配肥 → 样地隔离」。
 *
 * 运行：node scripts/run-soil-scenario.mjs
 * 依赖 esbuild（vite 的自带依赖，已在 node_modules 中）。
 */
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

// ---- 浏览器环境桩：可模拟配额写满的 localStorage ----
class MockLocalStorage {
  constructor() {
    this.map = new Map()
    this.full = false
  }
  setItem(key, value) {
    if (this.full) {
      const err = new DOMException('配额已满', 'QuotaExceededError')
      err.code = 22
      throw err
    }
    this.map.set(key, String(value))
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null
  }
  removeItem(key) {
    this.map.delete(key)
  }
  clear() {
    this.map.clear()
  }
}

const storage = new MockLocalStorage()
globalThis.window = { localStorage: storage }
globalThis.localStorage = storage
globalThis.DOMException = DOMException

// ---- 用 esbuild 把 TS 源码（含 @ 别名）打成单文件再动态导入 ----
const outfile = path.join(here, '.soil-scenario.bundle.mjs')
await build({
  entryPoints: [path.join(root, 'src/api/local-service.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile,
  alias: { '@': path.join(root, 'src') },
  logLevel: 'silent',
})

const service = await import(outfile)
const {
  confirmFertilizer,
  confirmSoilSample,
  listApplications,
  listPlotChecks,
  listSoilConfirmTx,
  parseCredential,
  registerPlotCheck,
  reloadCache,
  reloadLedgers,
  resetModule,
  runAction,
  setFailWrites,
  soilStatus,
  verifyCredential,
} = service

function rowStatus(moduleKey, id) {
  return service.listEntries(moduleKey).items.find((r) => Number(r.id) === id)?.status
}

function resetAll() {
  resetModule('soil')
  resetModule('fertilizer')
  storage.removeItem('nursery-marker:soil-confirm-tx')
  storage.removeItem('nursery-marker:fertilizer-application')
  storage.removeItem('nursery-marker:plot-check')
  storage.removeItem('nursery-marker:soil-confirm-seq')
  reloadLedgers()
  setFailWrites(false)
  storage.full = false
}

test('场景：土样假确认修复 + 凭据新旧裁决 + 幂等配肥 + 样地隔离', async (t) => {
  resetAll()
  assert.equal(rowStatus('soil', 1), '草稿', '前置：样本 #1 初始为草稿')
  assert.equal(rowStatus('soil', 3), '已确认', '前置：样本 #3 初始已确认')

  let staleCred = ''
  let newCred = ''

  await t.test('1. 存储写满时确认 #1：三个入口都不能算作完成', () => {
    setFailWrites(true)
    storage.full = true
    const r1 = confirmSoilSample(1)
    assert.equal(r1.ok, false, '存储写满时确认必须失败')
    assert.equal(r1.persisted, false)
    staleCred = r1.credential
    assert.ok(parseCredential(staleCred), '失败办理也导出一张凭据（旧凭据）')

    // 列表入口
    assert.equal(rowStatus('soil', 1), '草稿', '列表页不能残留已确认结果')
    // 通用动作入口同样被存储故障拦下
    const generic = runAction('soil', 1, '确认样本')
    assert.equal(generic.ok, false, '通用动作在存储写满时也必须返回失败')

    // 同一会话内系统已能识别这是失败凭据（内存账本留痕）
    const sameSession = verifyCredential(staleCred, 'PLOT-0001')
    assert.equal(sameSession.ok, false)
    assert.equal(sameSession.reason, 'confirm-failed-stale')

    // 重开入口：重读本机存储里的样本表，样本仍是草稿而非已确认
    // （办理账本此刻在内存中留痕，等空间恢复后补落盘，对应题述中手机被回收发生在重确认之后）
    reloadCache()
    assert.equal(rowStatus('soil', 1), '草稿', '重开详情仍是草稿，不是已确认')

    // 存储仍满、失败账本暂未落盘时，旧凭据的任何配肥尝试都不会成功
    const afterReopen = verifyCredential(staleCred, 'PLOT-0001')
    assert.equal(afterReopen.ok, false)
    assert.equal(afterReopen.reason, 'confirm-failed-stale', '内存账本留痕仍能裁决失败凭据')
    const fert = confirmFertilizer(1, staleCred, 'PLOT-0001')
    assert.equal(fert.ok, false, '旧凭据试办配肥必须被拒')
    assert.equal(listApplications().length, 0, '没有产生任何实用配肥')
    assert.equal(rowStatus('fertilizer', 1), '草稿', '施肥记录未被确认')
  })

  await t.test('2. 清出空间后重确认 #1：新办理办成并落盘，样本真实可查', () => {
    setFailWrites(false)
    storage.full = false
    const r2 = confirmSoilSample(1)
    assert.equal(r2.ok, true, '恢复空间后确认成功')
    assert.equal(r2.persisted, true)
    newCred = r2.credential
    const newTx = parseCredential(newCred)
    assert.notEqual(
      newTx.办理号,
      parseCredential(staleCred).办理号,
      '补正产生的是新办理号，且与旧办理号不重号',
    )

    // 列表与重开一致
    assert.equal(rowStatus('soil', 1), '已确认', '列表显示已确认')
    reloadCache()
    reloadLedgers()
    assert.equal(rowStatus('soil', 1), '已确认', '重开后仍是已确认（真实落盘）')
    assert.equal(soilStatus(1), '已确认')

    // 办成账本已落盘，重开后仍可凭办理号追溯
    const txs = listSoilConfirmTx()
    const successTx = txs.find((item) => item.办理号 === newTx.办理号)
    assert.ok(successTx, '办成办理在重开后的账本里仍存在')
    assert.equal(successTx.outcome, '办成')
    assert.equal(successTx.persisted, true)
  })

  await t.test('2b. 失败办理在恢复空间后补落盘：手机回收重开，旧凭据仍判失败旧记录', () => {
    // 施肥员已在自己离线界面登记 #1 样地的现场核对
    registerPlotCheck('PLOT-0001')
    // 重确认期间 flushPendingFailedTx 已把内存里的失败办理补写进本机账本
    const durableTxs = JSON.parse(storage.getItem('nursery-marker:soil-confirm-tx'))
    const staleNo = parseCredential(staleCred).办理号
    const durableFailed = durableTxs.find((item) => item.办理号 === staleNo)
    assert.ok(durableFailed, '失败办理已补落盘')
    assert.equal(durableFailed.outcome, '失败')

    // 模拟手机被系统回收：再重开一次，账本从本机存储重建
    reloadCache()
    reloadLedgers()
    const afterRecycle = verifyCredential(staleCred, 'PLOT-0001')
    assert.equal(afterRecycle.ok, false)
    assert.equal(
      afterRecycle.reason,
      'confirm-failed-stale',
      '回收重开后旧凭据仍能追到失败办理，不会被当成新凭据',
    )
    // 新凭据不受影响
    assert.equal(verifyCredential(newCred, 'PLOT-0001').ok, true)
  })

  await t.test('3. 施肥员的凭据冲突：旧凭据被拦，新凭据可核对', () => {
    // 手机被系统回收后，施肥员手上同时有早先本地导出的旧凭据和重发的新凭据。
    const staleCheck = verifyCredential(staleCred, 'PLOT-0001')
    assert.equal(staleCheck.ok, false, '旧凭据不能据此确认配肥')
    assert.ok(
      ['credential-unknown', 'confirm-failed-stale'].includes(staleCheck.reason),
      '旧凭据要么查无办理、要么追到失败办理，两种情况都拒绝',
    )

    const goodCheck = verifyCredential(newCred, 'PLOT-0001')
    assert.equal(goodCheck.ok, true, '新凭据能追到当前办成的原办理号')
    assert.equal(goodCheck.reason, 'ready')
  })

  await t.test('4. 现场核对门控：没登记自己核对的样地只能待核', () => {
    assert.deepEqual(listPlotChecks(), ['PLOT-0001'])

    // 没登记过现场核对的样地 → 一律先待核
    const pending = verifyCredential(newCred, 'PLOT-0002')
    assert.equal(pending.ok, false)
    assert.equal(pending.reason, 'plot-not-checked', '没登记现场核对的样地必须待核')

    // 登记过现场核对后，才轮到凭据与样地的绑定校验 → 样地不符
    registerPlotCheck('PLOT-0002')
    const mismatch = verifyCredential(newCred, 'PLOT-0002')
    assert.equal(mismatch.ok, false)
    assert.equal(mismatch.reason, 'plot-mismatch', '现场已核对但凭据属于别的样地')
  })

  await t.test('5. #3 可用于自己的样地，不能代用到 #1 的样地', () => {
    const r3 = confirmSoilSample(3)
    assert.equal(r3.ok, true)
    const cred3 = r3.credential
    const mismatch = confirmFertilizer(2, cred3, 'PLOT-0001')
    assert.equal(mismatch.ok, false)
    assert.equal(mismatch.reason, 'plot-mismatch', '#3 的凭据不得代用到 #1 的样地')

    registerPlotCheck('PLOT-0003')
    const own = confirmFertilizer(2, cred3, 'PLOT-0003')
    assert.equal(own.ok, true, '#3 可用于 PLOT-0003 自己的样地')
    assert.equal(own.soilId, 3)
    assert.equal(listApplications().length, 1, '至此只有 #3 产生了一条实用配肥')
  })

  await t.test('6. 新凭据确认 #1 配肥：写回实用样本/样地，重试只回放一次', () => {
    const before = listApplications().length
    const first = confirmFertilizer(1, newCred, 'PLOT-0001')
    assert.equal(first.ok, true)
    assert.equal(first.replayed, false)
    assert.equal(first.soilId, 1)
    assert.equal(first.样地编号, 'PLOT-0001')
    assert.equal(listApplications().length, before + 1)

    const fertRow = service.listEntries('fertilizer').items.find((r) => Number(r.id) === 1)
    assert.equal(fertRow.status, '已确认')
    assert.equal(String(fertRow.实用样本), '1', '实用样本写回配肥记录')
    assert.equal(fertRow.实用样地, 'PLOT-0001', '实用样地写回配肥记录')
    assert.equal(fertRow.土样办理号, first.办理号)

    // 原重试只能确认 #1 一次：同一凭据重复办理只回放，不新增实用配肥
    const retry = confirmFertilizer(1, newCred, 'PLOT-0001')
    assert.equal(retry.ok, true)
    assert.equal(retry.replayed, true, '重试识别为同一办理的回放')
    assert.equal(listApplications().length, before + 1, '重开/重试只有一次实用配肥')

    // 换一条施肥记录、同一办理号仍然只回放，且不改动其他记录的实用字段
    const fert3Before = service.listEntries('fertilizer').items.find((r) => Number(r.id) === 3)
    assert.equal(fert3Before.实用样地 ?? '', '', '回放前 #3 没有写回任何实用样地')
    const retryOther = confirmFertilizer(3, newCred, 'PLOT-0001')
    assert.equal(retryOther.replayed, true)
    assert.equal(listApplications().length, before + 1)
    const fert3 = service.listEntries('fertilizer').items.find((r) => Number(r.id) === 3)
    assert.equal(fert3.实用样地 ?? '', '', '回放不会把实用样地写到其他施肥记录上')
    assert.equal(fert3.土样办理号 ?? '', '', '回放不会把办理号写到其他施肥记录上')
  })

  await t.test('7. 错误样地与正常样地的操作各自独立', () => {
    const apps = listApplications()
    const forPlot1 = apps.filter((a) => a.样地编号 === 'PLOT-0001')
    const forPlot3 = apps.filter((a) => a.样地编号 === 'PLOT-0003')
    assert.equal(forPlot1.length, 1, '#1 样地只有一条实用配肥')
    assert.equal(forPlot3.length, 1, '#3 样地的配肥独立保留')
    assert.notEqual(forPlot1[0].办理号, forPlot3[0].办理号)

    assert.equal(verifyCredential('不是JSON', 'PLOT-0001').reason, 'credential-broken')
    const unknown = verifyCredential(
      JSON.stringify({
        kind: 'soil-sample-credential',
        办理号: 'NOPE',
        soilId: 1,
        样地编号: 'PLOT-0001',
      }),
      'PLOT-0001',
    )
    assert.equal(unknown.reason, 'credential-unknown')
  })
})

test('通用动作在存储写满时不再产生假确认（回归）', () => {
  resetAll()
  setFailWrites(true)
  storage.full = true
  const result = runAction('soil', 2, '确认样本')
  assert.equal(result.ok, false)
  assert.equal(rowStatus('soil', 2), '待确认', '状态保持写入前的原样')
  reloadCache()
  assert.equal(rowStatus('soil', 2), '待确认', '重开后状态一致')
  setFailWrites(false)
  storage.full = false
})
