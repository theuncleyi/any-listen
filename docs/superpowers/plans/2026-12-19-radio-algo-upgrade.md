# 电台算法升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 电台算法 7 项升级：时间衰减、连续补给、快跳弱负反馈、多样性+探索、推荐理由、查询词升级、心动模式。

**Architecture:** 保留「加权队列」模型。数据层在 `play_count/sync.ts` 聚合近 30 天播放；`modules/radio/sessionSignals.ts` 新增会话级信号；`actions.ts` 升级打分/排序/查询/补给；`radio/init.ts` 挂触发；`RadioPage` 显示理由行 + 心动模式按钮。

**Tech Stack:** Svelte 5、TypeScript、Less、Vite、pnpm；验证 Playwright（`/Users/xzkuku/Folo/node_modules/playwright/index.mjs`，Chrome headless）。

规格：`docs/superpowers/specs/2026-12-19-radio-algo-upgrade-design.md`

---

## 关键背景（执行前必读）

- 仓库根：`/Users/xzkuku/any-listen`（分支 main，工作树有大量历史未提交改动——**只 add/commit 本计划涉及的文件**）。
- web 构建 + 重启：
  `cd /Users/xzkuku/any-listen && NODE_ENV=production pnpm build:web`（约 5s）
  `kill $(lsof -nP -iTCP:9500 -sTCP:LISTEN -t) 2>/dev/null; sleep 1; cd /Users/xzkuku/any-listen/build && nohup env DATA_PATH=/Users/xzkuku/any-listen-web-data node index.cjs >> /tmp/any-listen-web.log 2>&1 & disown`
  就绪检查 `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:9500/` = 200。
- 测试脚本放 `/tmp/`。进电台页 = 点 `.radio-fab`（会起播，队列构建 ~4s）；测完点 `.radio-page .exit-btn` 退出。
- 电台相关关键事实：`radioState` 是 `modules/radio/state.svelte.ts` 的 `$state`；`playerEvent`/`playerState` 位于 `@/modules/player/store/event|state`；`addPlayListMusic` 从 `@/modules/player/store/actions` 导出、签名 `{ musics: PlayMusicInfo[], pos: number }`（pos ≥ 数组长度时 append）；`createPlayMusicInfoList({ musicInfos, listId, source, playLater })` 来自 `@any-listen/common/tools`（`packages/shared/common/tools.ts`）；`playerState.playInfo = { index, listId, source, ... }`，`source` 默认 `'local'`；SvgIcon 心形图标 `name="love"`；`i18n` 从 `@/plugins/i18n` 导出（`i18n.t(...)` 可在 .ts 用）；`showNotify(msg, timeout?)`。
- `playerEvent` 事件名：`musicChanged`、`playerEnded`、`playerError`（已在 `modules/player/store/event.ts` 定义并被 playerRemoteAction 使用）。

---

### Task 1: 类型 + 时间衰减（server 侧）

**Files:**
- Modify: `packages/shared/types/types/list_ipc.d.ts:134-140`
- Modify: `packages/shared/app/modules/worker/dbService/modules/play_count/sync.ts:88-137`

- [ ] **Step 1: `PlayStatistics` 加 `recentSongs` 字段**

`list_ipc.d.ts` 中：
```ts
    interface PlayStatistics {
      totalCount: number
      totalTime: number
      songs: PlayStatisticsSong[]
      singers: PlayStatisticsSinger[]
      recentSongs: PlayStatisticsSong[]
      hours: number[]
    }
```

- [ ] **Step 2: `getSyncedPlayStatistics()` 聚合近 30 天**

在 `sync.ts` 的 `getSyncedPlayStatistics` 里：
1. 在 `const songMap = new Map...` 后加：
```ts
  const recentCutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
  const recentMap = new Map<string, { name: string; singer: string; count: number; time: number }>()
```
2. 在 `if (op.op === 'count') { ... if (op.t > 0) { ... hours ... } }` 的 `if (op.t > 0)` 块内末尾（hours 累加之后）加：
```ts
        if (op.t >= recentCutoff) {
          let recent = recentMap.get(key)
          if (!recent) {
            recent = { name: op.name, singer: op.singer, count: 0, time: 0 }
            recentMap.set(key, recent)
          }
          recent.count++
        }
```
3. return 前（`const singers = ...` 之后）加：
```ts
  const recentSongs = Array.from(recentMap.values()).sort((a, b) => b.count - a.count)
```
4. `return { totalCount, totalTime, songs, singers, hours }` 改为：
```ts
  return { totalCount, totalTime, songs, singers, recentSongs, hours }
```

---

### Task 2: `radioState` 增加 `reasons`

**Files:**
- Modify: `packages/view-main/src/modules/radio/state.svelte.ts`

- [ ] **Step 1: 加类型与字段**

在 `RadioLastDislike` 接口之后加：
```ts
export type RadioReasonKind =
  | 'rated'
  | 'lovedSinger'
  | 'singer'
  | 'album'
  | 'folder'
  | 'seedSinger'
  | 'seedAlbum'
  | 'seedFolder'
  | 'hot'
  | 'explore'
  | 'fallback'

export interface RadioReason {
  kind: RadioReasonKind
  value?: string
  num?: number
}
```
`RadioStoreState` 接口加 `reasons: Record<string, RadioReason>`；`radioState` 初始化对象加 `reasons: {},`。

