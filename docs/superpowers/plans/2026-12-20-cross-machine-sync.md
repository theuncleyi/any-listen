# 跨机共享同步 + 本地歌内容哈希 id Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mac 桌面端与 VPS web-server 共享 收藏/评分/播放统计/不喜欢/软信号/下载列表；本地歌 id 从「绝对路径」改为「sha1(文件内容)」，跨端可匹配。

**Architecture:** 新 `syncFiles.ts` 统一同步文件读写（per-hostname 文件 + 全目录合并读 + 按 t 排序）；`createLocalMusicInfo` 用 sha1；`localListProvider` 对账改按 filePath；`loveSyncMerge` 按 id 解析本机本地歌；`localIdMigration.ts` 在 dbService init 时做一次性迁移（含同步日志补偿）。

规格：`docs/superpowers/specs/2026-12-20-cross-machine-sync-design.md`

---

## 关键背景（执行前必读）

- 仓库根 `/Users/xzkuku/any-listen`（main 分支；只 add/commit 本计划涉及文件，不 `git add -A`）。
- 构建/重启：`cd /Users/xzkuku/any-listen && NODE_ENV=production pnpm build:web`（~5s）；
  `kill $(lsof -nP -iTCP:9500 -sTCP:LISTEN -t) 2>/dev/null; sleep 1; cd /Users/xzkuku/any-listen/build && nohup env DATA_PATH=/Users/xzkuku/any-listen-web-data node index.cjs >> /tmp/any-listen-web.log 2>&1 & disown`，curl 200 就绪。
- 本地数据库：`/Users/xzkuku/any-listen-web-data/app/anylisten.data.db`（sqlite3 CLI 在 `/usr/bin/sqlite3`）。
- 6 个同步模块现状：`const SYNC_FILE = path.join(os.homedir(), '.any-listen-<name>-sync.jsonl')` + 各自 readOps/append；name 分别 ratings / love / playstats / dislike / radio-soft / downloads。
- `getDeviceId()` 是同步函数（未初始化会 throw；仅在主线程初始化，dbService worker 线程里不能用——迁移模块里 try/catch，`getDeviceId` 从 `../../../common/deviceId` 导入）。
- VPS ssh 别名 `folo`（45.32.27.25，root）。
- 测试脚本放 /tmp；测试后会动共享播放/评分数据：**评分/收藏测试操作完要还原**（用伪造 op 测完把伪造文件删掉/恢复）。

---

### Task 1: `syncFiles.ts` + 6 个同步模块切换

**Files:**
- Create: `packages/shared/app/common/syncFiles.ts`
- Modify: `packages/shared/app/modules/worker/dbService/modules/metadata/ratings.ts`
- Modify: `packages/shared/app/modules/musicList/loveSync.ts`
- Modify: `packages/shared/app/modules/worker/dbService/modules/play_count/sync.ts`
- Modify: `packages/shared/app/modules/worker/dbService/modules/dislike_list/sync.ts`
- Modify: `packages/shared/app/modules/radioSoftSignals/index.ts`
- Modify: `packages/shared/app/modules/downloadedSongs/index.ts`

- [ ] **Step 1: 新建 `packages/shared/app/common/syncFiles.ts`**

```ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const sanitizeKey = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'unknown'

export const getSyncDir = (): string => {
  const env = process.env.ANY_LISTEN_SYNC_DIR?.trim()
  return env || path.join(os.homedir(), 'any-listen-sync')
}

export const getSyncWriterKey = (): string => sanitizeKey(os.hostname())

export const getOwnSyncFile = (name: string): string =>
  path.join(getSyncDir(), `.any-listen-${name}-sync.${getSyncWriterKey()}.jsonl`)

export const getSyncFileList = (name: string): string[] => {
  const files: string[] = []
  try {
    for (const file of fs.readdirSync(getSyncDir())) {
      if (file.startsWith(`.any-listen-${name}-sync`) && file.endsWith('.jsonl')) {
        files.push(path.join(getSyncDir(), file))
      }
    }
  } catch {}
  // 兼容旧版单文件（home 下）
  const legacy = path.join(os.homedir(), `.any-listen-${name}-sync.jsonl`)
  if (!files.includes(legacy)) {
    try {
      if (fs.statSync(legacy).isFile()) files.push(legacy)
    } catch {}
  }
  return files
}

export const readSyncOps = <T extends { t?: number }>(name: string, validate: (op: unknown) => op is T): T[] => {
  const entries: Array<{ op: T; t: number; fileIdx: number; lineIdx: number }> = []
  const files = getSyncFileList(name)
  for (let fileIdx = 0; fileIdx < files.length; fileIdx++) {
    let raw: string
    try {
      raw = fs.readFileSync(files[fileIdx], 'utf8')
    } catch {
      continue
    }
    const lines = raw.split('\n')
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const text = lines[lineIdx].trim()
      if (!text) continue
      try {
        const op = JSON.parse(text) as unknown
        if (validate(op)) {
          const t = (op as { t?: unknown }).t
          entries.push({ op, t: typeof t === 'number' ? t : 0, fileIdx, lineIdx })
        }
      } catch {}
    }
  }
  entries.sort((a, b) => a.t - b.t || a.fileIdx - b.fileIdx || a.lineIdx - b.lineIdx)
  return entries.map((entry) => entry.op)
}

export const appendSyncOps = (name: string, ops: object[]): void => {
  if (!ops.length) return
  try {
    fs.mkdirSync(getSyncDir(), { recursive: true })
    fs.appendFileSync(getOwnSyncFile(name), `${ops.map((op) => JSON.stringify(op)).join('\n')}\n`)
  } catch (err) {
    console.error(`[syncFiles] write ${name} sync failed:`, err)
  }
}
```

- [ ] **Step 2: 逐个模块切换**（每模块同模式：删掉本地 SYNC_FILE 的 read/write，改用 helper；保留原有 validate/聚合逻辑）

a) `ratings.ts`：
- 顶部 `import { appendSyncOps, readSyncOps } from '../../../../../common/syncFiles'`（路径按实际相对层级调整：`dbService/modules/metadata/ratings.ts` → app 根为 `../../../../../`? 实际从 `shared/app/modules/worker/dbService/modules/metadata/` 到 `shared/app/common/` 是 `../../../../../common/syncFiles`：metadata→modules→dbService→worker→modules→app 共 5 级。写时以 tsc 为准。）
- `const SYNC_FILE = ...` → `const SYNC_NAME = 'ratings'`
- `readSyncOps`（本地函数）改名 `readRatingOps`，内部 `return readSyncOps<RatingSyncOp>(SYNC_NAME, (op): op is RatingSyncOp => { const o = op as RatingSyncOp; return !!o && typeof o.id === 'string' && typeof o.r === 'number' })`
- `appendSyncOps`（本地函数）改名 `appendRatingOps`：`const t = Date.now(); appendSyncOps(SYNC_NAME, ops.map((op) => ({ t, id: op.id, r: op.r })))`
- `getMusicRatings` / `saveMusicRatings` 里调用改名后的两个函数；删掉不再用的 `fs/os/path` import（如无其他用途）。

b) `loveSync.ts`：
- 用 helper；`const SYNC_NAME = 'love'`；原 `readLoveSyncOps` 内循环保留 validate（`op.op === 'add' && op.music && Object` / `op.op==='remove'` 且 `typeof op.id==='string'`）改用 `readSyncOps<LoveSyncOp>(SYNC_NAME, validate)`；`appendOps` → `appendSyncOps(SYNC_NAME, ops.map((op) => ({ t, ...op })))`。删多余 fs/os/path import。

c) `play_count/sync.ts`：
- `const SYNC_NAME = 'playstats'`；保留 `const LEGACY_SYNC_FILE = path.join(os.homedir(), '.any-listen-playstats-sync.jsonl')` 仅供 `getMigratedMarker()` 用（标记路径保持原样，已存在的 .migrated 标记继续有效）；
- `readOps` → `readSyncOps<PlayStatsSyncOp>(SYNC_NAME, validate)`（validate：op==='count'||'time' && typeof name==='string'）；
- `appendRaw` 内部 → `appendSyncOps(SYNC_NAME, ops)`。

d) `dislike_list/sync.ts`：`SYNC_NAME='dislike'`；`readOps` → helper（validate：op==='add'||'overwrite'）；`appendDislikeSyncOp` → `appendSyncOps(SYNC_NAME, [{ t: Date.now(), ...op }])`；删 fs/os/path 未用 import。

e) `radioSoftSignals/index.ts`：`SYNC_NAME='radio-soft'`；`readOps` → helper（原 validate）；`updateRadioSoftSignal` 里 append → `appendSyncOps(SYNC_NAME, [op])`；删未用 import。

