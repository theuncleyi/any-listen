# 网页端全屏铺满布局 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 网页端（web-server）在桌面浏览器宽屏视口下不再渲染 1020×670 假窗口，而是始终全屏铺满浏览器视口，悬浮电台 CD 入口因此自然落在页面内。

**Architecture:** 改动限定在 `view-main` 前端中 `VITE_IS_WEB` 编译期分支：web 端 `initWindowInfo()` 无条件全屏、`setMaximized()` 变为 no-op；去掉 web 端的最大化/还原按钮（toolbar 和 PlayDetail 两处）与「窗口大小」设置项。Electron 桌面端代码路径零改动。

**Tech Stack:** Svelte 5（runes）、TypeScript、Less、Vite、pnpm workspace；验证用 Playwright（`/Users/xzkuku/Folo/node_modules/playwright/index.mjs`，Chrome channel，headless）。

规格：`docs/superpowers/specs/2026-12-19-web-fullscreen-layout-design.md`

---

## 关键背景（执行前必读）

- 仓库根：`/Users/xzkuku/any-listen`（当前分支 main，工作树有大量历史未提交改动——**只 add/commit 本计划涉及的文件**，不要 `git add -A`）。
- 手机端网页入口是 web-server：数据目录 `/Users/xzkuku/any-listen-web-data`，端口 9500，登录密码 `123456`，启动方式：
  `cd /Users/xzkuku/any-listen/build && nohup env DATA_PATH=/Users/xzkuku/any-listen-web-data node index.cjs >> /tmp/any-listen-web.log 2>&1 & disown`
- 前端改动必须 `NODE_ENV=production pnpm build:web` 重建到 `build/` 并重启 web-server 才生效。
- 重启 web-server 会让手机上正在放的歌断一下（几秒），已知可接受。
- 前端路由是 hash 模式：`location.hash = '#/settings'`。
- 测试 Playwright 脚本一律放 `/tmp/`，不要放仓库。
- 注意：测试不要点 `.radio-fab` 起播电台——会切走 web-server 全局播放队列。

---

### Task 1: 先写失败的验证脚本

**Files:**
- Create: `/tmp/test-web-m97-fullscreen.mjs`

- [ ] **Step 1: 写测试脚本**

```js
import { chromium } from '/Users/xzkuku/Folo/node_modules/playwright/index.mjs'
const browser = await chromium.launch({ channel: 'chrome', headless: true })

const login = async (page) => {
  await page.goto('http://localhost:9500', { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  if (await page.locator('input[type="password"]').count()) {
    await page.locator('input').first().fill('123456')
    await page.locator('input').first().press('Enter')
    await page.waitForTimeout(2500)
  }
}

// 1) desktop 1440x900
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await login(page)
const layout = await page.evaluate(() => {
  const root = document.querySelector('#root').getBoundingClientRect()
  return {
    fullscreen: document.documentElement.classList.contains('fullscreen'),
    bodyStyle: document.body.getAttribute('style') || '',
    root: [Math.round(root.x), Math.round(root.y), Math.round(root.width), Math.round(root.height)],
    vw: window.innerWidth,
    vh: window.innerHeight,
  }
})
console.log('desktop layout:', JSON.stringify(layout))
const fabBox = await page.locator('.radio-fab').boundingBox()
console.log('desktop fab:', await page.locator('.radio-fab').count(), JSON.stringify(fabBox))
const inView = fabBox && fabBox.x >= 0 && fabBox.y >= 0 && fabBox.x + fabBox.width <= 1440 && fabBox.y + fabBox.height <= 900
console.log('desktop fab in viewport:', inView)
console.log('desktop header fullscreen btn:', await page.locator('.toolbar button.btn.fullscreen').count())
await page.locator('.toolbar').dblclick({ position: { x: 700, y: 15 } })
await page.waitForTimeout(400)
console.log('after dblclick still fullscreen:', await page.evaluate(() => document.documentElement.classList.contains('fullscreen')))
await page.screenshot({ path: '/tmp/web-adapt2-desktop-home.png' })
await page.evaluate(() => { location.hash = '#/settings' })
await page.waitForTimeout(800)
console.log('settings 窗口大小 item present:', await page.evaluate(() => document.body.innerText.includes('窗口大小')))
await page.screenshot({ path: '/tmp/web-adapt2-desktop-settings.png' })
await ctx.close()

// 2) mobile 390x844（回归）
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
const mpage = await mctx.newPage()
await login(mpage)
console.log('mobile fab:', await mpage.locator('.radio-fab').count(), 'fullscreen:', await mpage.evaluate(() => document.documentElement.classList.contains('fullscreen')))
await mpage.screenshot({ path: '/tmp/web-adapt2-mobile-home.png' })
await mctx.close()

await browser.close()
console.log('DONE')
```

