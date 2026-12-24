<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import Checkbox from '@/components/base/Checkbox.svelte'
  import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let songs = $state.raw<AnyListen.Music.MusicInfoOnline[]>([])
  let checked = $state<Record<string, boolean>>({})
  let promise: [(songs: AnyListen.Music.MusicInfoOnline[]) => void, (error: Error) => void] | null = null

  const selectedSongs = $derived(songs.filter((song) => checked[song.id]))
  const selectedCount = $derived(selectedSongs.length)
  const allChecked = $derived(songs.length > 0 && selectedCount === songs.length)

  const toggle = (id: string, value: boolean) => {
    checked = { ...checked, [id]: value }
  }
  const selectAll = (value: boolean) => {
    const next: Record<string, boolean> = {}
    for (const song of songs) next[song.id] = value
    checked = next
  }

  const handleConfirm = () => {
    if (!selectedCount) return
    const result = selectedSongs
    visible = false
    promise?.[0](result)
  }
  const handleCancel = () => {
    visible = false
    promise?.[1](new Error(CANCELED_ERROR_MSG))
  }

  export const show = (list: AnyListen.Music.MusicInfoOnline[]) => {
    songs = list
    const initial: Record<string, boolean> = {}
    for (const song of list) initial[song.id] = true
    checked = initial
    visible = true
    return new Promise<AnyListen.Music.MusicInfoOnline[]>((resolve, reject) => {
      promise = [resolve, reject]
    })
  }
</script>

<Modal
  bind:visible
  teleport="#root"
  width="560px"
  maxwidth="94vw"
  maxheight="86%"
  bgclose
  title={`批量下载 · 选择歌曲（${songs.length} 首）`}
  {onafterleave}
  onclose={handleCancel}
>
  <div class="main">
    <div class="pick-row">
      <span class="pick-count">已选 {selectedCount} / {songs.length} 首</span>
      <span class="pick-actions">
        <button type="button" class="link-btn" onclick={() => selectAll(!allChecked)}>{allChecked ? '全不选' : '全选'}</button>
      </span>
    </div>
    <div class="scroll song-list" {@attach verticalScrollbar({ offset: '0', autoHide: false })}>
      {#each songs as song, i (song.id)}
        <div class="song-row">
          <Checkbox
            id={`love-pick-${i}`}
            checked={!!checked[song.id]}
            arialabel={song.name}
            onchange={(value) => toggle(song.id, value)}
          />
          <span class="song-name">{song.name}<span class="song-singer"> · {song.singer}</span></span>
          {#if song.interval}
            <span class="song-interval">{song.interval}</span>
          {/if}
        </div>
      {/each}
    </div>
  </div>
  <div class="footer">
    <Btn onclick={handleCancel}>取消</Btn>
    <Btn disabled={!selectedCount} onclick={handleConfirm}>下一步（{selectedCount} 首）</Btn>
  </div>
</Modal>

<style lang="less">
  .main {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 8px;
    min-height: 0;
    padding: 10px 15px 0;
  }
  .pick-row {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--color-border);
  }
  .pick-count {
    font-size: 12px;
    color: var(--color-font-label);
  }
  .link-btn {
    padding: 0;
    font-size: 12px;
    color: var(--color-primary);
    cursor: pointer;
    background: none;
    border: none;
  }
  .song-list {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 2px;
    min-height: 120px;
    max-height: 50vh;
    padding-bottom: 4px;
    overflow-y: auto;
  }
  .song-row {
    display: flex;
    flex: none;
    gap: 10px;
    align-items: center;
    padding: 4px 2px;
    font-size: 13px;
  }
  .song-name {
    flex: auto;
    min-width: 0;
    overflow: hidden;
    color: var(--color-font);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .song-singer {
    font-size: 12px;
    color: var(--color-font-label);
  }
  .song-interval {
    flex: none;
    font-size: 12px;
    color: var(--color-font-label);
  }
  .footer {
    display: flex;
    flex: none;
    gap: 10px;
    justify-content: flex-end;
    padding: 12px 15px 15px;
  }
</style>