f) `downloadedSongs/index.ts`：`SYNC_NAME='downloads'`；`readOps` → helper（原 validate）；`appendOp` → `appendSyncOps(SYNC_NAME, [op])`；`migrateDownloadedSongs` 的 marker 路径用 `const LEGACY_SYNC_FILE = path.join(os.homedir(), '.any-listen-downloads-sync.jsonl')`（保持原 marker 路径）；crypto/os 保留。

---

### Task 2: 本地歌 id = sha1(文件内容) + 对账改 filePath + 收藏解析

**Files:**
- Modify: `packages/shared/app/modules/worker/utilService/shared/music.ts`
- Modify: `packages/shared/app/modules/musicList/localListProvider.ts`
- Modify: `packages/shared/app/modules/musicList/event.ts`

- [ ] **Step 1: `createLocalMusicInfo` 用 sha1 作 id**（`utilService/shared/music.ts`）

文件顶部加：
```ts
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
```
加函数：
```ts
const hashMusicFile = (filePath: string): Promise<string | null> =>
  new Promise((resolve) => {
    try {
      const hash = createHash('sha1')
      const stream = createReadStream(filePath)
      stream.on('data', (chunk) => hash.update(chunk))
      stream.on('error', () => resolve(null))
      stream.on('end', () => resolve(hash.digest('hex')))
    } catch {
      resolve(null)
    }
  })
```
`createLocalMusicInfo` 里 `buildFileMetadata` 之后：
```ts
  const fileHash = await hashMusicFile(path)
  if (!fileHash) return null
```
返回对象改 `id: fileHash`，meta 里 `musicId: fileHash`（`filePath: path` 不变）。

- [ ] **Step 2: `localListProvider.ts` 对账改按 `meta.filePath`**

1. `handleReadyWatcher`（161-196 原逻辑）改为：
```ts
const handleReadyWatcher = async (listId: string, files: string[], parseMetadata: boolean) => {
  const musics = (await workers.dbService.getListMusics(listId)) as AnyListen.Music.MusicInfoLocal[]
  const remoteFilePaths = new Set(files)
  const newFilePaths: string[] = []
  const removedMusicIds: string[] = []
  const localFilePaths = new Set<string>()
  const deviceId = getDeviceId()
  for (const music of musics) {
    if (music.meta.deviceId !== deviceId || !music.meta.filePath || !remoteFilePaths.has(music.meta.filePath)) {
      removedMusicIds.add(music.id)
      continue
    }
    localFilePaths.add(music.meta.filePath)
  }
  for (const filePath of remoteFilePaths) {
    if (!localFilePaths.has(filePath)) newFilePaths.push(filePath)
  }
  if (removedMusicIds.size) {
    await sendMusicListAction({ action: 'list_music_remove', data: { listId, ids: Array.from(removedMusicIds), sync: true } })
  }
  if (newFilePaths.length) await handleAddMusics(listId, newFilePaths, parseMetadata)
  if (parseMetadata) {
    const unparsedMusics = musics.filter((m) => m.meta.unparsed)
    if (!unparsedMusics.length) return
    await handleMusicsParse(listId, unparsedMusics)
  }
}
```
2. `handleMusicAdd`：`const filePaths = new Set(musics.map((m) => (m as AnyListen.Music.MusicInfoLocal).meta?.filePath).filter(Boolean))` → `newPaths = paths.filter((p) => !filePaths.has(p))`。
3. `handleMusicRemove`：`if (!paths.includes((music as AnyListen.Music.MusicInfoLocal).meta.filePath)) continue`。
4. `handleMusicChanged` 重写（内容变化 → id 可能变）：
```ts
const handleMusicChanged = async (listId: string, paths: string[]) => {
  const musics = (await workers.dbService.getListMusics(listId)) as AnyListen.Music.MusicInfoLocal[]
  const deviceId = getDeviceId()
  for (const path of paths) {
    const old = musics.find((m) => m.meta.filePath === path && m.meta.deviceId === deviceId)
    if (!old) continue
    const [info] = await workers.utilService.createLocalMusicInfos([path], deviceId, true)
    if (!info) continue
    if (info.id === old.id) {
      await sendMusicListAction({ action: 'list_music_update', data: [{ id: listId, musicInfo: info }] })
    } else {
      await sendMusicListAction({ action: 'list_music_remove', data: { listId, ids: [old.id], sync: true } })
      await sendMusicListAction({
        action: 'list_music_add',
        data: { addMusicLocationType: 'bottom', id: listId, musicInfos: [info] },
      })
    }
  }
}
```
（`handleChangeMusics` 不再被引用则删除。）

