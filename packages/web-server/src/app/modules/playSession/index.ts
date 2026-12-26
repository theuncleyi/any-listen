// 跨端播放接力：各端定期上报当前播放状态（歌曲、进度、是否在播），其他端拉取后可以一键「继续听」。
// 纯内存保存即可：数据随时被新一次上报覆盖，服务重启后客户端会自动重新上报。

const MAX_SESSIONS = 8
const STALE_MS = 30 * 60 * 1000

const sessions = new Map<string, AnyListen.IPCSync.PlaybackSession>()

const pruneStale = (now = Date.now()) => {
  for (const [id, session] of sessions) {
    if (now - session.updatedAt > STALE_MS) sessions.delete(id)
  }
}

const sanitizeSession = (input: AnyListen.IPCSync.PlaybackSession): AnyListen.IPCSync.PlaybackSession | null => {
  if (!input || typeof input !== 'object') return null
  if (typeof input.deviceId !== 'string' || !input.deviceId.trim()) return null
  const musicInfo = input.musicInfo
  if (!musicInfo || typeof musicInfo !== 'object' || typeof musicInfo.id !== 'string' || !musicInfo.id) return null
  return {
    deviceId: input.deviceId.slice(0, 64),
    deviceName: String(input.deviceName ?? '').slice(0, 40) || 'Web',
    musicInfo,
    listId: input.listId ?? null,
    source: typeof input.source === 'string' ? input.source : undefined,
    playing: !!input.playing,
    progress: Number.isFinite(input.progress) ? Math.max(0, Math.round(input.progress)) : 0,
    duration: Number.isFinite(input.duration) ? Math.max(0, Math.round(input.duration)) : 0,
    updatedAt: Date.now(),
  }
}

export const reportPlaybackSession = (input: AnyListen.IPCSync.PlaybackSession) => {
  const session = sanitizeSession(input)
  if (!session) return
  sessions.set(session.deviceId, session)
  pruneStale()
  if (sessions.size <= MAX_SESSIONS) return
  // 超出上限时丢掉最久未更新的会话
  const oldest = [...sessions.values()].sort((a, b) => a.updatedAt - b.updatedAt)[0]
  if (oldest) sessions.delete(oldest.deviceId)
}

export const getPlaybackSessions = (): AnyListen.IPCSync.PlaybackSession[] => {
  pruneStale()
  return [...sessions.values()]
}
