import { mount, type ComponentExports } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'
import { closeMessageBoxEvent } from '@/shared/ipc/app/event'

import App from './App.svelte'

let app: ComponentExports<typeof App>
export const initNotify = () => {
  app = mount(App, {
    target: document.getElementById('root')!,
  })
  onDesconnected(() => {
    app.hide()
  })
}

let lastNotifyMessage = ''
let lastNotifyAt = 0
export const showNotify = (message?: string, duration = 3, textSelect?: boolean) => {
  if (!message) return
  // 过滤内部 worker 被销毁时抛出的无意义 "destroy" 错误提示
  if (/\bdestroy\b/i.test(message)) {
    console.warn('[notify] suppressed internal error:', message)
    return
  }
  // 同一条提示 800ms 内只弹一次（避免同一错误被重复触发时叠两行）
  const now = Date.now()
  if (message === lastNotifyMessage && now - lastNotifyAt < 800) return
  lastNotifyMessage = message
  lastNotifyAt = now
  if (message.length > 1000) {
    message = `${message.substring(0, 1000)}...`
  }
  app.show(message, duration, textSelect)
}

export const showNotifyBox = async (extId: string, key: string, options: AnyListen.IPCCommon.MessageDialogOptions) => {
  if (!options.detail) return 0
  const release = () => {
    app.hide(id)
    unsub()
    unsub2()
  }
  const unsub = onDesconnected(() => {
    onError(new Error('desconnected'))
    release()
  })
  const unsub2 = closeMessageBoxEvent.on((_key) => {
    if (key != _key) return
    release()
  })
  const id = app.show(options.detail, 3, options.textSelect, extId, () => {
    unsub()
    unsub2()
    onHide(0)
  })
  let onHide: (value: number) => void
  let onError: (err: Error) => void
  return new Promise<number>((resolve, reject) => {
    onHide = resolve
    onError = reject
  })
}