---

### Task 3: 新文件 `sessionSignals.ts`（快跳弱负反馈）

**Files:**
- Create: `packages/view-main/src/modules/radio/sessionSignals.ts`

- [ ] **Step 1: 写模块**

```ts
import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'

import { radioState } from './state.svelte'

const FAST_SKIP_MS = 15000

const normalize = (val?: string) => (val ?? '').trim().toLocaleLowerCase()
const splitSingerNames = (singer?: string) =>
  (singer ?? '')
    .split(/[、,，&/／;；]+/)
    .map((s) => normalize(s))
    .filter(Boolean)
const songKeyOf = (info: { name?: string; singer?: string }) => `${normalize(info.name)}::${normalize(info.singer)}`

const singerPenalty = new Map<string, number>()
const songPenalty = new Map<string, number>()

interface TrackedTrack {
  itemId?: string
  name: string
  singer: string
  startedAt: number
  ended: boolean
}
let tracked: TrackedTrack | null = null
let ignoreFastSkipItemId: string | null = null

export const ignoreNextFastSkip = () => {
  ignoreFastSkipItemId = playerState.playMusicInfo?.itemId ?? null
}

export const resetSessionSignals = () => {
  singerPenalty.clear()
  songPenalty.clear()
  tracked = null
  ignoreFastSkipItemId = null
}

export const getSessionMultiplier = (song: { name?: string; singer?: string }) => {
  let mult = 1
  if (songPenalty.has(songKeyOf(song))) mult *= 0.25
  if (splitSingerNames(song.singer).some((s) => singerPenalty.has(s))) mult *= 0.5
  return mult
}

const trackCurrent = () => {
  const info = playerState.playMusicInfo
  if (!info) {
    tracked = null
    return
  }
  tracked = {
    itemId: info.itemId,
    name: info.musicInfo.name ?? '',
    singer: info.musicInfo.singer ?? '',
    startedAt: Date.now(),
    ended: false,
  }
}

let inited = false
export const initSessionSignals = () => {
  if (inited) return
  inited = true
  playerEvent.on('musicChanged', () => {
    if (
      radioState.active &&
      tracked &&
      tracked.itemId !== playerState.playMusicInfo?.itemId &&
      !tracked.ended &&
      tracked.itemId !== ignoreFastSkipItemId &&
      Date.now() - tracked.startedAt < FAST_SKIP_MS
    ) {
      songPenalty.set(songKeyOf(tracked), (songPenalty.get(songKeyOf(tracked)) ?? 0) + 1)
      for (const s of splitSingerNames(tracked.singer)) singerPenalty.set(s, (singerPenalty.get(s) ?? 0) + 1)
      console.log('[radio] fast-skip', tracked.name, tracked.singer)
    }
    ignoreFastSkipItemId = null
    if (radioState.active) trackCurrent()
    else tracked = null
  })
  playerEvent.on('playerEnded', () => {
    if (tracked) tracked.ended = true
  })
  playerEvent.on('playerError', () => {
    if (tracked) tracked.ended = true
  })
}
```

---

### Task 4: `actions.ts` 核心改造

**Files:**
- Modify: `packages/view-main/src/modules/radio/actions.ts`
- Modify: `packages/view-main/src/modules/radio/init.ts`

- [ ] **Step 1: imports 增补**

顶部加：
```ts
import { createPlayMusicInfoList } from '@any-listen/common/tools'
import { addPlayListMusic } from '@/modules/player/store/actions'
import { i18n } from '@/plugins/i18n'
import { getSessionMultiplier, ignoreNextFastSkip, resetSessionSignals } from './sessionSignals'
```
`./state.svelte` 的 import 里加 `type RadioReason`。

- [ ] **Step 2: 模块级变量**

在 `let radioSessionId = 0` 后加：
```ts
let currentSeed: AnyListen.Music.MusicInfo | null = null
let replenishing = false
const sessionOnlineSingers = new Set<string>()
```

- [ ] **Step 3: `RadioData` + `collectRadioData`**

`RadioData` 接口加 `recentSongs: AnyListen.IPCList.PlayStatisticsSong[]`；`collectRadioData` 的 return 对象加 `recentSongs: stats?.recentSongs ?? [],`。

- [ ] **Step 4: `buildWeights` 重写（时间衰减 + 会话乘数 + 理由）**

