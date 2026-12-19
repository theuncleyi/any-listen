# 桌面端电台页两栏布局 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** RadioPage 在宽屏（≥901px，web 桌面全屏 / Electron 窗口）改为左右两栏（左封面+信息 / 右歌词+操作），手机端（≤900px）保持现状。

**Architecture:** 只改 `packages/view-main/src/components/layout/RadioPage/index.svelte`（模板分组 + Less 样式）。手机端 `.col-left/.col-right { display: contents }` 不参与布局；`@media (min-width: 901px)` 里变两列 flex；原 `@media (max-height: 720px)` 紧凑块限定为 `max-width: 900px`，另加桌面矮屏紧凑块。

**Tech Stack:** Svelte 5、Less、Vite、pnpm；验证 Playwright（`/Users/xzkuku/Folo/node_modules/playwright/index.mjs`，Chrome channel headless）。

规格：`docs/superpowers/specs/2026-12-19-radio-page-desktop-layout-design.md`

---

## 关键背景（执行前必读）

- 仓库根：`/Users/xzkuku/any-listen`（分支 main，工作树有历史未提交改动——**只 add/commit 本次涉及的文件**）。
- web-server：数据目录 `/Users/xzkuku/any-listen-web-data`，端口 9500，登录密码 `123456`；重启命令：
  `kill $(lsof -nP -iTCP:9500 -sTCP:LISTEN -t) 2>/dev/null; sleep 1; cd /Users/xzkuku/any-listen/build && nohup env DATA_PATH=/Users/xzkuku/any-listen-web-data node index.cjs >> /tmp/any-listen-web.log 2>&1 & disown`
- 前端改动需 `cd /Users/xzkuku/any-listen && NODE_ENV=production pnpm build:web`（约 5s）再重启 web-server。
- 测试脚本放 `/tmp/`。进电台页 = 点 `.radio-fab`（会起播电台队列，在线搜索约 2.6s，等 4s 稳定）。
- 测试会动共享播放状态；结束时点 `.radio-page .exit-btn` 退出。
- 现有 RadioPage 结构：`.radio-page > .topbar + .content`，`.content` 子元素顺序：`.cover, .info, .lyric-box, .actions, .hint, .seed-row, (条件 .seed-tip)`。
- 手机断点约定：全项目用 `max-width: 900px` 表示手机布局，所以桌面布局用 `min-width: 901px`。

---

### Task 1: 先写失败的验证脚本

**Files:**
- Create: `/tmp/test-web-m98-radio-layout.mjs`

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
const metric = (page) => page.evaluate(() => {
  const q = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), display: getComputedStyle(e).display } }
  return {
    colLeft: q('.radio-page .col-left'), colRight: q('.radio-page .col-right'),
    cover: q('.radio-page .cover'), coverImg: q('.radio-page .cover .pic'),
    lyric: q('.radio-page .lyric-box'), actions: q('.radio-page .actions'),
    vw: innerWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth,
  }
})