- [ ] **Step 3: `loveSyncMerge` 跨端本地歌解析**（`musicList/event.ts`）

`loveSyncMerge` 内、循环 ops 之前加解析逻辑；在 `op.op === 'add' && op.music` 时对 music 做解析：
```ts
    let myLocalMap: Map<string, AnyListen.Music.MusicInfo> | null = null
    const resolveMusic = async (music: AnyListen.Music.MusicInfo) => {
      if (!music.isLocal || music.meta.deviceId === getDeviceId()) return music
      if (!myLocalMap) {
        myLocalMap = new Map()
        const deviceId = getDeviceId()
        const lists = await dbService.getAllUserLists()
        for (const list of lists.userList) {
          if (list.type !== 'local' || list.meta.deviceId !== deviceId) continue
          for (const m of await dbService.getListMusics(list.id)) myLocalMap.set(m.id, m)
        }
      }
      return myLocalMap.get(music.id) ?? music
    }
```
（`event.ts` 里已有的 import：`getDeviceId` 若无则加 `import { getDeviceId } from '../../common/deviceId'`；`dbService` 变量若事件内用的是别的名字按现状调整。）
然后 `if (op.op === 'add' && op.music) { seen.add(op.id); if (!workMap.has(op.id)) workMap.set(op.id, await resolveMusic(op.music)) }`。
（`toPublish` 里本地歌曲也可能带本机 deviceId——发布原样即可。）

---

### Task 3: 一次性迁移 `localIdMigration.ts` + 挂载

**Files:**
- Create: `packages/shared/app/modules/worker/dbService/localIdMigration.ts`
- Modify: `packages/shared/app/modules/worker/dbService/index.ts`

- [ ] **Step 1: 新文件**（路径相对 import 以编译为准；下述从 `dbService/` 出发：common 在 `../../../common/`）