整个 `buildWeights` 函数替换为：
```ts
const MIN_REASON_CONTRIB = 0.5

const buildWeights = (
  songs: AnyListen.Music.MusicInfo[],
  mode: RadioMode,
  seed: AnyListen.Music.MusicInfo | null,
  data: RadioData,
  reasons?: Record<string, RadioReason>
): number[] => {
  const { folderMap, titleCounts, allSongs } = data
  const isPersonal = mode !== 'random'
  const ratings = ratingState.ratings
  const favoriteIds = new Set(isPersonal ? data.loveSongs.map((m) => m.id) : [])
  const playCountMap = new Map<string, number>()
  const recentPlayMap = new Map<string, number>()
  if (isPersonal) {
    for (const item of data.statsSongs) playCountMap.set(`${item.name} ${item.singer}`, item.count)
    for (const item of data.recentSongs) recentPlayMap.set(`${item.name} ${item.singer}`, item.count)
  }

  // 每首歌的直接偏好分（收藏 / 评分 / 播放次数；近 30 天的播放按 2 倍权重计，形成时间衰减）
  const directPrefs = new Map<string, number>()
  if (isPersonal) {
    for (const song of allSongs) {
      let pref = 0
      if (favoriteIds.has(song.id)) pref += 2.5
      const rating = ratings[song.id] ?? 0
      if (rating > 0) pref += (rating - 3) * 1.2
      const plays = playCountMap.get(`${song.name} ${song.singer}`) ?? 0
      const recentPlays = recentPlayMap.get(`${song.name} ${song.singer}`) ?? 0
      const effPlays = plays + recentPlays * 2
      if (effPlays > 0) pref += Math.min(3.0, Math.log2(1 + effPlays) * 0.5)
      directPrefs.set(song.id, pref)
    }
  }

  interface SignalAgg {
    sum: number
    count: number
  }
  const singerSignals = new Map<string, SignalAgg>()
  const albumSignals = new Map<string, SignalAgg>()
  const folderSignals = new Map<string, SignalAgg>()
  const addSignal = (map: Map<string, SignalAgg>, key: string, value: number) => {
    if (!key) return
    const info = map.get(key)
    if (info) {
      info.sum += value
      info.count++
    } else {
      map.set(key, { sum: value, count: 1 })
    }
  }
  if (isPersonal) {
    for (const song of allSongs) {
      const signal = Math.max(0, directPrefs.get(song.id) ?? 0) + 0.35
      for (const singer of splitSingers(song.singer)) addSignal(singerSignals, normalizeTag(singer), signal)
      addSignal(albumSignals, normalizeTag(song.meta.albumName), signal)
      addSignal(folderSignals, folderMap.get(song.id) ?? '', signal)
    }
  }
  const affinity = (info?: SignalAgg) => (info ? (info.sum + 0.3) / (info.count + 1) : 0)

  const lovedSingerSet = new Set<string>()
  if (isPersonal) {
    for (const song of data.loveSongs) {
      for (const s of splitSingers(song.singer ?? '')) lovedSingerSet.add(normalizeTag(s))
    }
  }

  const seedSingers = new Set(seed ? splitSingers(seed.singer ?? '').map(normalizeTag) : [])
  const seedAlbum = seed ? normalizeTag(seed.meta.albumName) : ''
  const seedFolder = seed ? (folderMap.get(seed.id) ?? '') : ''

  return songs.map((song) => {
    if (hasDislike(song)) return 0
    let score = 3
    let bestVal = 0
    let bestReason: RadioReason = { kind: isPersonal ? 'fallback' : 'hot' }
    const consider = (add: number, reason: RadioReason) => {
      if (add < MIN_REASON_CONTRIB || add <= bestVal) return
      bestVal = add
      bestReason = reason
    }
    if (isPersonal) {
      score += directPrefs.get(song.id) ?? 0
      const rating = ratings[song.id] ?? 0
      if (rating >= 4) consider((rating - 3) * 1.2, { kind: 'rated', num: rating })
      const singerParts = splitSingers(song.singer).map(normalizeTag)
      if (singerParts.length) {
        const singerAff = Math.max(...singerParts.map((s) => affinity(singerSignals.get(s))))
        score += singerAff * 1.5
        consider(singerAff * 1.5, {
          kind: singerParts.some((s) => lovedSingerSet.has(s)) ? 'lovedSinger' : 'singer',
          value: song.singer,
        })
      }
      const album = normalizeTag(song.meta.albumName)
      if (album) {
        const albumAff = affinity(albumSignals.get(album))
        score += albumAff * 1.3
        consider(albumAff * 1.3, { kind: 'album', value: song.meta.albumName })
      }
      const folder = folderMap.get(song.id) ?? ''
      if (folder) {
        const folderAff = affinity(folderSignals.get(folder))
        score += folderAff * 1.6
        consider(folderAff * 1.6, { kind: 'folder', value: folder })
      }
      score *= 0.55 + Math.random() * 0.9
    }
    if (seed) {
      const folder = folderMap.get(song.id) ?? ''
      if (seedFolder && folder && folder === seedFolder) {
        score += 3.5
        consider(3.5, { kind: 'seedFolder', value: folder })
      }
      const album = normalizeTag(song.meta.albumName)
      if (seedAlbum && album && album === seedAlbum) {
        score += 2.5
        consider(2.5, { kind: 'seedAlbum', value: song.meta.albumName })
      }
      if (splitSingers(song.singer).some((s) => seedSingers.has(normalizeTag(s)))) {
        score += 1.5
        consider(1.5, { kind: 'seedSinger', value: seed.singer })
      }
    }
    const versionCount = titleCounts.get(normalizeTitle(song.name ?? '', song.singer)) ?? 1
    if (versionCount > 1) score /= versionCount
    const finalScore = Math.max(0.05, score)
    const weighted = isPersonal ? finalScore * getSoftWeightMultiplier(song) : finalScore
    if (reasons) reasons[song.id] = bestReason
    return weighted * getSessionMultiplier(song)
  })
}
```