- [ ] **Step 2: 对当前构建运行（应为失败状态）**

Run: `node /tmp/test-web-m97-fullscreen.mjs`

期望（当前假窗口行为）：
- `desktop layout` 的 `fullscreen:false`，`bodyStyle` 含 `width: 1020px`，`root` 约 `[8,8,1020,670]`
- `desktop header fullscreen btn: 1`
- `settings 窗口大小 item present: true`
- `after dblclick` 会变成 false/退出全屏

---

### Task 2: `${repo}/packages/view-main/src/shared/browser/widnow.svelte.ts` —— web 恒全屏

**Files:**
- Modify: `packages/view-main/src/shared/browser/widnow.svelte.ts:45-66`（`initWindowInfo`）
- Modify: `packages/view-main/src/shared/browser/widnow.svelte.ts:67-69`（`setMaximized` 开头）

- [ ] **Step 1: 替换 `initWindowInfo`（45-66 行）**

旧代码：
```ts
export const initWindowInfo = () => {
  if (isMobileLayout()) {
    setFullScreen(true)
    setRootOffset(0, 0)
    resetWindow()
    return
  }
  const info = getWindowInfo()
  if (info.isMaximized) {
    setFullScreen(true)
    setRootOffset(0, 0)
    resetWindow()
    return
  }
  setFullScreen(false)
  setRootOffset(info.offsetX, info.offsetY)
  document.body.style.position = 'absolute'
  document.body.style.width = '1020px'
  document.body.style.height = '670px'
  document.body.style.left = `${info.offsetX}px`
  document.body.style.top = `${info.offsetY}px`
}
```

新代码：
```ts
export const initWindowInfo = () => {
  setFullScreen(true)
  setRootOffset(0, 0)
  resetWindow()
}
```

（`getWindowInfo` 仍被 `setMaximized` 使用，`isMobileLayout` 仍被 `setMaximized`/`windowDarg` 使用，不要删。）

- [ ] **Step 2: `setMaximized` 开头加 web 守卫（67-69 行）**

旧代码：
```ts
export const setMaximized = (maximized: boolean) => {
  if (isMobileLayout()) return
  if (appState.isFullscreen == maximized) return
```

新代码：
```ts
export const setMaximized = (maximized: boolean) => {
  if (import.meta.env.VITE_IS_WEB) return
  if (isMobileLayout()) return
  if (appState.isFullscreen == maximized) return
```

（`VITE_IS_WEB` 在桌面端构建为 false，Electron 行为不变；web 端双击标题栏/快捷键 `maximizeToggle` 都走这里，变 no-op。）

---

### Task 3: 移除 web 端最大化/还原按钮（两处）

**Files:**
- Modify: `packages/view-main/src/components/layout/Header/ControlBtnsWeb.svelte:1-62`
- Modify: `packages/view-main/src/components/layout/PlayDetail/Header.svelte:2` 与 `:61-76`

- [ ] **Step 1: 精简 `ControlBtnsWeb.svelte` 的 script**

旧代码（1-14 行）：
```ts
<script lang="ts">
  import { useIsFullscreen } from '@/modules/app/reactive.svelte'
  import { t } from '@/plugins/i18n'
  import { setMaximized } from '@/shared/browser/widnow.svelte'
  // import { link, location } from '@/plugins/routes'
  import { closeWindow } from '@/shared/ipc/app'
  // import { isFullscreen } from '@/store'

  const fullscreenState = useIsFullscreen()

  const handleClose = () => {
    void closeWindow()
  }
</script>
```

