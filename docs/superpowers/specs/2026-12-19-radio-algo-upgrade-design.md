# 电台算法升级设计（对标网易云电台）

日期：2026-12-19
状态：已确认

## 背景与目标

现有电台：一次性构建加权队列后固定循环（`buildRadioQueue` → `playList(radio_*)`），信号=收藏/评分/播放次数/歌手·专辑·文件夹亲和/种子/三档软信号；在线搜索 4 条查询、去重过滤后加权洗牌。对标网易云私人FM/心动模式，提升「持续新鲜、会学习、有理由」三个体验。

范围：6 项算法升级 + 心动模式（收藏随机种子）。不做：每日推荐列表页、协同过滤、相似歌曲页。

## 1. 时间衰减（播放统计近 30 天）

- `packages/shared/types/types/list_ipc.d.ts`：`PlayStatistics` 增加 `recentSongs: PlayStatisticsSong[]`（字段同名 shape，`time` 置 0）。
- `packages/shared/app/modules/worker/dbService/modules/play_count/sync.ts` `getSyncedPlayStatistics()`：
  - 遍历 ops 时，`op.op==='count' && op.t >= Date.now() - 30*24*3600*1000` 额外累加 recent 计数（按 name+singer 聚合、降序）；`t=0` 的迁移旧数据不计入。
- `radio/actions.ts` 打分：`effPlays = totalPlays + recentPlays * 2`；播放分 `Math.min(3.0, Math.log2(1 + effPlays) * 0.5)`（原上限 2.5 / 系数 0.5，没播放的 0 分不变）。
- `RadioData` 增加 `recentSongs`（来自 `stats.recentSongs ?? []`）。

## 2. 连续补给

- `radio/init.ts` 的 `musicChanged` 监听（radio active 且 listId startsWith `radio_`）：
  `remaining = playerState.playList.length - 1 - playerState.playInfo.index`，`remaining <= 5` 时 `void replenishRadioQueue()`（模块内 `replenishing` 布尔防重入）。
- `actions.ts`：把构建队列的管线抽成可复用函数（搜索查询→在线搜索→候选过滤→打分→洗牌/多样性）。
  `replenishRadioQueue()`：
  - 记下 `listId = playerState.playInfo.listId`；调用同一管线生成一批（约 20-30 首，采用当前 mode/seed）；
  - **去重**：排除当前 `playerState.playList` 中所有歌（normalizeTitle + normalizeSingerKey）以及本会话已播集合；
  - 用当前软信号 + 会话信号打分（同 buildWeights 逻辑）；
  - `createPlayMusicInfoList({ musicInfos: batch, listId, source: playerState.playInfo.source, playLater: false })` → `addPlayListMusic({ musics, pos: playerState.playList.length })` 追加队尾；
  - 若 listId 已变（用户切走/退出）丢弃结果；空批次则不追加（播完 loop 回原队列兜底）；
  - 补给歌曲的推荐理由同样写入 reasons（见 5）。
- 现有 `buildRadioQueue` 仍用于 startRadio / 模式切换 / 种子切换（全量重建并清空队列子集状态）。

## 3. 快跳弱负反馈（会话级，不落盘）

- 新文件 `packages/view-main/src/modules/radio/sessionSignals.ts`：
  - 状态：`singerPenalty: Map<normSinger, number>`、`songPenalty: Map<songKey, number>`、当前曲目跟踪 `{itemId, name, singer, startedAt, ended:boolean}`；
  - 提供 `resetSessionSignals()`、`getSessionMultiplier(song)`（`songKey` 命中 ×0.25、任一歌手命中 ×0.5，可叠乘）、`startTrackWatch()`（在 initRadio 注册监听）：
    - `playerEvent.on('musicChanged')`：若 radio active 且上一首存在且 `!ended` 且 `Date.now()-startedAt < 15000` 且不是「不喜欢」触发的切歌（dislikeRadioMusic 设 `ignoreFastSkipItemId` 标记上一首）→ 记 `songPenalty++`、该歌手所有 `singerPenalty++`；然后以新曲目重置跟踪（ended=false, startedAt=now）；
    - `playerEvent.on('playerEnded')` / `playerEvent.on('playerError')` → 标记 `ended=true`；
  - 仅在 `radioState.active` 时记录；`startRadio`/`exitRadio` 调用 `resetSessionSignals()`；
  - 在 `buildWeights` 末尾（personal 与 random 都适用）乘以 `getSessionMultiplier(song)`（只影响本会话内的补给/重建）。
