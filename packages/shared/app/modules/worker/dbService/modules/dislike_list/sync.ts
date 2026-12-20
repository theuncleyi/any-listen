import { appendSyncOps, readSyncOps } from '../../../../../common/syncFiles'

const SYNC_NAME = 'dislike'

interface DislikeSyncOp {
  t: number
  op: 'add' | 'overwrite'
  items?: string[]
  rules?: string
}

const isValidDislikeOp = (op: unknown): op is DislikeSyncOp => {
  const o = op as DislikeSyncOp | null
  return !!o && (o.op === 'add' || o.op === 'overwrite')
}

const readOps = (): DislikeSyncOp[] => readSyncOps<DislikeSyncOp>(SYNC_NAME, isValidDislikeOp)

export const appendDislikeSyncOp = (op: Omit<DislikeSyncOp, 't'>) => {
  appendSyncOps(SYNC_NAME, [{ t: Date.now(), ...op }])
}

/** 合并本机不喜欢规则与共享文件中的其他端改动 */
export const mergeDislikeRules = (localRules: string): string => {
  const set = new Set<string>()
  for (const line of localRules.split('\n')) {
    const rule = line.trim()
    if (rule) set.add(rule)
  }
  for (const op of readOps()) {
    if (op.op === 'overwrite' && typeof op.rules === 'string') {
      set.clear()
      for (const line of op.rules.split('\n')) {
        const rule = line.trim()
        if (rule) set.add(rule)
      }
    } else if (op.op === 'add' && Array.isArray(op.items)) {
      for (const item of op.items) {
        if (typeof item !== 'string') continue
        const rule = item.trim()
        if (rule) set.add(rule)
      }
    }
  }
  return Array.from(set).join('\n')
}
