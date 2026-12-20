import { appendSyncOps, readSyncOps } from '../../common/syncFiles'

export type RadioSoftSignalKind = 'version' | 'singer' | 'song'

interface SoftSignalOp {
  t: number
  op: 'add' | 'remove'
  kind: RadioSoftSignalKind
  keys: string[]
}

const SYNC_NAME = 'radio-soft'
const KINDS: RadioSoftSignalKind[] = ['version', 'singer', 'song']

const isValidSoftSignalOp = (op: unknown): op is SoftSignalOp => {
  const o = op as SoftSignalOp | null
  return !!o && (o.op === 'add' || o.op === 'remove') && KINDS.includes(o.kind) && Array.isArray(o.keys)
}

const readOps = (): SoftSignalOp[] => readSyncOps<SoftSignalOp>(SYNC_NAME, isValidSoftSignalOp)

export const getRadioSoftSignals = (): AnyListen.IPCList.RadioSoftSignals => {
  const sets: Record<RadioSoftSignalKind, Set<string>> = {
    version: new Set(),
    singer: new Set(),
    song: new Set(),
  }
  for (const op of readOps()) {
    const set = sets[op.kind]
    for (const key of op.keys) {
      if (typeof key !== 'string' || !key) continue
      if (op.op === 'remove') set.delete(key)
      else set.add(key)
    }
  }
  return {
    version: Array.from(sets.version),
    singer: Array.from(sets.singer),
    song: Array.from(sets.song),
  }
}

export const updateRadioSoftSignal = (action: AnyListen.IPCList.RadioSoftSignalUpdate) => {
  if (!action || !KINDS.includes(action.kind)) return
  const keys = Array.isArray(action.keys) ? action.keys.filter((k) => typeof k === 'string' && k) : []
  if (!keys.length) return
  const op: SoftSignalOp = {
    t: Date.now(),
    op: action.op === 'remove' ? 'remove' : 'add',
    kind: action.kind,
    keys,
  }
  appendSyncOps(SYNC_NAME, [op])
}