- 注意：`musicChanged` 事件在 `playerEvent`（view-main player store event）上；`playerEnded`/`playerError` 同名事件已存在（见 playerRemoteAction 的注册）。

## 4. 多样性与探索

- `actions.ts` 新增 `diverseWeightedOrder(songs, weights)` 取代 `weightedShuffle` 用于候选排序：
  - 维护 `recentSingerSets: Array<Set<normSinger>>`（最近 `SINGER_WINDOW = 4` 首的歌手集合）；
  - 每步在未选歌中做加权随机抽取：跳过与最近窗口有任意歌手交集（normalizeTag 拆分比较）的歌；若全部冲突则放开约束抽；
  - 复杂度 O(n²) 可接受（候选 ~100-300）。
- 探索位：队列开始播放后异步 `void appendExplorationSongs(...)`（不阻塞起播）：
  - 数量 `Math.max(1, Math.round(batchSize * 0.1))`（批次 < 5 时不做）；
  - 用 1 个随机热榜词（`getRandomHotKeywords`）`searchOnlineSongs` 搜一批候选，经 exclusions/ban + 与当前队列去重后取前 1-2 首，`addPlayListMusic` **追加到队尾**（append 位置，保证 playInfo.index 稳定）；若 listId 已变则丢弃；
  - 这些歌 reasons 记为 `explore`；`playRadioQueue` 与 `replenishRadioQueue` 都调用（各自批次 10%）。

## 5. 推荐理由

- 新增结构（放 `state.svelte.ts` 的 `radioState` 或独立 `reasons.ts`，建议 `radioState.reasons: Record<string, RadioReason>`，key = `musicInfo.id`）：
  `RadioReason = { kind: 'rated'|'lovedSinger'|'singer'|'album'|'folder'|'seedSinger'|'seedAlbum'|'seedFolder'|'hot'|'explore'|'fallback', value?: string, num?: number }`
- 打分期间为每首歌记录 top 贡献信号（取加分最大的那个）：
  - 本地/个人：评分贡献最大 → `rated`（num=星级）；收藏歌手亲和 → `lovedSinger`（收藏歌的歌手）；singer 亲和 → `singer`；album → `album`；folder → `folder`；播放次数 → 归入 `singer`/`folder` 无更明确项则 `fallback`；
  - 种子：同文件夹/同专辑/同歌手分别 `seedFolder`/`seedAlbum`/`seedSinger`；
  - 在线热榜来源 → `hot`（random 模式默认）；探索 → `explore`；其余 `fallback`。
- 新队列构建时清空并写入 reasons；replenish 合并写入。
- UI：`RadioPage/index.svelte` `.info` 内 `.time` 下加 `<p class="reason">`（11-12px、`--color-font-label`、居中），按 kind 用 `$t('radio__reason_*', {…})` 渲染；种子页同组件自动生效。
- i18n 三语新增键：
  - `radio__reason_rated`: 你给这首歌打了 {rating} 星 / 你給這首歌打了 {rating} 星 / You rated this {rating} stars
  - `radio__reason_loved_singer`: 因为你喜欢歌手 {name} / …
  - `radio__reason_singer`: 因为你常听 {name} / …
  - `radio__reason_album`: 因为你喜欢专辑《{name}》 / …
  - `radio__reason_folder`: 因为你爱听「{name}」风格 / …
  - `radio__reason_seed_singer`: 与种子歌曲同歌手 / …
  - `radio__reason_seed_album`: 与种子歌曲同专辑 / …
  - `radio__reason_seed_folder`: 与种子歌曲同风格 / …
  - `radio__reason_hot`: 热榜热门 / …
  - `radio__reason_explore`: 随机探索 / …
  - `radio__reason_fallback`: 为你推荐 / …

