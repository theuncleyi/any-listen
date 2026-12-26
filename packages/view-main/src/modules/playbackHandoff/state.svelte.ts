export const handoffState = $state<{
  myDeviceId: string
  sessions: AnyListen.IPCSync.PlaybackSession[]
}>({
  myDeviceId: '',
  sessions: [],
})
