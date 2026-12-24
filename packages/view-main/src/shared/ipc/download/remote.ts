import { downloadActionEvent } from './event'

export default {
  async downloadAction(action) {
    downloadActionEvent.emit(action)
  },
} satisfies Partial<AnyListen.IPC.ClientIPC>
