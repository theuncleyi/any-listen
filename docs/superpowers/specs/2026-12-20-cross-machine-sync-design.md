# 跨机共享同步 + 本地歌内容哈希 id 设计

日期：2026-12-20
状态：已确认

## 背景与目标

web-server 计划搬到 VPS（任一设备 7×24 可用），但现在的跨端同步（收藏/评分/播放统计/不喜欢规则/电台软信号/下载列表）靠「同机 home 目录的 jsonl 共享文件」实现，Mac 桌面端与 VPS web-server 不同机就共享不了。同时本地歌 `id = 文件绝对路径`，两端路径不同 → 同一个本地文件在两台机器上 id 不同，跨端匹配不上。

目标：Mac 桌面端（Electron）和 VPS web-server 共享全部逻辑数据（含本地曲库歌曲）；本地歌 id 改为与路径无关的稳定 id（内容哈希）。

## A. 共享同步目录（6 个同步模块统一改造）

新文件 `packages/shared/app/common/syncFiles.ts`（node 侧，桌面 worker / web-server worker 共用）：

- `getSyncDir()`：`process.env.ANY_LISTEN_SYNC_DIR?.trim() || path.join(os.homedir(), 'any-listen-sync')`
- 写入 key：`os.hostname()` 清洗（非 `[a-z0-9-]` 转 `-`）。同一台机的两个运行端（桌面端/web-server）共用同一个文件（与现状一致，O_APPEND 小行写入安全）；不同机器天然不同文件。`getDeviceId()` 在 dbService worker 线程未初始化，不能用。
- `getOwnSyncFile(name)`：`<syncDir>/.any-listen-<name>-sync.<writerKey>.jsonl`（只写自己的文件，天然无写冲突）
- `readSyncOps<T extends { t?: number }>(name, validate)`：
  - 读取 syncDir 下所有匹配 `.any-listen-<name>-sync*.jsonl` 的文件（含 legacy 单文件名）+ 额外读 `os.homedir()` 的旧文件 `.any-listen-<name>-sync.jsonl`（同路径去重）；
  - 逐行 JSON.parse + validate；记录 (fileIdx, lineIdx)；
  - **全局按 `(t ?? 0, fileIdx, lineIdx)` 稳定排序**后返回（跨文件顺序正确，无 t 的旧 op 保持相对顺序排在前面）。
- `appendSyncOps(name, ops)`：确保目录存在，append 到 `getOwnSyncFile(name)`。

6 个模块改为用该 helper（名字即 `name` 参数）：
| 模块 | 文件 | name |
|---|---|---|
| 评分 | `shared/app/modules/worker/dbService/modules/metadata/ratings.ts` | `ratings` |
| 收藏 | `shared/app/modules/musicList/loveSync.ts` | `love` |
| 播放统计 | `shared/app/modules/worker/dbService/modules/play_count/sync.ts` | `playstats` |
| 不喜欢规则 | `shared/app/modules/worker/dbService/modules/dislike_list/sync.ts` | `dislike` |
| 电台软信号 | `shared/app/modules/radioSoftSignals/index.ts` | `radio-soft` |
| 下载列表 | `shared/app/modules/downloadedSongs/index.ts` | `downloads` |

细节：
- 各模块原有的 validate/聚合逻辑保留，只替换「读文件/写文件」两处；读处改用 `readSyncOps`。
- dislike / downloads 若现有 op 没带 `t`：写入时补 `t: Date.now()`（读旧数据时无 t 兼容）。
- playstats 的 `.migrated` 标记文件仍放 `os.homedir()`（每 DB 本地标记，不入共享目录）。

## B. 本地歌 id = sha1(文件内容)

- `packages/shared/app/modules/worker/utilService/shared/music.ts` `createLocalMusicInfo`：
  - 新增流式 sha1：`createReadStream` + `crypto.createHash('sha1')` → 40 位 hex；
  - `id = sha1`，`meta.musicId = sha1`；`meta.filePath` 保持绝对路径不变（播放/封面/歌词/删除全用它）；
  - 其余 meta 不变。
- `packages/shared/app/modules/musicList/localListProvider.ts` 对账改按 `meta.filePath`：
  - `handleReadyWatcher(listId, files, parseMetadata)`：以 `music.meta.filePath` 对比 watcher 给的 `files`（Set）；deviceId 不一致或 filePath 不在 files → 收集 id 移除；files 中不在现有 filePath 集合的 → `handleAddMusics`；
  - `handleMusicAdd(listId, paths, ...)`：用现有 `meta.filePath` 集合过滤出新文件路径；
  - `handleMusicRemove(listId, paths)`：按 `meta.filePath` 匹配要移除的条目；
  - `handleMusicChanged(listId, paths)`：按 filePath 找旧条目；重新 `createLocalMusicInfos([path], deviceId, true)` 得到新条目：id 相同 → `list_music_update`；id 不同（文件内容变了）→ `list_music_remove` 旧 id + 添加新条目。
- 收藏跨端解析（`packages/shared/app/modules/musicList/event.ts` `loveSyncMerge`）：
  - 处理 `op.op==='add'` 的 `op.music` 时：若 `music.isLocal && music.meta.deviceId !== 本机 deviceId` → 在本机本地列表（deviceId==本机）里按同 id 查找 → 找到则用本机的 MusicInfo 代替（本机 path/deviceId）；找不到保持原样。
  - toPublish（补齐本端独有收藏）不变。

## C. 一次性迁移（旧 id=路径 → sha1）

