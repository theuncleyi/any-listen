// import '@common/utils/rendererError'
import { mount } from 'svelte'

import App from './App.svelte'

import 'virtual:svg-icons-register'

import './app.less'
import { initNotify } from './components/apis/notify'
import { initTooltips } from './components/apis/tooltips/global'
import { connectIPC, registerModules } from './modules'
import { installErrorCollectors } from './modules/diagnostics/errors'
import { initIpcDesktopLyric } from './shared/ipcLyric/init'
import { initWorkers } from './worker'

installErrorCollectors()

// import './components/base/VirtualizedList'
void initWorkers()

mount(App, {
  target: document.getElementById('root')!,
})
initNotify()

registerModules()
initIpcDesktopLyric()
connectIPC()
initTooltips()

// 离线壳 + 断网续播：仅 web 端（非本地地址）注册 Service Worker
if (import.meta.env.VITE_IS_WEB && 'serviceWorker' in navigator && location.protocol === 'https:') {
  // 新版 Service Worker 接管后提示刷新，避免 iOS PWA 长期停留在旧构建
  const sw = navigator.serviceWorker
  const hadController = !!sw.controller
  sw.addEventListener('controllerchange', () => {
    if (!hadController) return
    window.dispatchEvent(new Event('anylisten-update-ready'))
  })
  window.addEventListener('load', () => {
    // ?v=<SW 内容 hash>：CDN 按扩展名长缓存 .js，SW 一改 URL 就变，才能让浏览器真正拿到新版；
    // updateViaCache: 'none' 让之后的 SW 更新检查始终走网络
    void sw.register(`./sw.js?v=${__SW_VERSION__}`, { updateViaCache: 'none' }).catch(() => {})
  })
}
