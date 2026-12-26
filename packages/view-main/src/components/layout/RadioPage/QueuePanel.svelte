<script lang="ts">
  import { showNotify } from '@/components/apis/notify'
  import showDownloadFolderModal from '@/components/apis/downloadFolderModal'
  import showBatchDownloadModal from '@/components/apis/batchDownloadModal'
  import { getSongsToFolderDefaults, learnFromDownloadList, rememberDownloadFolders } from '@/modules/downloadPrefs'
  import { removePlayListMusic, updatePlayListMusicPos } from '@/modules/player/store/actions'
  import { downloadMusic as ipcDownloadMusic, getDownloadFolders, getDownloadList } from '@/shared/ipc/download'
  import { addUpcomingRadioSong, requestMoreRadioSongs, searchRadioAddCandidates } from '@/modules/radio/actions'
  import { getRadioPlayedTimeline, type RadioTimelineEntry } from '@/modules/radio/timeline'
  import { t } from '@/plugins/i18n'

  interface UpcomingEntry {
    item: AnyListen.Player.PlayMusicInfo
    index: number
    order: number
  }
  let { upcoming, onclose }: { upcoming: UpcomingEntry[]; onclose: () => void } = $props()

  // ---- 回放时间线 ----
  let playedVisible = $state(false)
  let playedTimeline = $state.raw<RadioTimelineEntry[]>([])
  const togglePlayed = () => {
    playedVisible = !playedVisible
    if (playedVisible) playedTimeline = getRadioPlayedTimeline()
  }

  // ---- 待播队列操作 ----
  const moveUpcoming = async (order: number, dir: 1 | -1) => {
    const target = order + dir
    if (target < 0 || target >= upcoming.length) return
    const entry = upcoming[order]
    const neighbor = upcoming[target]
    if (!entry || !neighbor) return
    await updatePlayListMusicPos({ musics: [entry.item.itemId], pos: neighbor.index })
  }
  const moveUpcomingToTop = async (order: number) => {
    if (order <= 0) return
    const entry = upcoming[order]
    const first = upcoming[0]
    if (!entry || !first) return
    await updatePlayListMusicPos({ musics: [entry.item.itemId], pos: first.index })
  }
  let dragOrder = $state<number | null>(null)
  const moveUpcomingTo = async (fromOrder: number, toOrder: number) => {
    if (fromOrder === toOrder) return
    const entry = upcoming[fromOrder]
    const target = upcoming[toOrder]
    if (!entry || !target) return
    await updatePlayListMusicPos({ musics: [entry.item.itemId], pos: target.index })
  }
  const handleQueueDrop = (toOrder: number, event: DragEvent) => {
    event.preventDefault()
    const from = dragOrder ?? Number(event.dataTransfer?.getData('text/plain'))
    dragOrder = null
    if (Number.isFinite(from) && from !== toOrder) void moveUpcomingTo(from, toOrder)
  }
  const clearUpcoming = async () => {
    if (!upcoming.length) return
    await removePlayListMusic(upcoming.map((entry) => entry.item.itemId))
  }
  const keepFirstUpcoming = async (keep = 5) => {
    if (upcoming.length <= keep) return
    await removePlayListMusic(upcoming.slice(keep).map((entry) => entry.item.itemId))
  }

  // ---- 搜索加歌 ----
  let addSearchVisible = $state(false)
  let addQuery = $state('')
  let addResults = $state<AnyListen.Music.MusicInfo[]>([])
  let addSearching = $state(false)
  let addPage = $state(1)
  let addHasMore = $state(false)
  let addLoadingMore = $state(false)
  const runAddSearch = async (page: number, append: boolean) => {
    const text = addQuery.trim()
    if (!text) return
    const results = await searchRadioAddCandidates(text, page)
    addResults = append ? [...addResults, ...results.filter((item) => !addResults.some((old) => old.id === item.id))] : results
    addPage = page
    addHasMore = results.length >= 20
  }
  const searchAddSongs = async () => {
    if (!addQuery.trim() || addSearching) return
    addSearching = true
    try {
      await runAddSearch(1, false)
    } catch {
      addResults = []
    } finally {
      addSearching = false
    }
  }
  const loadMoreAdd = async () => {
    if (addLoadingMore || !addHasMore) return
    addLoadingMore = true
    try {
      await runAddSearch(addPage + 1, true)
    } catch {
    } finally {
      addLoadingMore = false
    }
  }
  const addSongToQueue = async (song: AnyListen.Music.MusicInfo) => {
    const ok = await addUpcomingRadioSong(song)
    if (!ok) return
    addResults = addResults.filter((item) => item.id !== song.id)
    showNotify($t('radio__add_done'), 2)
  }

  // ---- 批量下载待播 ----
  let batchDownloading = $state(false)
  const downloadUpcoming = async () => {
    if (batchDownloading) return
    const songs = upcoming.map((entry) => entry.item.musicInfo).filter((m) => !m.isLocal)
    if (!songs.length) {
      showNotify($t('radio__batch_download_empty'), 2)
      return
    }
    let folderInfo: { savePath: string; folders: string[] }
    try {
      folderInfo = await getDownloadFolders()
    } catch (err) {
      showNotify($t('radio__batch_download_failed', { message: (err as Error).message }), 3)
      return
    }
    const { savePath, folders } = folderInfo
    try {
      learnFromDownloadList(savePath, await getDownloadList())
    } catch {}
    const folderBySong = new Map<string, string>()
    if (songs.length === 1) {
      const folder = await showDownloadFolderModal(folders)
      if (folder == null) return
      folderBySong.set(songs[0].id, folder)
      rememberDownloadFolders([{ musicInfo: songs[0], folder }])
    } else {
      let choices: Array<{ musicInfo: AnyListen.Music.MusicInfo; folder: string }> | null
      try {
        choices = await showBatchDownloadModal(songs, folders, getSongsToFolderDefaults(songs))
      } catch (err) {
        showNotify($t('radio__batch_download_failed', { message: (err as Error).message }), 3)
        return
      }
      if (!choices?.length) return
      rememberDownloadFolders(choices)
      for (const choice of choices) folderBySong.set(choice.musicInfo.id, choice.folder)
    }
    batchDownloading = true
    let ok = 0
    let fail = 0
    try {
      for (const song of songs) {
        try {
          await ipcDownloadMusic(song as AnyListen.Music.MusicInfoOnline, 'flac', folderBySong.get(song.id) ?? '')
          ok += 1
        } catch {
          fail += 1
        }
      }
    } finally {
      batchDownloading = false
    }
    showNotify($t('radio__batch_download_done', { ok, fail }), 3)
  }
