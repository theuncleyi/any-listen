# 网页端全屏铺满布局设计

日期：2026-12-19
状态：已确认（方案 A：网页端永远铺满）

## 背景

any-listen web-server 在桌面浏览器（视口宽 > 900px）下，会模拟 Electron 窗口：body 固定 1020×670 贴在左上角，四周留白；右上角有最大化/还原按钮，双击标题栏可切换。电台悬浮 CD（RadioFab）是 `position: fixed` 按浏览器视口定位，因此飘在假窗口外的空白区，难以发现。

目标：网页端桌面浏览器下铺满整个浏览器视口（类似普通网页应用），电台入口自然落在页面内。手机视口（≤900px）现有布局保持不变，Electron 桌面端不受影响。

## 方案（仅 `VITE_IS_WEB` 生效）

1. `packages/view-main/src/shared/browser/widnow.svelte.ts`
   - `initWindowInfo()`：web 端直接 `setFullScreen(true)`、`setRootOffset(0, 0)`、`resetWindow()`，不再读 `windowInfo`、不再给 body 设 1020×670 / left / top。
   - `setMaximized()`：web 端直接 return（不提供还原成假窗口的路径）。
2. `packages/view-main/src/components/layout/Header/ControlBtnsWeb.svelte` 与 `packages/view-main/src/components/layout/PlayDetail/Header.svelte`
   - 移除 web 端最大化/还原按钮（`setMaximized` 调用与对应 svg），保留登出按钮。
3. `packages/view-main/src/views/Setting/AppSetting/settings.ts`
   - web 端不再显示 `common.windowSizeId`（窗口大小）设置项。
4. RadioFab 不改代码：全屏后 `fixed` + 视口 clamp 自然生效，保留拖拽与位置记忆。

## 非目标

- 不改 Electron 桌面端行为（VITE_IS_DESKTOP 分支不动）。
- 不改手机端布局。
- 不新增电台入口（悬浮 CD 已有）。

## 验证

- `pnpm build:web`，重启 web-server（DATA_PATH=/Users/xzkuku/any-listen-web-data，端口 9500）。
- Playwright 截图验证：
  - 1440×900：应用铺满视口（无白边/圆角/阴影），`.radio-fab` 在页面内可见、可点。
  - 390×844：手机布局无回归，`.radio-fab` 仍在。
  - 设置页桌面视口：无「窗口大小」项；header 无最大化按钮、有登出按钮。
  - 双击标题栏不会退回假窗口。