新代码：
```ts
<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { closeWindow } from '@/shared/ipc/app'

  const handleClose = () => {
    void closeWindow()
  }
</script>
```

- [ ] **Step 2: 删除 `ControlBtnsWeb.svelte` 里的全屏切换按钮（43-56 行）**

删除整段：
```svelte
  <button
    type="button"
    class="btn fullscreen"
    data-click-hide
    aria-pressed={fullscreenState.isFullscreen}
    aria-label={fullscreenState.isFullscreen ? $t('maximized_exit') : $t('maximized')}
    onclick={() => {
      setMaximized(!fullscreenState.isFullscreen)
    }}
  >
    <svg version="1.1" height="60%" viewBox="0 0 24 24">
      <use xlink:href={fullscreenState.isFullscreen ? '#icon-window-restore' : '#icon-window-maximize'} />
    </svg>
  </button>
```

保留下面的登出按钮（`class="btn close"`）。

- [ ] **Step 3: `PlayDetail/Header.svelte` 第 2 行改 import**

旧：`  import { setMaximized, windowDarg } from '@/shared/browser/widnow.svelte'`
新：`  import { windowDarg } from '@/shared/browser/widnow.svelte'`

（`useIsFullscreen`/`fullscreenState`/`setFullScreen` 仍被上方 `VITE_IS_DESKTOP` 分支使用，保留。）

- [ ] **Step 4: 删除 `PlayDetail/Header.svelte` 的 web 全屏按钮块（61-76 行）**

删除整段：
```svelte
    {#if import.meta.env.VITE_IS_WEB}
      <button
        type="button"
        class="fullscreen"
        data-click-hide
        aria-label={fullscreenState.isFullscreen ? $t('maximized_exit') : $t('maximized')}
        onclick={() => {
          setMaximized(!fullscreenState.isFullscreen)
        }}
      >
        <svg version="1.1" height="60%" viewBox="0 0 24 24">
          <use xlink:href={fullscreenState.isFullscreen ? '#icon-window-restore' : '#icon-window-maximize'} />
        </svg>
      </button>
    {/if}
```

---

### Task 4: 设置页 web 端隐藏「窗口大小」项

**Files:**
- Modify: `packages/view-main/src/views/Setting/AppSetting/settings.ts:107-137`

- [ ] **Step 1: 把 `common.windowSizeId` 项改成桌面端才渲染（同文件 `tray.enable` 项的 null 模式）**

旧代码（107 行起）：
```ts
      {
        field: 'common.windowSizeId',
        name: 'settings__basic_window_size',
        type: 'radio',
        enum: (import.meta.env.VITE_IS_WEB ? windowSizeList.slice(0, 4) : windowSizeList).map((w) => ({
          value: w.id,
          name: `settings__basic_window_size_${w.name}` as keyof Message,
        })),
        enumUpdated: (updated) => {
          const handleUpdate = (isFullScreen: boolean) => {
            updated(
              (import.meta.env.VITE_IS_WEB ? windowSizeList.slice(0, 4) : windowSizeList).map((w) => ({
                value: w.id,
                disabled: isFullScreen,
                name: `settings__basic_window_size_${w.name}` as keyof Message,
              }))
            )
          }
          if (appState.isFullscreen) handleUpdate(true)
          return appEvent.on('fullscreen', handleUpdate)
        },
        onChnaged: import.meta.env.VITE_IS_WEB
          ? () => {
              if (window.os === 'mac') {
                showNotify(i18n.t('settings__basic_window_size_tip_mac'))
              } else {
                showNotify(i18n.t('settings__basic_window_size_tip'))
              }
            }
          : undefined,
      },
```