</script>

<div class="overlay-panel queue-panel">
  <div class="panel-header">
    <span>{$t('radio__upcoming_title')}（{upcoming.length}）</span>
    <div class="panel-header-actions">
      <button type="button" class="panel-action" onclick={() => void requestMoreRadioSongs()}>多来几首</button>
      <button type="button" class="panel-action" onclick={() => (addSearchVisible = !addSearchVisible)}>
        {$t('radio__add_song')}
      </button>
      <button type="button" class="panel-action" disabled={batchDownloading} onclick={() => void downloadUpcoming()}>
        {$t('radio__batch_download')}
      </button>
      <button type="button" class="panel-action" class:active={playedVisible} onclick={togglePlayed}>已播</button>
      <button type="button" class="panel-close" onclick={onclose}>×</button>
    </div>
  </div>
  <div class="panel-body">
    {#if playedVisible}
      <div class="played-timeline">
        <div class="played-title">最近播过（{playedTimeline.length}）</div>
        {#if playedTimeline.length}
          {#each playedTimeline as entry (entry.at + entry.musicInfo.id)}
            <div class="queue-row">
              <span class="queue-name"
                >{entry.musicInfo.name}<span class="queue-singer"> · {entry.musicInfo.singer}</span></span
              >
              <button type="button" class="panel-action" onclick={() => void addSongToQueue(entry.musicInfo)}>
                加回待播
              </button>
            </div>
          {/each}
        {:else}
          <div class="played-empty">还没有电台播放记录</div>
        {/if}
      </div>
    {/if}
    {#if upcoming.length}
      <div class="queue-batch-row">
        <button type="button" class="panel-action" onclick={() => void keepFirstUpcoming(5)}>
          {$t('radio__queue_keep5')}
        </button>
        <button type="button" class="panel-action" onclick={() => void clearUpcoming()}>
          {$t('radio__queue_clear')}
        </button>
      </div>
    {/if}
    {#if addSearchVisible}
      <div class="queue-add-row">
        <input
          class="queue-add-input"
          type="search"
          placeholder={$t('radio__add_placeholder')}
          bind:value={addQuery}
          onkeydown={(event) => {
            if (event.key === 'Enter') void searchAddSongs()
          }}
        />
        <button
          type="button"
          class="panel-action"
          disabled={addSearching || !addQuery.trim()}
          onclick={() => void searchAddSongs()}
        >
          {$t('radio__add_search')}
        </button>
      </div>
      {#if addResults.length}
        <div class="queue-add-results">
          {#each addResults as song (song.id)}
            <div class="queue-row">
              <span class="queue-name">{song.name}<span class="queue-singer"> · {song.singer}</span></span>
              <button type="button" class="panel-action" onclick={() => void addSongToQueue(song)}>
                {$t('radio__add')}
              </button>
            </div>
          {/each}
          {#if addHasMore}
            <div class="queue-add-more">
              <button type="button" class="panel-action" disabled={addLoadingMore} onclick={() => void loadMoreAdd()}>
                {$t('radio__add_more')}
              </button>
            </div>
          {/if}
        </div>
      {/if}
    {/if}
    {#each upcoming as entry (entry.item.itemId)}
      <div
        class="queue-row"
        draggable="true"
        ondragstart={(event) => {
          dragOrder = entry.order
          event.dataTransfer?.setData('text/plain', String(entry.order))
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
        }}
        ondragover={(event) => event.preventDefault()}
        ondrop={(event) => handleQueueDrop(entry.order, event)}
        ondragend={() => (dragOrder = null)}
      >
        <span class="queue-name"
          >{entry.item.musicInfo.name}<span class="queue-singer"> · {entry.item.musicInfo.singer}</span></span
        >
        <span class="queue-actions">
          <button
            type="button"
            class="queue-move queue-top"
            aria-label={$t('radio__move_top')}
            disabled={entry.order === 0}
            onclick={() => void moveUpcomingToTop(entry.order)}
          >
            {$t('radio__move_top')}
          </button>
          <button
            type="button"
            class="queue-move"
            aria-label={$t('radio__move_up')}
            disabled={entry.order === 0}
            onclick={() => void moveUpcoming(entry.order, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            class="queue-move"
            aria-label={$t('radio__move_down')}
            disabled={entry.order === upcoming.length - 1}
            onclick={() => void moveUpcoming(entry.order, 1)}
          >
            ↓
          </button>
          <button
            type="button"
            class="queue-remove"
            aria-label={$t('radio__remove')}
            onclick={() => void removePlayListMusic([entry.item.itemId])}
          >
            ×
          </button>
        </span>
      </div>
    {:else}
      <p class="panel-empty">{$t('radio__upcoming_empty')}</p>
    {/each}
  </div>
</div>

<style lang="less">
  .overlay-panel {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: flex;
    flex-flow: column nowrap;
    background-color: var(--color-content-background);
  }
  .panel-header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: calc(12px + env(safe-area-inset-top, 0px)) 16px 8px;
    font-size: 15px;
    font-weight: 600;
    border-bottom: 1px solid var(--color-border);
  }
  .panel-close {
    width: 32px;
    height: 32px;
    font-size: 20px;
    color: var(--color-font);
    cursor: pointer;
    background: transparent;
    border: none;
  }
  .panel-header-actions {
    display: flex;
    flex: none;
    gap: 4px;
    align-items: center;
  }
  .panel-action {
    padding: 4px 10px;
    font-size: 12px;
    color: var(--color-primary);
    white-space: nowrap;
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary);
    border-radius: 999px;

    &:disabled {
      cursor: default;
      opacity: 0.5;
    }

    &.active {
      color: var(--color-primary);
    }
  }
  .panel-body {
    flex: auto;
    padding: 8px 16px calc(12px + env(safe-area-inset-bottom, 0px));
    overflow-y: auto;
  }
  .queue-actions {
    display: flex;
    flex: none;
    gap: 2px;
    align-items: center;
  }
  .queue-move {
    flex: none;
    width: 28px;
    height: 28px;
    font-size: 15px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;

    &:disabled {
      cursor: default;
      opacity: 0.3;
    }
  }
  .queue-move.queue-top {
    width: auto;
    padding: 0 7px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: 999px;
  }
  .queue-row {
    display: flex;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    padding: 9px 2px;
    border-bottom: 1px solid var(--color-border);
  }
  .queue-row[draggable='true'] {
    cursor: grab;
  }
  .queue-add-row {
    display: flex;
    gap: 8px;
    align-items: center;
    margin: 4px 0 10px;
  }
  .queue-add-input {
    flex: 1;
    min-width: 0;
    padding: 7px 10px;
    font-size: 13px;
    color: var(--color-font);
    background: var(--color-border);
    border: none;
    border-radius: 8px;
    outline: none;
  }
  .queue-add-results {
    margin-bottom: 10px;
    border-bottom: 1px solid var(--color-border);
  }
  .queue-add-more {
    display: flex;
    justify-content: center;
    padding: 8px 0;
  }
  .queue-batch-row {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    margin-bottom: 8px;
  }
  .queue-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .queue-singer {
    color: var(--color-font-label);
  }
  .queue-remove {
    flex: none;
    width: 28px;
    height: 28px;
    font-size: 16px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
  }
  .panel-empty {
    padding: 20px 0;
    font-size: 13px;
    color: var(--color-font-label);
    text-align: center;
  }
  .played-timeline {
    flex: none;
    padding-bottom: 8px;
    margin-bottom: 8px;
    border-bottom: 1px dashed var(--color-primary-alpha-700);
  }
  .played-title {
    padding: 2px 2px 6px;
    font-size: 12px;
    color: var(--color-primary);
  }
  .played-empty {
    padding: 8px 2px;
    font-size: 12px;
    color: var(--color-font-label);
  }
</style>