```ts
import crypto from 'node:crypto'
import fs from 'node:fs'

import { LIST_IDS } from '@any-listen/common/constants'

import { getDeviceId } from '../../../common/deviceId'
import { appendSyncOps } from '../../../common/syncFiles'
import { dbPrepare } from './db'

const MIGRATION_KEY = 'local_id_migration_v1'

interface LocalRow {
  id: string
  list_id: string
  name: string
  singer: string
  interval: string | null
  meta: string
}

const hashFile = (filePath: string): string | null => {
  try {
    return crypto.createHash('sha1').update(fs.readFileSync(filePath)).digest('hex')
  } catch {
    return null
  }
}

const readRatingMap = (): Record<string, number> => {
  const result = dbPrepare<[], { field_value: string }>(
    `SELECT "field_value" FROM "main"."metadata" WHERE "field_name"='music_ratings'`
  ).get()
  if (!result?.field_value) return {}
  try {
    return JSON.parse(result.field_value) as Record<string, number>
  } catch {
    return {}
  }
}

const writeRatingMap = (map: Record<string, number>) => {
  dbPrepare<string>(
    `INSERT INTO "main"."metadata" ("field_name", "field_value") VALUES ('music_ratings', ?)`
  ).run(JSON.stringify(map))
}

export const migrateLocalMusicIdToHash = async (): Promise<void> => {
  const marker = dbPrepare<[], { field_value: string }>(
    `SELECT "field_value" FROM "main"."metadata" WHERE "field_name"=?`
  ).get(MIGRATION_KEY)
  if (marker) return
  let deviceId: string
  try {
    deviceId = getDeviceId()
  } catch {
    return
  }
  const rows = dbPrepare<[], LocalRow>(
    `SELECT "id", "list_id", "name", "singer", "interval", "meta" FROM "main"."my_list_music_info" WHERE "is_local"=1`
  ).all()
  const idMap = new Map<string, string>()
  const newMetaRaw = new Map<string, string>()
  for (const row of rows) {
    if (idMap.has(row.id)) continue
    let meta: { deviceId?: string; filePath?: string; musicId?: string } | null = null
    try {
      meta = JSON.parse(row.meta) as typeof meta
    } catch {}
    if (!meta || meta.deviceId !== deviceId || !meta.filePath) continue
    if (row.id !== meta.filePath) continue
    if (!fs.existsSync(meta.filePath)) continue
    const newId = hashFile(meta.filePath)
    if (!newId) continue
    idMap.set(row.id, newId)
    newMetaRaw.set(row.id, JSON.stringify({ ...meta, musicId: newId }))
  }
  if (!idMap.size) {
    dbPrepare<string>(`INSERT OR REPLACE INTO "main"."metadata" ("field_name", "field_value") VALUES (?, ?)`).run(MIGRATION_KEY, '1')
    return
  }
  for (const row of rows) {
    const newId = idMap.get(row.id)
    if (!newId) continue
    dbPrepare<string, [string, string, string, string]>(
      `UPDATE "main"."my_list_music_info" SET "id"=?, "meta"=? WHERE "id"=? AND "list_id"=?`
    ).run(newId, newMetaRaw.get(row.id)!, row.id, row.list_id)
  }
  for (const [oldId, newId] of idMap) {
    dbPrepare<[string, string]>(`UPDATE "main"."my_list_music_info_order" SET "music_id"=? WHERE "music_id"=?`).run(newId, oldId)
    try {
      dbPrepare<[string, string]>(`UPDATE "main"."lyric" SET "id"=? WHERE "id"=?`).run(newId, oldId)
    } catch {}
    try {
      dbPrepare<[string, string]>(`UPDATE "main"."music_info_other_source" SET "id"=? WHERE "id"=?`).run(newId, oldId)
    } catch {}
  }
  try {
    dbPrepare(`DELETE FROM "main"."play_list_music_info"`).run()
  } catch {}
  // 评分 map + 同步日志补偿
  const ratings = readRatingMap()
  const ratingOps: Array<{ t: number; id: string; r: number }> = []
  let ratingsChanged = false
  for (const [oldId, newId] of idMap) {
    if (!(oldId in ratings)) continue
    const r = ratings[oldId]
    delete ratings[oldId]
    ratings[newId] = r
    ratingsChanged = true
    const t = Date.now()
    ratingOps.push({ t, id: oldId, r: 0 }, { t, id: newId, r })
  }
  if (ratingsChanged) {
    writeRatingMap(ratings)
    appendSyncOps('ratings', ratingOps)
  }
  // love 列表同步日志补偿
  const loveOps: object[] = []
  const loveOldIds = new Set(rows.filter((row) => row.list_id === LIST_IDS.LOVE).map((row) => row.id))
  for (const row of rows) {
    if (row.list_id !== LIST_IDS.LOVE) continue
    const newId = idMap.get(row.id)
    if (!newId) continue
    let metaObj: Record<string, unknown> = {}
    try {
      metaObj = JSON.parse(newMetaRaw.get(row.id)!) as Record<string, unknown>
    } catch {}
    const t = Date.now()
    loveOps.push({ t, op: 'remove', id: row.id })
    loveOps.push({
      t,
      op: 'add',
      id: newId,
      music: { id: newId, name: row.name, singer: row.singer, isLocal: true, interval: row.interval ?? undefined, meta: metaObj },
    })
  }
  if (loveOps.length) appendSyncOps('love', loveOps)
  dbPrepare<string>(`INSERT OR REPLACE INTO "main"."metadata" ("field_name", "field_value") VALUES (?, ?)`).run(MIGRATION_KEY, '1')
}
```
（注：`loveOldIds` 若最终无用可删；`dbPrepare` 的泛型参数按 `db.ts` 实际签名调整——参考 ratings.ts 用法 `dbPrepare<[], {...}>(...).get()` 与 `.run(...)` 的参数形式。）

- [ ] **Step 2: 挂载到 `dbService/index.ts` 的 `common.init`**

```ts
import { migrateLocalMusicIdToHash } from './localIdMigration'
...
  init: async (...args: Parameters<typeof init>) => {
    const res = await init(...args)
    if (res !== null) {
      try {
        migrateDownloadedSongsFromDB()
      } catch (err) { ... }
      try {
        await migrateLocalMusicIdToHash()
      } catch (err) {
        console.error('[localIdMigration] migrate failed:', err)
      }
    }
    return res
  },
```

---

### Task 4: 传输部署（Mac）+ 建 VPS 目录