- [ ] **Step 5: 多样性排序（替换 weightedShuffle）**

删除 `weightedShuffle` 函数，替换为 `diverseWeightedOrder`（放在原位置）：
```ts
const SINGER_WINDOW = 4
const diverseWeightedOrder = <T extends AnyListen.Music.MusicInfo>(items: T[], weights: number[]): T[] => {
  const pool = items
    .map((item, idx) => ({ item, w: weights[idx] ?? 1 }))
    .filter((entry) => entry.w > 0)
  const singerKeys = (item: T) => new Set(splitSingers(item.singer ?? '').map(normalizeTag))
  const recent: Array<Set<string>> = []
  const result: T[] = []
  while (pool.length) {
    const allowed: number[] = []
    let total = 0
    for (let i = 0; i < pool.length; i++) {
      const keys = singerKeys(pool[i].item)
      const conflict = keys.size > 0 && recent.some((set) => Array.from(keys).some((k) => set.has(k)))
      if (conflict) continue
      allowed.push(i)
      total += pool[i].w
    }
    let pickIdx = 0
    if (allowed.length) {
      let roll = Math.random() * total
      pickIdx = allowed[0]
      for (const i of allowed) {
        roll -= pool[i].w
        if (roll <= 0) {
          pickIdx = i
          break
        }
      }
    } else {
      const all = pool.reduce((sum, e) => sum + e.w, 0)
      let roll = Math.random() * all
      for (let i = 0; i < pool.length; i++) {
        roll -= pool[i].w
        if (roll <= 0) {
          pickIdx = i
          break
        }
      }
    }
    const picked = pool.splice(pickIdx, 1)[0]
    result.push(picked.item)
    const keys = singerKeys(picked.item)
    if (keys.size) {
      recent.push(keys)
      if (recent.length > SINGER_WINDOW) recent.shift()
    }
  }
  return result
}
```

- [ ] **Step 6: 查询词升级**

a) `buildTasteKeywords` 返回值改为带分数对象：
```ts
const buildTasteKeywords = (data: RadioData) => {
  const singerScores = new Map<string, number>()
  const addSinger = (singer: string | undefined, score: number) => {
    for (const part of splitSingers(singer ?? '')) {
      singerScores.set(part, (singerScores.get(part) ?? 0) + score)
    }
  }
  for (const song of data.loveSongs) addSinger(song.singer, 3)
  const ratings = ratingState.ratings
  for (const song of data.allSongs) {
    const rating = ratings[song.id] ?? 0
    addSinger(song.singer, rating >= 4 ? rating - 3 : 0.2)
  }
  for (const singer of data.statsSingers) addSinger(singer.name, Math.min(2, Math.log2(1 + singer.count) * 0.5))
  for (const item of data.recentSongs) addSinger(item.singer, Math.min(1.5, Math.log2(1 + item.count) * 0.4))
  const singers = Array.from(singerScores.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, score]) => ({ name, score }))
  const tagCounts = new Map<string, number>()
  for (const tag of data.folderMap.values()) {
    if (tag) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  }
  const tags = Array.from(tagCounts.entries()).map(([name, score]) => ({ name, score }))
  return { singers, tags }
}

const pickWeightedKeyword = (items: Array<{ name: string; score: number }>, count: number): string[] => {
  const pool = items.filter((i) => i.name && i.score > 0).map((i) => ({ ...i }))
  const picked: string[] = []
  while (pool.length && picked.length < count) {
    const total = pool.reduce((s, i) => s + i.score, 0)
    let roll = Math.random() * total
    let idx = 0
    for (let i = 0; i < pool.length; i++) {
      roll -= pool[i].score
      if (roll <= 0) {
        idx = i
        break
      }
    }
    picked.push(pool[idx].name)
    pool.splice(idx, 1)
  }
  return picked
}
```
b) `buildSearchQueries` 非 seed 部分替换为：
```ts
  const { singers, tags } = buildTasteKeywords(data)
  if (radioState.mode === 'random') {
    const hot = await getRandomHotKeywords()
    return uniqQueries([
      ...hot.map((text) => ({ text })),
      ...pickWeightedKeyword(tags, 1).map((text) => ({ text, isTag: true })),
      ...pickWeightedKeyword(singers, 1).map((text) => ({ text })),
    ]).slice(0, 4)
  }
  // 个人模式：高权重曲风 tag + 高权重歌手 + 会话内发现的在线歌手 + 随机 tag/热榜词保新鲜度
  const [topSinger, fallbackSinger] = pickWeightedKeyword(singers, 2)
  const sessionSinger = pickRandom(
    Array.from(sessionOnlineSingers).filter((s) => s !== topSinger),
    1
  )[0]
  const freshTag = pickRandom(tags, 1)[0]?.name
  const freshKeyword = freshTag ?? (await getRandomHotKeywords())[0] ?? ''
  return uniqQueries([
    ...pickWeightedKeyword(tags, 1).map((text) => ({ text, isTag: true })),
    ...(topSinger ? [{ text: topSinger }] : []),
    { text: sessionSinger ?? fallbackSinger ?? '' },
    ...(freshKeyword ? [{ text: freshKeyword, isTag: !!freshTag }] : []),
  ]).slice(0, 4)
```
c) `collectOnlineCandidates` 循环里（`if (!item?.name) continue` 之后）记录在线歌手：
```ts
    for (const part of splitSingers(item.singer ?? '')) {
      const name = part.trim()
      if (name) sessionOnlineSingers.add(name)
    }
```