for (const vp of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'electron', width: 1020, height: 670 }, { name: 'mobile', width: 390, height: 844, mobile: true }]) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.mobile, hasTouch: !!vp.mobile, deviceScaleFactor: vp.mobile ? 2 : 1 })
  const page = await ctx.newPage()
  await login(page)
  await page.locator('.radio-fab').click()
  await page.waitForTimeout(4000)
  const m = await metric(page)
  console.log(vp.name, JSON.stringify(m))
  if (vp.mobile) {
    // 手机：wrapper display:contents；封面 ≈ 211；与改动前一致
    console.log(vp.name, 'PASS-check', JSON.stringify({ contents: m.colLeft?.display === 'contents' && m.colRight?.display === 'contents', coverW: m.cover?.w, lyricW: m.lyric?.w }))
  } else {
    console.log(vp.name, 'PASS-check', JSON.stringify({
      exists: !!m.colLeft && !!m.colRight,
      sideBySide: m.colLeft && m.colRight ? m.colLeft.x + m.colLeft.w <= m.colRight.x + 2 : false,
      coverW: m.cover?.w, coverH: m.cover?.h,
      actionsBottom: m.actions ? m.actions.y + m.actions.h : null,
      fitsHeight: m.actions ? m.actions.y + m.actions.h <= m.vh : false,
      noHOverflow: m.scrollW <= m.vw,
    }))
  }
  if (vp.name === 'desktop') {
    const name = () => page.locator('.radio-page .info .name').textContent()
    const t = () => page.locator('.radio-page .info .time').textContent()
    const n0 = await name()
    await page.locator('.radio-page .actions .act-btn[aria-label="下一首"]').click()
    await page.waitForTimeout(1500)
    console.log('smoke next:', n0, '->', await name())
    const t0 = await t()
    await page.locator('.radio-page .actions .act-btn[aria-label="快进20秒"]').click()
    await page.waitForTimeout(800)
    console.log('smoke forward20:', t0, '->', await t())
    await page.locator('.radio-page .actions .act-btn[aria-label="不喜欢"]').click()
    await page.waitForTimeout(400)
    console.log('smoke dislike menu:', await page.locator('.menu').count())
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
  await page.screenshot({ path: `/tmp/radio-layout-${vp.name}.png` })
  await page.locator('.radio-page .exit-btn').click().catch(() => {})
  await page.waitForTimeout(400)
  await ctx.close()
}
await browser.close()
console.log('DONE')
```

- [ ] **Step 2: 对当前构建运行（应失败）**

Run: `node /tmp/test-web-m98-radio-layout.mjs`
期望（旧布局）：desktop/electron 的 `PASS-check` 里 `exists:false`、`sideBySide:false`；mobile 的 `contents:false`。截图 `/tmp/radio-layout-desktop.png` 为单栏窄柱。

---

### Task 2: 模板分组（`.col-left` / `.col-right`）

**Files:**
- Modify: `packages/view-main/src/components/layout/RadioPage/index.svelte:184-235`

- [ ] **Step 1: 把 `.content` 内子元素包进两列 wrapper**

旧模板（184-235 行）：
```svelte
    <div class="content">
      <div class="cover">
        <Image src={$musicInfo.pic} />
      </div>
      <div class="info">
        <p class="name">{$musicInfo.name}</p>
        <p class="singer">{$musicInfo.singer}</p>
        <p class="time">{$progress.nowPlayTimeStr} / {$progress.maxPlayTimeStr}</p>
      </div>
      <div class="lyric-box" aria-hidden="true">
        {#each lyricContext as line (line.key)}
          <p class="lyric-line {line.pos}">{line.text}</p>
        {/each}
      </div>
      <div class="actions">
```

改为（`.col-left` 包 cover+info，`.col-right` 从 lyric-box 开始包到结尾）：
```svelte
    <div class="content">
      <div class="col-left">
        <div class="cover">
          <Image src={$musicInfo.pic} />
        </div>
        <div class="info">
          <p class="name">{$musicInfo.name}</p>
          <p class="singer">{$musicInfo.singer}</p>
          <p class="time">{$progress.nowPlayTimeStr} / {$progress.maxPlayTimeStr}</p>
        </div>
      </div>
      <div class="col-right">
        <div class="lyric-box" aria-hidden="true">
          {#each lyricContext as line (line.key)}
            <p class="lyric-line {line.pos}">{line.text}</p>
          {/each}
        </div>
        <div class="actions">
```

在 `.actions` 内按钮代码**保持不变**（仅保证被 `.col-right` 包住，缩进无所谓）。`.actions` 结束的 `</div>` 之后原有内容（`.hint`、`.seed-row`、条件 `.seed-tip`）继续缩进，在条件 `{/if}` 之后、原 `.content` 的 `</div>` 之前加一个 `</div>` 闭合 `.col-right`。即结尾变为：

```svelte
      {#if radioState.seedName && !radioState.seedOpen}
        <p class="seed-tip">{$t('radio__seed_tip', { name: radioState.seedName })}</p>
      {/if}
      </div>
    </div>
```
（即：`</div>` 闭合 `.col-right`，再 `</div>` 闭合 `.content`。）

---

### Task 3: 样式（base + 桌面媒体查询）

**Files:**
- Modify: `packages/view-main/src/components/layout/RadioPage/index.svelte`（style 区）

- [ ] **Step 1: base 加 `display: contents`**

在 `.content { ... }` 规则块之后（`padding: 30px 20px calc(18px + env(safe-area-inset-bottom, 0px));` 那块的 `}` 后面）加：
```less
  .col-left,
  .col-right {
    display: contents;
  }
```

- [ ] **Step 2: 限定手机紧凑块作用域**

把
```less
  @media (max-height: 720px) {
```
改为
```less
  @media (max-width: 900px) and (max-height: 720px) {
```

- [ ] **Step 3: 文件末尾（`@keyframes undo-slide-up` 块之后、`</style>` 之前）加桌面两栏样式**

```less
  @media (min-width: 901px) {
    .content {
      flex-flow: row nowrap;
      gap: 0;
      column-gap: clamp(32px, 5vw, 72px);
      align-items: center;
      justify-content: center;
      padding: 12px 40px 24px;
    }
    .col-left,
    .col-right {
      display: flex;
      flex: none;
    }
    .col-left {
      flex-flow: column nowrap;
      align-items: center;
      width: clamp(240px, 30vw, 340px);
    }
    .col-right {
      flex: 0 1 600px;
      flex-flow: column nowrap;
      align-items: center;
      min-width: 0;
    }
    .cover {
      width: 100%;
      margin-bottom: 16px;
    }
    .info {
      .name {
        font-size: 22px;
      }
      .singer {
        margin-top: 6px;
        font-size: 14px;
      }
      .time {
        margin-top: 4px;
        font-size: 12px;
      }
    }
    .lyric-box {
      width: 100%;
      min-height: clamp(200px, 30vh, 300px);
      gap: 12px;
      margin: 0;
    }
    .lyric-line {
      font-size: 16px;
      &.current {
        font-size: 24px;
      }
      &.far-prev,
      &.far-next {
        font-size: 13px;
      }
    }
    .actions {
      width: min(100%, 420px);
      margin-top: 20px;
    }
    .act-btn {
      .icon {
        height: 50px;
        font-size: 26px;
      }
      .label {
        font-size: 13px;
      }
    }
    .heart-btn :global(.btn) {
      --size: 50px;
      width: 50px;
      height: 50px;
      padding: 6px;
    }
    .hint {
      max-width: 90%;
      margin-top: 16px;
      font-size: 13px;
    }
    .seed-row {
      margin-top: 14px;
    }
    .undo-bar {
      left: max(16px, calc(50% - 280px));
      right: max(16px, calc(50% - 280px));
    }
  }
  @media (min-width: 901px) and (max-height: 640px) {
    .col-left {
      width: clamp(200px, 32vh, 280px);
    }
    .cover {
      margin-bottom: 10px;
    }
    .info .name {
      font-size: 18px;
    }
    .lyric-box {
      min-height: 140px;
      gap: 8px;
    }
    .lyric-line.current {
      font-size: 20px;
    }
    .actions {
      margin-top: 12px;
    }
    .hint {
      margin-top: 10px;
    }
    .seed-row {
      margin-top: 8px;
    }
  }
```

注意：`.col-left, .col-right { display: contents }`（base）在后文媒体查询里被 `display: flex` 覆盖——媒体查询块在文件里位于其后面，级联生效。

---

### Task 4: 构建、重启、跑验证、截图、提交

- [ ] **Step 1: 构建**

Run: `cd /Users/xzkuku/any-listen && NODE_ENV=production pnpm build:web 2>&1 | tail -5`
Expected: `All task build successfully`

- [ ] **Step 2: 重启 web-server**

```bash
kill $(lsof -nP -iTCP:9500 -sTCP:LISTEN -t) 2>/dev/null; sleep 1
cd /Users/xzkuku/any-listen/build && nohup env DATA_PATH=/Users/xzkuku/any-listen-web-data node index.cjs >> /tmp/any-listen-web.log 2>&1 & disown
for i in $(seq 1 20); do code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 1 http://127.0.0.1:9500/); [ "$code" = "200" ] && echo up && break; sleep 0.5; done
```

- [ ] **Step 3: 跑验证**

Run: `node /tmp/test-web-m98-radio-layout.mjs`
期望：
- desktop（1440×900）：`exists:true`、`sideBySide:true`、`coverW>=280`、`fitsHeight:true`、`noHOverflow:true`
- electron（1020×670）：`exists:true`、`sideBySide:true`、`fitsHeight:true`、`noHOverflow:true`
- mobile（390×844）：`contents:true`、`coverW≈211`、`lyricW≈350`
- 冒烟：next 歌名变化、forward20 时间 +20s、dislike menu count 1

- [ ] **Step 4: 目检截图**

Read `/tmp/radio-layout-desktop.png`、`/tmp/radio-layout-electron.png`、`/tmp/radio-layout-mobile.png`：两栏居中平衡、无重叠溢出；手机与改动前一致。

- [ ] **Step 5: 提交（只提交该文件）**

```bash
cd /Users/xzkuku/any-listen
git add packages/view-main/src/components/layout/RadioPage/index.svelte
git commit -m "feat(radio): 桌面端电台页改为左右两栏布局"
git show --stat --oneline HEAD | head -5
```
