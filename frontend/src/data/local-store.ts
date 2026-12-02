import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
export const STORAGE_KEY = 'nursery-marker:entries'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * 手机存储写不进去（配额写满）时抛出。
 * 与普通 Error 区分开，业务层可以明确告诉技术员「这次没存上，不能算办完」。
 */
export class StorageFullError extends Error {
  constructor(message = '手机存储已满，数据未能写入本机') {
    super(message)
    this.name = 'StorageFullError'
  }
}

// 故障注入：测试与离线排障时可以人为让本机写入失败，模拟手机存储写满。
let failWrites = false

export function setFailWrites(value: boolean): void {
  failWrites = value
}

export function writesFailing(): boolean {
  return failWrites
}

/** 把底层 setItem 的配额异常统一翻译成 StorageFullError。 */
export function persist(key: string, value: string): void {
  if (failWrites) {
    throw new StorageFullError()
  }
  try {
    window.localStorage.setItem(key, value)
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === 'QuotaExceededError' ||
        error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        error.code === 22)
    ) {
      throw new StorageFullError()
    }
    throw error
  }
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    persist(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallback, ...parsed }
  } catch {
    persist(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  // 先落盘，落盘成功后才更新内存缓存。
  // 存储写满时 persist 会抛 StorageFullError，缓存保持原样，
  // 列表页与重开详情读到的就是同一份真实状态，不会再出现「假确认」。
  persist(STORAGE_KEY, JSON.stringify(next))
  cache = next
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

/** 测试辅助：丢弃内存缓存，强制下次读取重新从本机存储加载，模拟重开应用。 */
export function reloadCache(): void {
  cache = null
}

/**
 * 单调递增序号：即使某次写入失败、账本没落盘，
 * 重开后序号仍向前走，保证办理号不会与旧记录重号。
 * 存储写满时序号键也写不进，此时只在内存里继续递增并返回。
 */
let memorySequence = 0

export function nextSequence(seqKey: string): number {
  const stored = Number(window.localStorage.getItem(seqKey) ?? '0') || 0
  memorySequence = Math.max(memorySequence, stored) + 1
  try {
    persist(seqKey, String(memorySequence))
  } catch {
    /* 存储写满：本次先用内存序号，恢复后下次写入会追平。 */
  }
  return memorySequence
}

export function storageKey(): string {
  return STORAGE_KEY
}