- [ ] **Step 7: 探索补给函数 + `buildRadioQueue` 改返回 batch**

在 `buildRadioQueue` 前加 `RadioBatch` 与探索函数：
```ts
interface RadioBatch {
  queue: AnyListen.Music.MusicInfo[]
  data: RadioData
  usedKeys: Set<string>
}

const appendExplorationSongs = async (
  listId: string,
  data: RadioData,
  usedKeys: Set<string>,
  probeCount: number
): Promise<void> => {
  if (probeCount <= 0) return
  try {
    const hotKeywords = await getRandomHotKeywords()
    if (!hotKeywords.length) return
    const results = await searchOnlineSongs(pickRandom(hotKeywords, 1).map((text) => ({ text })))
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const cands = collectOnlineCandidates(results, data).songs
    const batch: AnyListen.Music.MusicInfo[] = []
    for (const song of cands) {
      if (batch.length >= probeCount) break
      const key = `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
      if (usedKeys.has(key)) continue
      usedKeys.add(key)
      batch.push(song)
    }
    if (!batch.length) return
    const newItems = createPlayMusicInfoList({
      musicInfos: batch,
      listId,
      source: playerState.playInfo.source,
      playLater: false,
    })
    await addPlayListMusic({ musics: newItems, pos: playerState.playList.length })
    for (const song of batch) radioState.reasons[song.id] = { kind: 'explore' }
    console.log(`[radio] explore appended ${batch.length}`)
  } catch (err) {
    console.warn('[radio] exploration failed', err)
  }
}
```
`buildRadioQueue` 改为返回 `RadioBatch`（在现有逻辑上改这些点）：
- 函数签名 `const buildRadioQueue = async (seed?: AnyListen.Music.MusicInfo | null): Promise<RadioBatch> => {`
- 在 `const online = collectOnlineCandidates(...)` 之后加 `radioState.reasons = {}` 并 `const reasons = radioState.reasons`
- `weightedShuffle(online.songs, buildWeights(online.songs, radioState.mode, seed ?? null, data))` → `diverseWeightedOrder(online.songs, buildWeights(online.songs, radioState.mode, seed ?? null, data, reasons))`
- 本地 localRest 同理（`diverseWeightedOrder(localRest, buildWeights(localRest, radioState.mode, seed ?? null, data, reasons))`）
- rare 池两处 `weightedShuffle(rarePool, buildWeights(rarePool, ...))` → `diverseWeightedOrder(rarePool, buildWeights(rarePool, radioState.mode, seed ?? null, data, reasons))`
- `pickWeightedSong(rarePool, buildWeights(rarePool, ...))` 的 buildWeights 也传入 `reasons`
- return 前加：
```ts
  const usedKeys = new Set(
    queue.map((m) => `${normalizeTitle(m.name ?? '', m.singer)}::${normalizeSingerKey(m.singer ?? '')}`)
  )
  return { queue, data, usedKeys }
```

- [ ] **Step 8: `playRadioQueue` 适配 + 补给**

```ts
const playRadioQueue = async (seed?: AnyListen.Music.MusicInfo | null): Promise<boolean> => {
  const { queue, data, usedKeys } = await buildRadioQueue(seed)
  if (!queue.length) {
    showNotify('没有可播放的歌曲')
    return false
  }
  if (getPlayMethod() !== 'listLoop') await updateSetting({ 'player.togglePlayMethod': 'listLoop' })
  radioSessionId++
  const listId = `radio_${Date.now()}_${radioSessionId}`
  currentSeed = seed ?? null
  radioState.seedName = seed?.name ?? ''
  radioState.seedSinger = seed?.singer ?? ''
  await playList(listId, queue, 0, true)
  void appendExplorationSongs(listId, data, usedKeys, queue.length < 5 ? 0 : Math.max(1, Math.round(queue.length * 0.1)))
  return true
}

const REPLENISH_THRESHOLD = 5
const REPLENISH_BATCH_MAX = 30

export const checkReplenishRadioQueue = () => {
  if (!radioState.active || replenishing) return
  const listId = String(playerState.playInfo.listId ?? '')
  if (!listId.startsWith('radio_')) return
  const remaining = playerState.playList.length - 1 - playerState.playInfo.index
  if (remaining > REPLENISH_THRESHOLD) return
  void replenishRadioQueue(listId)
}

const replenishRadioQueue = async (listId: string) => {
  if (replenishing) return
  replenishing = true
  try {
    await loadSoftSignals(true)
    const data = await collectRadioData()
    const queries = await buildSearchQueries(data, currentSeed)
    const onlineResults = await searchOnlineSongs(queries)
    const online = collectOnlineCandidates(onlineResults, data)
    const usedKeys = new Set<string>()
    for (const m of playerState.playList) {
      if (m.playLater) continue
      usedKeys.add(`${normalizeTitle(m.musicInfo.name ?? '', m.musicInfo.singer)}::${normalizeSingerKey(m.musicInfo.singer ?? '')}`)
    }
    const fresh: AnyListen.Music.MusicInfo[] = []
    for (const song of online.songs) {
      const key = `${normalizeTitle(song.name ?? '', song.singer)}::${normalizeSingerKey(song.singer ?? '')}`
      if (usedKeys.has(key)) continue
      usedKeys.add(key)
      fresh.push(song)
    }
    if (!radioState.active || String(playerState.playInfo.listId ?? '') !== listId) return
    const batchReasons: Record<string, RadioReason> = {}
    const weights = buildWeights(fresh, radioState.mode, currentSeed, data, batchReasons)
    const batch = diverseWeightedOrder(fresh, weights).slice(0, REPLENISH_BATCH_MAX)
    if (!batch.length) return
    const newItems = createPlayMusicInfoList({
      musicInfos: batch,
      listId,
      source: playerState.playInfo.source,
      playLater: false,
    })
    await addPlayListMusic({ musics: newItems, pos: playerState.playList.length })
    for (const song of batch) {
      const reason = batchReasons[song.id]
      if (reason) radioState.reasons[song.id] = reason
    }
    console.log(`[radio] replenish appended ${batch.length}`)
    void appendExplorationSongs(listId, data, usedKeys, batch.length < 5 ? 0 : Math.max(1, Math.round(batch.length * 0.1)))
  } catch (err) {
    console.warn('[radio] replenish failed', err)
  } finally {
    replenishing = false
  }
}
```

- [ ] **Step 9: 重置钩子 + 心跳模式 + 不喜欢标记**

- `startRadio` 函数体开头（`if (prevPlayMethod == null) ...` 之前或之后）加：
```ts
  resetSessionSignals()
  sessionOnlineSingers.clear()
```
- `exitRadio` 开头加 `resetSessionSignals()`
- `dislikeRadioMusic` 的 timeout 里：
```ts
  window.setTimeout(() => {
    if (playerState.playMusicInfo?.musicInfo.id === info.id) {
      ignoreNextFastSkip()
      void skipNext()
    }
  }, 120)
```
- 文件末尾（undoDislike 之后）加：
```ts
export const startHeartbeatRadio = async () => {
  const loveSongs = await getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[])
  if (!loveSongs.length) {
    showNotify(i18n.t('radio__heartbeat_empty'))
    return
  }
  const seed = loveSongs[Math.floor(Math.random() * loveSongs.length)]
  await startRadio(seed)
}
```

- [ ] **Step 10: `init.ts` 挂触发**

```ts
import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'

