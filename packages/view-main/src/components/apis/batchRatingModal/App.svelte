<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import Checkbox from '@/components/base/Checkbox.svelte'
  import StarRating from '@/components/common/StarRating.svelte'
  import { showNotify } from '@/components/apis/notify'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { ratingState } from '@/modules/rating/state.svelte'
  import { setRating } from '@/modules/rating/actions'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let songs = $state.raw<AnyListen.Music.MusicInfo[]>([])
  let chosenValue = $state(0)
  let checked = $state<Record<string, boolean>>({})
  let busy = $state(false)
  let resolveClose: (() => void) | null = null

  const ratingOf = (id: string) => ratingState.ratings[id] ?? 0
  const selectedIds = $derived(songs.filter((song) => checked[song.id]).map((song) => song.id))
  const selectedCount = $derived(selectedIds.length)

  const toggle = (id: string, value: boolean) => {
    checked = { ...checked, [id]: value }
  }
  const selectAll = (value: boolean) => {
    const next: Record<string, boolean> = {}
    for (const song of songs) next[song.id] = value
    checked = next
  }
  const selectUnrated = () => {
    const next: Record<string, boolean> = {}
    for (const song of songs) next[song.id] = !ratingOf(song.id)
    checked = next
  }

  const finish = () => {
    visible = false
    resolveClose?.()
    resolveClose = null
  }

  const handleConfirm = async () => {
    if (busy || !selectedCount || chosenValue <= 0) return
    busy = true
    try {
      const ids = selectedIds
      const value = chosenValue
      await Promise.all(ids.map((id) => setRating(id, value)))
      showNotify(`已为 ${ids.length} 首歌曲打 ${value} 星`, 3)
      finish()
    } finally {
      busy = false
    }
  }

  export const show = (list: AnyListen.Music.MusicInfo[]) => {
    songs = list
    chosenValue = 0
    const initial: Record<string, boolean> = {}
    // 默认只勾选还没有打分的歌曲
    for (const song of list) initial[song.id] = !ratingOf(song.id)
    checked = initial
    visible = true
    return new Promise<void>((resolve) => {
      resolveClose = resolve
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
  title="批量打分"
  {onafterleave}
  onclose={finish}
>
  <div class="main">
    <p class="desc">默认只勾选还没有打分的歌曲，可手动调整；点星星选择分数（支持半星），确认后统一应用。</p>
    <div class="rate-row">
      <span class="rate-label">打分</span>
      <StarRating value={chosenValue} onchange={(value) => (chosenValue = value)} size="28px" />
      <span class="rate-value" class:empty={chosenValue <= 0}>{chosenValue > 0 ? `${chosenValue} 星` : '点击星星选择分数'}</span>
    </div>
    <div class="pick-row">
      <span class="pick-count">已选 {selectedCount} / {songs.length} 首</span>
      <span class="pick-actions">
        <button type="button" class="link-btn" onclick={() => selectAll(true)}>全选</button>
        <button type="button" class="link-btn" onclick={selectUnrated}>仅未评分</button>
        <button type="button" class="link-btn" onclick={() => selectAll(false)}>全不选</button>
      </span>
    </div>
    <div class="scroll song-list" {@attach verticalScrollbar({ offset: '0', autoHide: false })}>
      {#each songs as song, i (song.id)}
        <div class="song-row">
          <Checkbox
            id={`batch-rate-${i}`}
            checked={!!checked[song.id]}
            arialabel={song.name}
            onchange={(value) => toggle(song.id, value)}
          />
          <span class="song-name">{song.name}<span class="song-singer"> · {song.singer}</span></span>
          <span class="song-rating">{ratingOf(song.id) ? `${ratingOf(song.id)} 星` : '未评分'}</span>
        </div>
      {/each}
    </div>
  </div>
  <div class="footer">
    <Btn onclick={finish}>取消</Btn>
    <Btn disabled={!selectedCount || chosenValue <= 0 || busy} onclick={() => void handleConfirm()}>
      确认打分（{selectedCount} 首）
    </Btn>
  </div>
</Modal>

<style lang="less">
  .main {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 10px;
    min-height: 0;
    padding: 12px 15px 0;
  }
  .desc {
    flex: none;
    margin: 0;
    font-size: 12px;
    line-height: 1.5;
    color: var(--color-font-label);
  }
  .rate-row {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
    padding: 6px 0;
  }
  .rate-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-font);
  }
  .rate-value {
    font-size: 13px;
    color: var(--color-font);
    &.empty {
      color: var(--color-font-label);
    }
  }
  .pick-row {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--color-border);
  }
  .pick-count {
    font-size: 12px;
    color: var(--color-font-label);
  }
  .pick-actions {
    display: flex;
    gap: 12px;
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
    gap: 4px;
    min-height: 120px;
    max-height: 46vh;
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
  .song-rating {
    flex: none;
    min-width: 50px;
    font-size: 12px;
    color: var(--color-font-label);
    text-align: right;
  }
  .footer {
    display: flex;
    flex: none;
    gap: 10px;
    justify-content: flex-end;
    padding: 12px 15px 15px;
  }
</style>
