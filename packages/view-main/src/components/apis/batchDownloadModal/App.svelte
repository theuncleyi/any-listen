<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'
  import type { BatchDownloadChoice } from '.'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let songs = $state.raw<AnyListen.Music.MusicInfo[]>([])
  let folders = $state.raw<string[]>([])
  let selectedFolders = $state<Record<string, string>>({})
  let bulkFolder = $state('')
  let promise: [(choices: BatchDownloadChoice[]) => void, (error: Error) => void] | null = null

  const handleConfirm = () => {
    const result: BatchDownloadChoice[] = songs.map((musicInfo) => ({
      musicInfo,
      folder: selectedFolders[musicInfo.id] ?? '',
    }))
    visible = false
    promise?.[0](result)
  }

  const handleCancel = () => {
    visible = false
    promise?.[1](new Error(CANCELED_ERROR_MSG))
  }

  const applyBulkFolder = () => {
    const next: Record<string, string> = {}
    for (const song of songs) next[song.id] = bulkFolder
    selectedFolders = next
  }

  export const show = (
    songList: AnyListen.Music.MusicInfo[],
    folderList: string[],
    defaults: Record<string, string>
  ) => {
    songs = songList
    folders = folderList
    const initial: Record<string, string> = {}
    for (const song of songList) initial[song.id] = defaults[song.id] ?? ''
    selectedFolders = initial
    bulkFolder = ''
    visible = true
    return new Promise<BatchDownloadChoice[]>((resolve, reject) => {
      promise = [resolve, reject]
    })
  }
</script>

<Modal
  bind:visible
  teleport="#root"
  width="540px"
  maxwidth="94vw"
  maxheight="84%"
  bgclose={false}
  closebtn={false}
  title={`批量下载（${songs.length} 首）`}
  onafterleave={onafterleave}
>
  <div class="main">
    <div class="bulk-row">
      <span class="bulk-label">统一文件夹</span>
      <select class="folder-select" bind:value={bulkFolder} aria-label="统一文件夹">
        <option value="">根目录</option>
        {#each folders as folder (folder)}
          <option value={folder}>{folder}</option>
        {/each}
      </select>
      <Btn min onclick={applyBulkFolder}>应用到全部</Btn>
    </div>
    <div class="song-list">
      {#each songs as song (song.id)}
        <div class="song-row">
          <div class="song-info">
            <div class="song-name">{song.name}</div>
            <div class="song-singer">{song.singer}</div>
          </div>
          <select
            class="folder-select"
            value={selectedFolders[song.id] ?? ''}
            aria-label={`${song.name} 的文件夹`}
            onchange={(event) => {
              const folder = event.currentTarget.value
              selectedFolders = { ...selectedFolders, [song.id]: folder }
            }}
          >
            <option value="">根目录</option>
            {#each folders as folder (folder)}
              <option value={folder}>{folder}</option>
            {/each}
          </select>
        </div>
      {/each}
    </div>
  </div>
  <div class="footer">
    <Btn onclick={handleCancel}>取消</Btn>
    <Btn onclick={handleConfirm}>开始下载 {songs.length} 首</Btn>
  </div>
</Modal>

<style lang="less">
  .main {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 10px;
    min-height: 0;
    padding: 15px 15px 0;
    overflow-y: auto;
  }
  .bulk-row {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: center;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--color-border);
  }
  .bulk-label {
    flex: none;
    font-size: 13px;
    color: var(--color-font-label);
  }
  .song-list {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 8px;
    min-height: 0;
    padding-bottom: 4px;
  }
  .song-row {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
  }
  .song-info {
    flex: auto;
    min-width: 0;
  }
  .song-name {
    font-size: 13px;
    color: var(--color-font);
    .mixin-ellipsis-1();
  }
  .song-singer {
    margin-top: 2px;
    font-size: 11px;
    color: var(--color-font-label);
    .mixin-ellipsis-1();
  }
  .folder-select {
    flex: none;
    width: 132px;
    min-width: 0;
    height: 32px;
    padding: 0 8px;
    font-size: 13px;
    color: var(--color-font);
    background-color: var(--color-primary-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: @radius-border;
    outline: none;
  }
  .footer {
    display: flex;
    flex: none;
    gap: 10px;
    justify-content: flex-end;
    padding: 12px 15px 15px;
  }
  @media (max-width: 900px) {
    .folder-select {
      width: 112px;
    }
  }
</style>