import { checkReplenishRadioQueue } from './actions'
import { initSessionSignals } from './sessionSignals'
import { radioState } from './state.svelte'

export const initRadio = () => {
  // 用户切到别的列表/歌曲播放后，退出电台状态；电台内切歌时检查队列剩余并触发补给
  playerEvent.on('musicChanged', () => {
    if (!radioState.active) return
    if (String(playerState.playInfo.listId ?? '').startsWith('radio_')) {
      checkReplenishRadioQueue()
      return
    }
    radioState.active = false
    radioState.open = false
    radioState.seedOpen = false
  })
  // 放在后面注册：先让上面的监听把 active 状态更新掉，再让会话信号记录逻辑判断
  initSessionSignals()
}
```

---

### Task 5: RadioPage UI（理由行 + 心动模式按钮）+ i18n

**Files:**
- Modify: `packages/view-main/src/components/layout/RadioPage/index.svelte`
- Modify: `packages/shared/i18n/langs/{zh-cn,zh-tw,en-us}.json`

- [ ] **Step 1: i18n 三语新增 key**

紧跟各自文件里的 `"radio__volume"` 行之后插入（三个文件对应翻译）：

zh-cn:
```json
  "radio__heartbeat_mode": "心动模式",
  "radio__heartbeat_empty": "手机收藏里还没有歌，先收藏几首吧",
  "radio__reason_rated": "你给这首歌打了 {rating} 星",
  "radio__reason_loved_singer": "因为你喜欢歌手 {name}",
  "radio__reason_singer": "因为你常听 {name}",
  "radio__reason_album": "因为你喜欢专辑《{name}》",
  "radio__reason_folder": "因为你爱听「{name}」风格",
  "radio__reason_seed_singer": "与种子歌曲同歌手",
  "radio__reason_seed_album": "与种子歌曲同专辑",
  "radio__reason_seed_folder": "与种子歌曲同风格",
  "radio__reason_hot": "热榜热门",
  "radio__reason_explore": "随机探索",
  "radio__reason_fallback": "为你推荐",
