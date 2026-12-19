# 桌面端电台页两栏布局设计

日期：2026-12-19
状态：已确认（方案 A：左右两栏）

## 背景

RadioPage（`packages/view-main/src/components/layout/RadioPage/index.svelte`）是按手机宽度设计的单列布局：封面 `min(54vw, 220px)`、歌词框 max 420px、操作区 340px。在宽屏（web 桌面 1440×900 全屏、Electron 桌面窗口）下居中成一条窄柱，左右大片留白。目标：宽屏下改为左右两栏（左封面+信息 / 右歌词+操作），手机端（≤900px）保持现状。

web 与 Electron 共用同一组件，改 view-main 即可同时覆盖两端（Electron 端需重新构建/重启后才生效）。

## 方案（只改 `RadioPage/index.svelte` 的模板与样式，无逻辑改动）

### 模板分组

`.content` 内现有子元素分进两个 wrapper：

- `.col-left`：`.cover` + `.info`
- `.col-right`：`.lyric-box` + `.actions` + `.hint` + `.seed-row` + 条件 `.seed-tip`

手机端默认样式：`.col-left, .col-right { display: contents }` —— wrapper 不参与布局，子元素仍是 `.content` 的直接 flex 项，手机端渲染与现状一致（含 `@media (max-height: 720px)` 紧凑规则）。

### 宽屏样式 `@media (min-width: 901px)`

- `.content`：`flex-flow: row nowrap; align-items: center; justify-content: center; column-gap: clamp(32px, 5vw, 72px); padding: 12px 40px 24px;`
- `.col-left`：`display: flex; flex-flow: column nowrap; align-items: center; flex: none; width: clamp(240px, 30vw, 340px);`
- `.cover`：`width: 100%; margin-bottom: 16px;`（保持现有圆角/阴影）
- `.info`：`.name` 22px、`.singer` 14px、`.time` 12px
- `.col-right`：`display: flex; flex-flow: column nowrap; align-items: center; flex: 0 1 600px; min-width: 0;`
- `.lyric-box`：`width: 100%; gap: 12px; min-height: clamp(200px, 30vh, 300px); margin: 0;`
- `.lyric-line` 16px / `.current` 24px / `.far-prev, .far-next` 13px
- `.actions`：`width: min(100%, 420px); margin-top: 20px;`；`.act-btn .icon` height 50px、font-size 26px；`.act-btn .label` 13px；`.heart-btn :global(.btn)` 50px
- `.hint`：13px、`margin-top: 16px`；`.seed-row`：`margin-top: 14px`
- `.undo-bar`：宽屏居中不贴边 —— `left: max(16px, calc(50% - 280px)); right: max(16px, calc(50% - 280px));`（不用 transform，避免与 `undo-slide-up` 动画的 translateY 冲突）

### 高度适配

- 现有 `@media (max-height: 720px)` 紧凑块限定为 `@media (max-width: 900px) and (max-height: 720px)`（只给手机；否则 Electron 默认 1020×670 窗口会被套进手机紧凑样式）
- 新增 `@media (min-width: 901px) and (max-height: 640px)` 轻量紧凑：
  `.col-left { width: clamp(200px, 32vh, 280px) }`、`.info .name { font-size: 18px }`、`.lyric-box { min-height: 140px; gap: 8px }`、`.lyric-line.current { font-size: 20px }`、`.actions { margin-top: 12px }`、`.hint { margin-top: 10px }`、`.seed-row { margin-top: 8px }`

### 非目标

- 不改手机端（≤900px）视觉与交互
- 不改 topbar 结构（返回 / 模式切换 / 退出电台仍横跨整宽）
- 不改 RadioPage 逻辑与按钮行为（下一首/不喜欢/收藏/快进20秒/种子/退出等）
- 不改 Electron/桌面端代码

## 验证

- `NODE_ENV=production pnpm build:web` → 重启 9500 web-server
- Playwright 截图 + 断言：
  - 1440×900：`.col-left` 与 `.col-right` 左右并排（左列 x 中心 < 右列 x 中心），封面 ≥ 280px，无横向溢出
  - 1020×670（Electron 默认窗口尺寸）：两栏并排且完整在视口内（actions 底部 ≤ 670）
  - 390×844：`.col-left/.col-right` computed `display: contents`，手机布局无回归（封面约 211px、歌词 350px 等）
  - 冒烟：下一首切歌、快进20秒 +20s、不喜欢菜单弹出