## 6. 查询词升级

- `buildTasteKeywords` 改为返回带分数的歌手列表（`Array<{name, score}>`）：
  - 收藏 +3、评分≥4 加 (rating-3)、播放统计 log 分、**近期播放加分**（用 recentSongs 聚合 singer：`min(1.5, log2(1+recent)*0.4)`）。
- 个人模式查询（≤4 条）：
  1. 高权重 tag：按 folder 偏好权重加权抽 1 个（无 tag 则跳过）；
  2. 高权重歌手：按 score 加权抽 1 个；
  3. 会话内发现的在线歌手（session 里记录上次在线结果里出现、且不在本地曲库的歌手，随机抽 1；没有则退化为加权抽偏好歌手）；
  4. 随机 tag（有的话）或随机热榜词 1 条保新鲜度。
- 随机模式保持热榜词为主，歌手/标签加权抽取。
- 会话歌手池：模块级 `Set<string>`，从每次 `collectOnlineCandidates` 结果里收集歌手（排除本地库里已有歌手），仅存内存。

## 7. 心动模式

- `RadioPage` `.seed-row` 变两个按钮（flex row，gap 10）：「以此歌为种子」+「心动模式」（心形图标）。
- `actions.ts` 新增 `startHeartbeatRadio()`：从手机收藏（`getListMusics(LIST_IDS.LOVE)`）随机挑一首 → `startRadio(song)`；收藏为空 → `showNotify($t('radio__heartbeat_empty'))` 并返回。
- i18n：`radio__heartbeat_mode`（心动模式 / 心動模式 / Heartbeat mode）、`radio__heartbeat_empty`（手机收藏里还没有歌，先收藏几首吧 / …）。

## 涉及文件

- 修改：`packages/shared/types/types/list_ipc.d.ts`、`packages/shared/app/modules/worker/dbService/modules/play_count/sync.ts`、`packages/view-main/src/modules/radio/actions.ts`、`.../radio/init.ts`、`.../radio/state.svelte.ts`、`.../layout/RadioPage/index.svelte`、`packages/shared/i18n/langs/{zh-cn,zh-tw,en-us}.json`
- 新增：`packages/view-main/src/modules/radio/sessionSignals.ts`
- 注意：`PlayStatistics` 仅 `getSyncedPlayStatistics()` 一处构造（已确认）；桌面端与 web 端共用 worker 代码自动生效（桌面端需重新构建）。
- 只 commit 涉及文件（仓库有大量历史未提交改动，别 `git add -A`）；**不提交任何 key**。

## 验证（/tmp/test-web-m100-radio-algo.mjs + 目检）

- 构建 `NODE_ENV=production pnpm build:web` → 重启 9500。
- e2e 断言：
  1. 电台页（桌面 1440×900）`.radio-page .reason` 存在且非空；切歌后 reason 文案变化或至少存在。
  2. 多样性：连续点下一首 10 次记录每次 `.info .singer`，检查序列中没有「同一歌手出现在 前 4 首窗口内」（归一化歌手比较；若窗口放开的兜底情形跳过该点）。
  3. 补给：连续 next 走完初始队列（记录歌名序列直到开始重复/约 60 次上限），断言走到的不同歌数 > 初始队列长度（或观察到至少一次 console 日志 `[radio] replenish`）；同时记录 `[radio] replenish appended n` 日志。
  4. 快跳：进电台后 3 秒内点下一首 → 控制台应出现 `[radio] fast-skip` 日志（sessionSignals 记录时 console.log 一次）。
  5. 时间衰减：`getPlayStatistics` 结果含 `recentSongs` 数组（在页面 console 日志或通过 build 时 console.log `[radio] recentSongs=n` 确认 ≥0）。
  6. 心动模式：点「心动模式」按钮 → 进入种子电台页（`.seed-header` 出现）+ 种子名是收藏里的歌；手机 390×844 点同按钮布局不溢出。
  7. 回归：手机端电台页布局、四个按钮+音量（桌面）、模式切换、退出电台正常。
- 注意测试会动共享播放状态；结束点 `.radio-page .exit-btn` 退出电台；测试脚本放 /tmp。