```
zh-tw:
```json
  "radio__heartbeat_mode": "心動模式",
  "radio__heartbeat_empty": "手機收藏裡還沒有歌，先收藏幾首吧",
  "radio__reason_rated": "你給這首歌打了 {rating} 星",
  "radio__reason_loved_singer": "因為你喜歡歌手 {name}",
  "radio__reason_singer": "因為你常聽 {name}",
  "radio__reason_album": "因為你喜歡專輯《{name}》",
  "radio__reason_folder": "因為你愛聽「{name}」風格",
  "radio__reason_seed_singer": "與種子歌曲同歌手",
  "radio__reason_seed_album": "與種子歌曲同專輯",
  "radio__reason_seed_folder": "與種子歌曲同風格",
  "radio__reason_hot": "熱榜熱門",
  "radio__reason_explore": "隨機探索",
  "radio__reason_fallback": "為你推薦",
```
en-us:
```json
  "radio__heartbeat_mode": "Heartbeat mode",
  "radio__heartbeat_empty": "No songs in your favorites yet — add a few first",
  "radio__reason_rated": "You rated this {rating} stars",
  "radio__reason_loved_singer": "Because you like {name}",
  "radio__reason_singer": "Because you often listen to {name}",
  "radio__reason_album": "Because you like the album \"{name}\"",
  "radio__reason_folder": "Because you love the \"{name}\" vibe",
  "radio__reason_seed_singer": "Same artist as the seed song",
  "radio__reason_seed_album": "Same album as the seed song",
  "radio__reason_seed_folder": "Same style as the seed song",
  "radio__reason_hot": "Trending",
  "radio__reason_explore": "Random discovery",
  "radio__reason_fallback": "Recommended for you",
```

- [ ] **Step 2: RadioPage script**

- `import { startHeartbeatRadio, ... }` 加进 `@/modules/radio/actions` 的 import 列表；
- `import { radioState, type RadioDislikeReason, type RadioLastDislike } from '@/modules/radio/state.svelte'` 不变（radioState 已导入）；
- 在 `undoText` derived 之后加：
```ts
  const reasonText = $derived.by(() => {
    const id = $playMusicInfo?.musicInfo.id
    if (!id) return ''
    const reason = radioState.reasons[id]
    if (!reason) return ''
    switch (reason.kind) {
      case 'rated':
        return $t('radio__reason_rated', { rating: reason.num ?? 0 })
      case 'lovedSinger':
        return $t('radio__reason_loved_singer', { name: reason.value ?? '' })
      case 'singer':
        return $t('radio__reason_singer', { name: reason.value ?? '' })
      case 'album':
        return $t('radio__reason_album', { name: reason.value ?? '' })
      case 'folder':
        return $t('radio__reason_folder', { name: reason.value ?? '' })
      case 'seedSinger':
        return $t('radio__reason_seed_singer')
      case 'seedAlbum':
        return $t('radio__reason_seed_album')
      case 'seedFolder':
        return $t('radio__reason_seed_folder')
      case 'hot':
        return $t('radio__reason_hot')
      case 'explore':
        return $t('radio__reason_explore')
      default:
        return $t('radio__reason_fallback')
    }
  })