挂载：`packages/shared/app/modules/worker/dbService/index.ts` 的 `common.init` 里、`init` 成功返回非 null 后（与 `migrateDownloadedSongsFromDB` 同位置），新增调用（await + try/catch）。新实现放 `packages/shared/app/modules/worker/dbService/localIdMigration.ts`。

幂等标记：`metadata` 表 `field_name='local_id_migration_v1'`；有则直接返回。

流程（在本机直接操作 SQLite，`dbPrepare` 同步接口 + node fs）：
1. 收集映射 `oldId → newId`：读 `my_list_music_info WHERE is_local=1`（含 love 与所有本地列表），解析 meta JSON，筛选 `meta.deviceId === 本机` 且 `music.id === meta.filePath` 且文件存在 → `newId = sha1(file)`（同一文件只算一次）。
   （他机条目 filePath 在本机不存在，自然跳过；它们由各自的迁移 + 同步日志补偿处理。）
2. 应用：
   - `my_list_music_info`：`UPDATE SET id=newId, meta=<meta.musicId=newId 的 JSON> WHERE id=oldId AND list_id=?`（逐行）；UNIQUE(id,list_id) 冲突用 REPLACE 语义兜底；
   - `my_list_music_info_order`：`UPDATE SET music_id=newId WHERE music_id=oldId`；
   - `play_list_music_info`：清空（`DELETE FROM play_list_music_info`），避免旧 id 队列残留（播放队列重置）；
   - `lyric`：`UPDATE lyric SET id=newId WHERE id=oldId`；
   - `music_info_other_source`：`UPDATE music_info_other_source SET id=newId WHERE id=oldId`；
   - `metadata.music_ratings`（JSON map）：把所有 key 在映射里的换成 newId，写回；并向 `ratings` 同步日志 append 补偿 ops：`{t, id: oldId, r: 0}` + `{t, id: newId, r}`（若旧值存在）；
   - love 列表（`LIST_IDS.LOVE`）里的本机本地条目：换 id 后在 `love` 同步日志 append：`{t, op:'remove', id: oldId}` + `{t, op:'add', id: newId, music: <新 id 的 MusicInfo>}`（否则旧日志回放会复活旧 id 条目）。
3. 写 `local_id_migration_v1=1` 标记。
4. 失败只打日志不阻塞启动（下次启动重试，因为标记未写）。

注意：桌面端自己的 DB 下次启动也会走同一段迁移代码（代码同源）；VPS 部署时若复制的是迁移前 DB 也会自动迁移。

## D. 传输与部署

- Mac：`mkdir -p ~/any-listen-sync && cp ~/.any-listen-*-sync.jsonl ~/any-listen-sync/`（旧 ops 带进共享目录，读端兼容）。
- Mac 脚本 `~/.local/bin/any-listen-sync.sh`（chmod +x）：
  ```sh
  #!/bin/zsh
  rsync -a folo:/root/any-listen-sync/ "$HOME/any-listen-sync/" || true
  rsync -a "$HOME/any-listen-sync/" folo:/root/any-listen-sync/ || true
  ```
  （VPS 端先 `mkdir -p /root/any-listen-sync`。）
- Mac LaunchAgent `~/Library/LaunchAgents/com.xzkuku.any-listen-sync.plist`：`StartInterval=60`、RunAtLoad、StandardOut/Err 到 /tmp/any-listen-sync.log；`launchctl bootstrap gui/$UID`。
- VPS 的 web-server（以后部署时）默认就读 `/root/any-listen-sync`（默认路径 `~/any-listen-sync` 天然匹配）。
- VPS 部署时：rsync 曲库（保持相对结构）到 VPS；DB 里本地列表 meta.filePath 前缀从 `/Users/xzkuku/Movies/Music` 改为 VPS 路径（id 是哈希不用动）。

## 非目标

- 不做双向冲突合并（per-device 文件无冲突）。
- 不改在线歌曲 id、不改播放列表的 itemId 生成。
- 本次不做 VPS 实际部署（只做代码 + Mac 端传输配置）。

## 验证

- `NODE_ENV=production pnpm build:web` → 重启 9500。
- 迁移校验（sqlite3 CLI，`/usr/bin/sqlite3`）：
  - `my_list_music_info` 本地歌 id 均为 40 位 hex，且抽查 = `shasum <filePath>`；条数不变；
  - `metadata` 有 `local_id_migration_v1`；`music_ratings` 的 key 已是 hex；
  - love 列表本机本地条目 id 为 hex。
- 同步目录：`~/any-listen-sync/` 出现 `.any-listen-*-sync.<device>.jsonl`；home 旧文件保留仍可读。
- e2e（Playwright /tmp/test-web-m101-cross-sync.mjs）：
  1. 往 sync 目录写一个伪造他机文件（`.any-listen-ratings-sync.peer.jsonl` 含 `{t, id:<某个在线歌 id>, r:5}`）→ 刷新页面 → 该歌评分显示 5 星（合并读取生效）；
  2. 伪造 love add op（挖一首他机本地歌：isLocal && deviceId 不同）→ 刷新后收藏列表出现且被解析为本机条目（若 id 存在于本机曲库）；
  3. 曲库 watcher：往曲库目录复制一首新文件 → 本地列表自动加；id 为 sha1；删除文件 → 移除（按 filePath）；
  4. 原有电台/收藏/评分功能冒烟不回归。
- 跑一次 `~/.local/bin/any-listen-sync.sh`：VPS `/root/any-listen-sync/` 能看到文件（ssh folo ls）。
- 桌面端/Web 端重启后列表正常显示（本地歌可播）。