- [ ] **Step 1: Mac 准备共享目录并把旧同步文件搬进去**
```bash
mkdir -p ~/any-listen-sync
cp -n ~/.any-listen-*-sync.jsonl ~/any-listen-sync/ 2>/dev/null
ssh folo 'mkdir -p /root/any-listen-sync'
```
- [ ] **Step 2: 同步脚本 `~/.local/bin/any-listen-sync.sh`**
```zsh
#!/bin/zsh
rsync -a folo:/root/any-listen-sync/ "$HOME/any-listen-sync/" || true
rsync -a "$HOME/any-listen-sync/" folo:/root/any-listen-sync/ || true
```
`chmod +x ~/.local/bin/any-listen-sync.sh`
- [ ] **Step 3: LaunchAgent** `~/Library/LaunchAgents/com.xzkuku.any-listen-sync.plist`（StartInterval 60、RunAtLoad、日志 /tmp/any-listen-sync.log），`launchctl bootstrap gui/$(id -u) <plist>`（已存在先 bootout 再 bootstrap）。

---

### Task 5: 构建、重启、迁移校验、e2e、rsync 验证、提交

- [ ] **Step 1: 构建 + 重启**（见上）。
- [ ] **Step 2: 迁移校验**（sqlite3）：
  - `sqlite3 <db> "select count(*), sum(case when length(id)=40 and id glob '[0-9a-f]*' then 1 else 0 end) from my_list_music_info where is_local=1"`
    → 本地歌全部 40 位 hex（app 升级后首次启动触发迁移——注意迁移在 dbService init 里跑；重启 web-server 后生效）。
  - `sqlite3 <db> "select field_value from metadata where field_name='local_id_migration_v1'"` → `1`
  - `sqlite3 <db> "select field_value from metadata where field_name='music_ratings'"` → key 都是 hex（若有评分）。
  - 抽查一个 id 与 `shasum` 输出一致：`shasum <filePath>`（sha1: `shasum` 默认就是 sha1 ✓）。
- [ ] **Step 3: 同步目录/合并读取 e2e** `/tmp/test-web-m101-cross-sync.mjs`：
  - 登录后看 `~/any-listen-sync/` 与 home 旧文件存在；
  - 往 `~/any-listen-sync/.any-listen-ratings-sync.peer.jsonl` 写 `{"t":<now>,"id":"<某在线歌id>","r":5}` → 页面刷新 → 该歌评分 5（找一首歌的 rating UI 或在 DB 读 `music_ratings` 里有该 id 且=5）；**测完删除 peer 文件并删除/恢复评分**（再写一条 r=0 op 或直接删 peer 文件后同步 DB 恢复）；
  - 伪造 love add（用一首 playMusicInfo 在线歌的 music 对象 + 换 id 前缀 new id）测试合并读取 —— 或更简单地伪造一个 `{"t":...,"op":"add","id":"peer_test_id","music":{...在线歌完整music...}}` 刷新后「手机收藏」出现 → 再写 remove op 并刷回；
  - watcher：`cp` 曲库目录里任意一首歌到 `副本测试.mp3` → 等几秒 → 本地列表条数 +1 且 DB 里该行 id=shasum；删除副本 → 列表恢复；
  - 冒烟：能播放本地歌曲（点一首本地歌）、收藏/评分/电台页正常。
- [ ] **Step 4: 跑一次同步脚本** `~/.local/bin/any-listen-sync.sh` → `ssh folo 'ls -la /root/any-listen-sync/'` 应能看到文件。
- [ ] **Step 5: 提交**（只 add 以下文件）
```bash
cd /Users/xzkuku/any-listen
git add packages/shared/app/common/syncFiles.ts \
  packages/shared/app/modules/worker/dbService/modules/metadata/ratings.ts \
  packages/shared/app/modules/musicList/loveSync.ts \
  packages/shared/app/modules/worker/dbService/modules/play_count/sync.ts \
  packages/shared/app/modules/worker/dbService/modules/dislike_list/sync.ts \
  packages/shared/app/modules/radioSoftSignals/index.ts \
  packages/shared/app/modules/downloadedSongs/index.ts \
  packages/shared/app/modules/worker/utilService/shared/music.ts \
  packages/shared/app/modules/musicList/localListProvider.ts \
  packages/shared/app/modules/musicList/event.ts \
  packages/shared/app/modules/worker/dbService/localIdMigration.ts \
  packages/shared/app/modules/worker/dbService/index.ts
git commit -m "feat(sync): 跨机共享同步目录 + 本地歌内容哈希 id 与迁移"
```