新代码：
```ts
      import.meta.env.VITE_IS_DESKTOP
        ? {
            field: 'common.windowSizeId',
            name: 'settings__basic_window_size',
            type: 'radio',
            enum: windowSizeList.map((w) => ({
              value: w.id,
              name: `settings__basic_window_size_${w.name}` as keyof Message,
            })),
            enumUpdated: (updated) => {
              const handleUpdate = (isFullScreen: boolean) => {
                updated(
                  windowSizeList.map((w) => ({
                    value: w.id,
                    disabled: isFullScreen,
                    name: `settings__basic_window_size_${w.name}` as keyof Message,
                  }))
                )
              }
              if (appState.isFullscreen) handleUpdate(true)
              return appEvent.on('fullscreen', handleUpdate)
            },
          }
        : null,
```

（`SettingView.svelte` 已有 `settings.list.filter((item) => item)` 过滤 null。web 端该项消失；桌面端等价于旧的 `VITE_IS_WEB=false` 分支，行为不变。）

- [ ] **Step 2: 检查 `showNotify` / `i18n` / `window.os` 是否变成未使用 import**

`onChnaged` 里的 `showNotify`、`i18n`、`window.os` 在本项被删后如果 settings.ts 其他地方没有用到，会出现 TS/ESLint unused 报错（构建会失败）。用下面命令检查并在需要时删掉对应 import：
`grep -n "showNotify\|i18n\|getThemeList" packages/view-main/src/views/Setting/AppSetting/settings.ts | head`
- `i18n` 若只剩 `showNotify(i18n.t(...))` 一处用途 → 删掉对应 import；`showNotify` 同理。若还有其他用途则保留。

---

### Task 5: 构建、重启、验证、提交

- [ ] **Step 1: 构建 web**

Run: `cd /Users/xzkuku/any-listen && NODE_ENV=production pnpm build:web`
Expected: 构建成功无 TS 错误（exit 0），`build/public/*.js` 时间戳更新（`ls -la build/public/index.html`）。

- [ ] **Step 2: 重启 web-server**

```bash
kill $(lsof -nP -iTCP:9500 -sTCP:LISTEN -t) 2>/dev/null; sleep 1
cd /Users/xzkuku/any-listen/build && nohup env DATA_PATH=/Users/xzkuku/any-listen-web-data node index.cjs >> /tmp/any-listen-web.log 2>&1 & disown
for i in $(seq 1 20); do code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 1 http://127.0.0.1:9500/); [ "$code" = "200" ] && echo up && break; sleep 0.5; done
```

Expected: 输出 `up`，`lsof -nP -iTCP:9500 -sTCP:LISTEN` 有监听。

- [ ] **Step 3: 跑验证脚本（Task 1 的脚本）**

Run: `node /tmp/test-web-m97-fullscreen.mjs`

期望输出（全部满足才算过）：
- `desktop layout`: `fullscreen:true`、`bodyStyle` 不含 `width`、`root:[0,0,1440,900]`
- `desktop fab: 1` 且 `desktop fab in viewport: true`（bbox 在 0..1440/0..900 内）
- `desktop header fullscreen btn: 0`
- `after dblclick still fullscreen: true`
- `settings 窗口大小 item present: false`
- `mobile fab: 1 fullscreen: true`

- [ ] **Step 4: 目检截图**

Read `/tmp/web-adapt2-desktop-home.png` 和 `/tmp/web-adapt2-mobile-home.png`：
- 桌面：应用铺满整个 1440×900、无白边/圆角/阴影；悬浮 CD 在页面右侧内；无最大化按钮、有登出按钮。
- 手机：布局与改动前一致（无回归）。

- [ ] **Step 5: 提交（只提交本计划的文件）**

```bash
cd /Users/xzkuku/any-listen
git add packages/view-main/src/shared/browser/widnow.svelte.ts \
  packages/view-main/src/components/layout/Header/ControlBtnsWeb.svelte \
  packages/view-main/src/components/layout/PlayDetail/Header.svelte \
  packages/view-main/src/views/Setting/AppSetting/settings.ts
git commit -m "feat(web): 网页端始终全屏铺满，移除假窗口与最大化入口"
git status --short | head
```
Expected: 新 commit 只包含上述 4 个文件（若 Task 4 Step 2 删了 import，也在 settings.ts 内）。