```
（`playMusicInfo` 已导入。）

- [ ] **Step 3: RadioPage 模板**

`.info` 的 `</p>`（time 那行）之后加：
```svelte
          {#if reasonText}
            <p class="reason">{reasonText}</p>
          {/if}
```
`.seed-row` 改成两个按钮：
```svelte
        <div class="seed-row">
          <button type="button" class="seed-btn" onclick={handleSeedCurrent}>
            <SvgIcon name="headphones" />
            {$t('radio__seed_current')}
          </button>
          <button type="button" class="seed-btn heartbeat-btn" onclick={() => void startHeartbeatRadio()}>
            <SvgIcon name="love" />
            {$t('radio__heartbeat_mode')}
          </button>
        </div>
```

- [ ] **Step 4: RadioPage 样式**

- `.info` 块内加 `.reason` 样式（放 `.time` 规则之后）：
```less
    .reason {
      margin-top: 3px;
      font-size: 11px;
      line-height: 1.4;
      color: var(--color-font-label);
      opacity: 0.85;
    }
```
- `.seed-row` 加 `gap: 10px;`（原 `display:flex; justify-content:center; margin-top: 12px;`）。
- 桌面媒体查询 `@media (min-width: 901px)` 的 `.info` 块里加 `.reason { font-size: 12px; }`。

---

### Task 6: 构建、重启、e2e 验证、提交

**Files:**
- Create: `/tmp/test-web-m100-radio-algo.mjs`

- [ ] **Step 1: 写测试脚本**

```js
import { chromium } from '/Users/xzkuku/Folo/node_modules/playwright/index.mjs'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const logs = []
page.on('console', (m) => logs.push(m.text()))
const login = async (p) => {
  await p.goto('http://localhost:9500', { waitUntil: 'networkidle' })
  await p.waitForTimeout(800)
  if (await p.locator('input[type="password"]').count()) {
    await p.locator('input').first().fill('123456')
    await p.locator('input').first().press('Enter')
    await p.waitForTimeout(2500)
  }
}
await login(page)
// —— 1) 进电台 + 理由行
await page.locator('.radio-fab').click()
await page.waitForTimeout(4500)
const reason = await page.locator('.radio-page .info .reason').textContent().catch(() => '')
console.log('reason:', JSON.stringify(reason), 'plan has reason:', !!reason.trim())
// —— 2) 多样性：连点 10 次下一首记录歌手（前 15 首基本是 online 段）
const singers = []
const name = () => page.locator('.radio-page .info .name').textContent()
const singer = () => page.locator('.radio-page .info .singer').textContent()
for (let i = 0; i < 12; i++) {
  singers.push((await singer()).trim())
  await page.locator('.radio-page .actions .act-btn[aria-label="下一首"]').click()
  await page.waitForTimeout(250)
}
let windowViolations = 0
for (let i = 4; i < singers.length; i++) {
  const s = singers[i].toLowerCase()
  if (singers.slice(i - 4, i).some((x) => x.toLowerCase() === s)) windowViolations++
}
console.log('singers:', JSON.stringify(singers))
console.log('windowViolations(前12):', windowViolations)
// —— 3) 快跳日志（上面连点已经触发）
console.log('fast-skip logs:', logs.filter((l) => l.includes('[radio] fast-skip')).length)
// —— 4) 连续补给：连点下一首走到队列尾
logs.length = 0
for (let i = 0; i < 70; i++) {
  await page.locator('.radio-page .actions .act-btn[aria-label="下一首"]').click()
  await page.waitForTimeout(120)
}
await page.waitForTimeout(3000)
console.log('replenish logs:', logs.filter((l) => l.includes('[radio] replenish appended')).slice(0, 3))
console.log('explore logs:', logs.filter((l) => l.includes('[radio] explore appended')).length)
// —— 5) 心动模式
await page.locator('.radio-page .exit-btn').click()
await page.waitForTimeout(500)
await page.locator('.radio-fab').click()
await page.waitForTimeout(4500)
await page.locator('.radio-page .heartbeat-btn').click()
await page.waitForTimeout(5000)
console.log('heartbeat seed-header:', await page.locator('.radio-page .seed-header').count(), (await page.locator('.radio-page .seed-header').textContent().catch(() => '')).replace(/\s+/g, ' ').trim())
await page.screenshot({ path: '/tmp/radio-algo-desktop.png' })
await page.locator('.radio-page .exit-btn').click().catch(() => {})
await ctx.close()
// —— 6) 手机回归
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
const mp = await mctx.newPage()
await login(mp)
await mp.locator('.radio-fab').tap()
await mp.waitForTimeout(4500)
console.log('mobile reason:', JSON.stringify(await mp.locator('.radio-page .info .reason').textContent().catch(() => '')))
console.log('mobile seed buttons:', await mp.locator('.radio-page .seed-row .seed-btn').count())
await mp.screenshot({ path: '/tmp/radio-algo-mobile.png' })
await mp.locator('.radio-page .exit-btn').tap().catch(() => {})
await mctx.close()
await browser.close()
console.log('DONE')
```

- [ ] **Step 2: 构建 + 重启**

Run: `cd /Users/xzkuku/any-listen && NODE_ENV=production pnpm build:web 2>&1 | tail -3`
Expected: `All task build successfully`
然后按「关键背景」里的重启命令重启 9500 并等 200。

- [ ] **Step 3: 跑测试**

Run: `node /tmp/test-web-m100-radio-algo.mjs`
期望：
- `plan has reason: true`（reason 行非空）
- `windowViolations(前12)` ≤ 1（容忍 online/local 边界）
- `fast-skip logs` ≥ 1
- `replenish logs` 非空（至少一次 `[radio] replenish appended N`）
- `explore logs` ≥ 1
- `heartbeat seed-header: 1` 且文本含「种子电台」
- `mobile reason` 非空、`mobile seed buttons: 2`

失败时按 systematic-debugging 流程排查（先看日志里 `[radio]` 输出 / 页面 console 报错）。

- [ ] **Step 4: 目检截图**

Read `/tmp/radio-algo-desktop.png`、`/tmp/radio-algo-mobile.png`：理由行在歌名下正常显示；种子行两个按钮不溢出；手机端正常。

- [ ] **Step 5: 提交（只提交本计划涉及的文件）**

```bash
cd /Users/xzkuku/any-listen
git add packages/shared/types/types/list_ipc.d.ts \
  packages/shared/app/modules/worker/dbService/modules/play_count/sync.ts \
  packages/view-main/src/modules/radio/state.svelte.ts \
  packages/view-main/src/modules/radio/sessionSignals.ts \
  packages/view-main/src/modules/radio/actions.ts \
  packages/view-main/src/modules/radio/init.ts \
  packages/view-main/src/components/layout/RadioPage/index.svelte \
  packages/shared/i18n/langs/zh-cn.json packages/shared/i18n/langs/zh-tw.json packages/shared/i18n/langs/en-us.json
git commit -m "feat(radio): 电台算法升级——时间衰减/连续补给/快跳反馈/多样性/推荐理由/查询升级/心动模式"
git show --stat --oneline HEAD | head -15
```
