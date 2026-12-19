<script lang="ts">
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import MusicHeartBtn from '@/components/common/MusicHeartBtn.svelte'
  import VolumeBtn from '@/components/common/VolumeBtn.svelte'
  import Menu, { type MenuList, type Position } from '@/components/base/Menu.svelte'
  import { showNotify } from '@/components/apis/notify'
  import { lyricLines } from '@/modules/lyric/reactive.svelte'
  import { seekTo, skipNext } from '@/modules/player/actions'
  import { musicInfo, playMusicInfo, progress } from '@/modules/player/reactive.svelte'
  import { playerState } from '@/modules/player/store/state'
  import {
    closeRadioPage,
    closeSeedPage,
    dislikeRadioMusic,
    exitRadio,
    setRadioMode,
    startHeartbeatRadio,
    startRadio,
    undoDislike,
  } from '@/modules/radio/actions'
  import { radioState, type RadioDislikeReason, type RadioLastDislike } from '@/modules/radio/state.svelte'
  import { t } from '@/plugins/i18n'

  let undoInfo = $state<RadioLastDislike | null>(null)
  let undoTimer: ReturnType<typeof setTimeout> | null = null

  let dislikeMenuVisible = $state(false)
  let dislikeMenuLocation = $state<Position>({ x: 0, y: 0 })
  let dislikeBtn = $state<HTMLButtonElement | null>(null)

  const dislikeMenus = $derived<MenuList<RadioDislikeReason>>([
    { action: 'song', label: $t('radio__dislike_song') },
    { action: 'singer', label: $t('radio__dislike_singer') },
    { action: 'version', label: $t('radio__dislike_version') },
  ])

  const undoText = $derived.by(() => {
    if (!undoInfo) return ''
    switch (undoInfo.kind) {
      case 'singer':
        return $t('radio__soft_singer_tip', { singer: undoInfo.singer })
      case 'version':
        return $t('radio__soft_version_tip', { name: undoInfo.name })
      default:
        return $t('radio__soft_song_tip', { name: undoInfo.name })
    }
  })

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

  const lyricContext = $derived.by(() => {
    const lines = $lyricLines
    if (!lines.length) return []
    // 用播放进度直接定位当前歌词句，避免依赖歌词库定时器（锁屏/后台或刚切歌时会丢行）
    const nowMs = $progress.nowPlayTime * 1000
    let idx = -1
    for (let i = 0; i < lines.length; i++) {
      const time = lines[i]?.time ?? 0
      if (time <= nowMs) idx = i
      else break
    }
    if (idx < 0) idx = 0
    const result: Array<{
      key: string
      text: string
      pos: 'far-prev' | 'prev' | 'current' | 'next' | 'far-next'
    }> = []
    for (let i = Math.max(0, idx - 3); i <= Math.min(lines.length - 1, idx + 3); i++) {
      const line = lines[i]
      if (!line?.text) continue
      const distance = i - idx
      const pos =
        distance === 0
          ? 'current'
          : distance === -1
            ? 'prev'
            : distance === 1
              ? 'next'
              : distance < 0
                ? 'far-prev'
                : 'far-next'
      result.push({ key: String(i), text: line.text, pos })
    }
    return result
  })

  const forward20 = () => {
    const { nowPlayTime, maxPlayTime } = playerState.progress
    seekTo(maxPlayTime ? Math.min(nowPlayTime + 20, maxPlayTime) : nowPlayTime + 20)
  }

  const handleShowDislikeMenu = (event: MouseEvent) => {
    event.stopPropagation()
    if (!dislikeBtn) return
    const rect = dislikeBtn.getBoundingClientRect()
    const menuHeight = 3 * 34 + 10
    dislikeMenuLocation = {
      x: Math.max(6, Math.min(rect.left - 30, window.innerWidth - 236)),
      y: Math.max(6, rect.top - menuHeight - 12),
    }
    dislikeMenuVisible = true
  }

  const handleDislike = async (reason: RadioDislikeReason) => {
    dislikeMenuVisible = false
    const res = await dislikeRadioMusic(reason)
    if (!res) return
    undoInfo = res
    if (undoTimer) clearTimeout(undoTimer)
    undoTimer = setTimeout(() => {
      undoInfo = null
      undoTimer = null
    }, 8000)
  }

  const handleUndo = async () => {
    const ok = await undoDislike()
    if (!ok) return
    undoInfo = null
    if (undoTimer) {
      clearTimeout(undoTimer)
      undoTimer = null
    }
    showNotify($t('radio__undo_done'), 3)
  }

  const handleSeedCurrent = () => {
    const info = $playMusicInfo?.musicInfo
    if (!info) return
    void startRadio(info)
  }

  // 点击整块区域（含下方“收藏”文字）都能触发收藏按钮
  const handleHeartAreaClick = (event: MouseEvent) => {
    if ((event.target as HTMLElement | null)?.closest('button')) return
    ;(event.currentTarget as HTMLElement | null)?.querySelector('button')?.click()
  }
</script>

{#if radioState.open}
  <div class="radio-page" class:seed-page={radioState.seedOpen}>
    <div class="topbar">
      <button
        type="button"
        class="back-btn"
        aria-label={radioState.seedOpen ? $t('radio__back_to_radio') : $t('btn_back')}
        onclick={() => {
          if (radioState.seedOpen) closeSeedPage()
          else closeRadioPage()
        }}
      >
        <SvgIcon name="back" />
      </button>
      {#if radioState.seedOpen}
        <div class="seed-header">
          <span class="seed-title">{$t('radio__seed_page_title')}</span>
          {#if radioState.seedName}
            <span class="seed-anchor">《{radioState.seedName}》</span>
          {/if}
        </div>
      {:else}
        <div class="mode-switch" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={radioState.mode === 'personal'}
            class="mode-btn"
            class:active={radioState.mode === 'personal'}
            onclick={() => void setRadioMode('personal')}
          >
            {$t('radio__mode_personal')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={radioState.mode === 'random'}
            class="mode-btn"
            class:active={radioState.mode === 'random'}
            onclick={() => void setRadioMode('random')}
          >
            {$t('radio__mode_random')}
          </button>
        </div>
      {/if}
      <button type="button" class="exit-btn" onclick={exitRadio}>{$t('radio__exit')}</button>
    </div>
    <div class="content">
      <div class="col-left">
        <div class="cover">
          <Image src={$musicInfo.pic} />
        </div>
        <div class="info">
          <p class="name">{$musicInfo.name}</p>
          <p class="singer">{$musicInfo.singer}</p>
          <p class="time">{$progress.nowPlayTimeStr} / {$progress.maxPlayTimeStr}</p>
          {#if reasonText}
            <p class="reason">{reasonText}</p>
          {/if}
        </div>
      </div>
      <div class="col-right">
        <div class="lyric-box" aria-hidden="true">
          {#each lyricContext as line (line.key)}
            <p class="lyric-line {line.pos}">{line.text}</p>
          {/each}
        </div>
        <div class="actions">
          <button
            type="button"
            class="act-btn"
            bind:this={dislikeBtn}
            aria-label={$t('radio__dislike')}
            aria-haspopup="menu"
            onclick={handleShowDislikeMenu}
          >
            <span class="icon"><SvgIcon name="thumb-down" /></span>
            <span class="label">{$t('radio__dislike')}</span>
          </button>
          <div class="act-btn heart-btn" onclick={handleHeartAreaClick}>
            <MusicHeartBtn musicinfo={$playMusicInfo?.musicInfo} />
            <span class="label">{$t('music_love')}</span>
          </div>
          <button type="button" class="act-btn" aria-label={$t('radio__forward_20')} onclick={forward20}>
            <span class="icon"><SvgIcon name="forward" /></span>
            <span class="label">{$t('radio__forward_20')}</span>
          </button>
          <button type="button" class="act-btn" aria-label={$t('radio__next')} onclick={() => void skipNext()}>
            <span class="icon"><SvgIcon name="skip-next" /></span>
            <span class="label">{$t('radio__next')}</span>
          </button>
          <div class="act-btn volume-btn">
            <VolumeBtn />
            <span class="label">{$t('radio__volume')}</span>
          </div>
        </div>
        <p class="hint">
          {radioState.mode === 'personal' ? $t('radio__hint_personal') : $t('radio__hint_random')}
        </p>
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
        {#if radioState.seedName && !radioState.seedOpen}
          <p class="seed-tip">{$t('radio__seed_tip', { name: radioState.seedName })}</p>
        {/if}
      </div>
    </div>
    {#if undoInfo}
      <div class="undo-bar" role="status">
        <span class="undo-text">{undoText}</span>
        <button type="button" class="undo-btn" onclick={() => void handleUndo()}>{$t('radio__undo')}</button>
      </div>
    {/if}
  </div>
  <Menu
    bind:visible={dislikeMenuVisible}
    location={dislikeMenuLocation}
    menus={dislikeMenus}
    onclick={(item) => void handleDislike(item.action)}
  />
{/if}

<style lang="less">
  .radio-page {
    position: absolute;
    inset: 0;
    z-index: 9;
    display: flex;
    flex-flow: column nowrap;
    color: var(--color-font);
    background-color: var(--color-content-background);
  }

  .topbar {
    display: grid;
    flex: none;
    grid-template-columns: 1fr auto 1fr;
    gap: 8px;
    align-items: center;
    padding: calc(10px + env(safe-area-inset-top, 0px)) 12px 6px;
  }

  .back-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    padding: 0;
    font-size: 20px;
    color: var(--color-font);
    cursor: pointer;
    background: transparent;
    border: none;
    border-radius: 50%;
    justify-self: start;
    &:active {
      background-color: var(--color-primary-background-hover);
    }
  }

  .exit-btn {
    padding: 6px 8px;
    font-size: 13px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
    justify-self: end;
    &:active {
      color: var(--color-font);
    }
  }

  .seed-header {
    display: flex;
    flex-flow: column nowrap;
    gap: 1px;
    align-items: center;
    min-width: 0;
    text-align: center;
  }
  .seed-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--color-primary);
  }
  .seed-anchor {
    max-width: 56vw;
    overflow: hidden;
    font-size: 11px;
    color: var(--color-font-label);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mode-switch {
    display: flex;
    gap: 2px;
    padding: 3px;
    background-color: var(--color-primary-light-300-alpha-700);
    border-radius: 999px;
  }
  .mode-btn {
    padding: 6px 14px;
    font-size: 13px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
    border-radius: 999px;
    transition: @transition-fast;
    transition-property: background-color, color;

    &.active {
      font-weight: 600;
      color: var(--color-primary);
      background-color: var(--color-content-background);
      box-shadow: 0 1px 3px rgb(0 0 0 / 12%);
    }
  }

  .content {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    align-items: center;
    justify-content: flex-start;
    min-height: 0;
    padding: 30px 20px calc(18px + env(safe-area-inset-bottom, 0px));
  }

  .col-left,
  .col-right {
    display: contents;
  }

  .cover {
    width: min(54vw, 220px);
    aspect-ratio: 1 / 1;
    margin-bottom: 12px;
    overflow: hidden;
    border-radius: 14px;
    box-shadow: 0 10px 30px rgb(0 0 0 / 18%);

    :global(.pic) {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: 14px;
    }
  }

  .info {
    max-width: 100%;
    text-align: center;
    .name {
      font-size: 18px;
      font-weight: 600;
      line-height: 1.3;
      overflow-wrap: break-word;
    }
    .singer {
      margin-top: 3px;
      font-size: 12px;
      color: var(--color-font-label);
    }
    .time {
      margin-top: 2px;
      font-size: 11px;
      color: var(--color-font-label);
      font-variant-numeric: tabular-nums;
      opacity: 0.85;
    }
    .reason {
      margin-top: 3px;
      font-size: 11px;
      line-height: 1.4;
      color: var(--color-font-label);
      opacity: 0.85;
    }
  }

  .lyric-box {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 9px;
    align-items: center;
    justify-content: center;
    width: min(100%, 420px);
    min-height: 160px;
    padding: 6px 0;
    margin: 4px 0 2px;
    overflow: hidden;
  }
  .lyric-line {
    max-width: 100%;
    overflow: hidden;
    font-size: 14px;
    line-height: 1.4;
    color: var(--color-font-label);
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0.72;
    transition:
      color 0.2s ease,
      opacity 0.2s ease;
    &.current {
      display: -webkit-box;
      font-size: 19px;
      font-weight: 600;
      line-height: 1.4;
      color: var(--color-primary);
      white-space: normal;
      opacity: 1;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }
    &.far-prev,
    &.far-next {
      font-size: 12px;
      opacity: 0.42;
    }
  }

  .actions {
    display: grid;
    flex: none;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    align-items: start;
    justify-items: center;
    width: min(100%, 340px);
    margin-top: 10px;
  }
  .act-btn {
    display: flex;
    flex-flow: column nowrap;
    gap: 5px;
    align-items: center;
    justify-content: flex-start;
    min-width: 0;
    padding: 0;
    color: var(--color-font);
    cursor: pointer;
    background: transparent;
    border: none;

    .icon {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 46px;
      font-size: 24px;
    }
    .label {
      font-size: 12px;
      line-height: 1.2;
      color: var(--color-font-label);
      white-space: nowrap;
    }
    &:active {
      opacity: 0.65;
    }
  }
  .volume-btn {
    display: none;
  }
  .play-btn .icon {
    font-size: 44px;
  }

  .heart-btn {
    :global(.btn) {
      --size: 46px;
      width: 46px;
      height: 46px;
      padding: 6px;
      color: var(--color-font);
    }
  }

  .hint {
    max-width: 80%;
    margin-top: 14px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--color-font-label);
    text-align: center;
  }

  .seed-row {
    display: flex;
    gap: 10px;
    justify-content: center;
    margin-top: 12px;
  }

  @media (max-width: 900px) and (max-height: 720px) {
    .content {
      padding-top: 12px;
    }
    .cover {
      width: min(42vw, 168px);
      margin-bottom: 8px;
    }
    .info .name {
      font-size: 16px;
    }
    .lyric-box {
      gap: 4px;
      min-height: 108px;
      margin: 2px 0 2px;
    }
    .lyric-line {
      font-size: 12px;
      &.current {
        font-size: 16px;
      }
      &.far-prev,
      &.far-next {
        display: none;
      }
    }
    .actions {
      margin-top: 8px;
    }
    .act-btn .icon {
      height: 40px;
      font-size: 21px;
    }
    .play-btn .icon {
      font-size: 38px;
    }
    .heart-btn :global(.btn) {
      --size: 40px;
      width: 40px;
      height: 40px;
      padding: 5px;
    }
    .hint {
      margin-top: 10px;
    }
    .seed-row {
      margin-top: 8px;
    }
  }
  .seed-btn {
    display: flex;
    flex-flow: row nowrap;
    gap: 6px;
    align-items: center;
    padding: 7px 14px;
    font-size: 12px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary-light-300-alpha-700);
    border-radius: 999px;
    transition: @transition-fast;
    transition-property: color, border-color, opacity;
    &:hover {
      color: var(--color-font);
      border-color: var(--color-primary);
    }
    &:active {
      opacity: 0.7;
    }
  }
  .seed-tip {
    margin-top: 10px;
    font-size: 12px;
    color: var(--color-font-label);
    text-align: center;
  }

  .undo-bar {
    position: absolute;
    right: 16px;
    bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    left: 16px;
    display: flex;
    flex-flow: row nowrap;
    gap: 12px;
    align-items: center;
    justify-content: space-between;
    padding: 10px 10px 10px 16px;
    color: var(--color-font);
    background-color: var(--color-content-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: 14px;
    box-shadow: 0 8px 24px rgb(0 0 0 / 16%);
    animation: undo-slide-up 0.2s ease;
  }
  .undo-text {
    flex: auto;
    min-width: 0;
    font-size: 13px;
    line-height: 1.4;
    .mixin-ellipsis-1();
  }
  .undo-btn {
    flex: none;
    padding: 6px 16px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-primary);
    cursor: pointer;
    background-color: var(--color-primary-light-300-alpha-700);
    border: none;
    border-radius: 999px;

    &:active {
      opacity: 0.7;
    }
  }
  @keyframes undo-slide-up {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (min-width: 901px) {
    .content {
      flex-flow: row nowrap;
      gap: 0;
      column-gap: clamp(32px, 5vw, 72px);
      align-items: center;
      justify-content: center;
      padding: 12px 40px 24px;
    }
    .col-left,
    .col-right {
      display: flex;
      flex-flow: column nowrap;
      align-items: center;
      min-width: 0;
    }
    .col-left {
      flex: none;
      width: clamp(240px, 30vw, 340px);
    }
    .col-right {
      flex: 0 1 600px;
    }
    .cover {
      width: 100%;
      margin-bottom: 16px;
    }
    .info {
      .name {
        font-size: 22px;
      }
      .singer {
        margin-top: 6px;
        font-size: 14px;
      }
      .time {
        margin-top: 4px;
        font-size: 12px;
      }
      .reason {
        font-size: 12px;
      }
    }
    .lyric-box {
      width: 100%;
      min-height: clamp(200px, 30vh, 300px);
      gap: 12px;
      margin: 0;
    }
    .lyric-line {
      font-size: 16px;
      &.current {
        font-size: 24px;
      }
      &.far-prev,
      &.far-next {
        font-size: 13px;
      }
    }
    .actions {
      grid-template-columns: repeat(5, minmax(0, 1fr));
      width: min(100%, 420px);
      margin-top: 20px;
    }
    .volume-btn {
      display: flex;
      :global(.container) {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 50px;
        cursor: pointer;
      }
      :global(.icon) {
        width: 26px;
      }
    }
    .act-btn {
      .icon {
        height: 50px;
        font-size: 26px;
      }
      .label {
        font-size: 13px;
      }
    }
    .heart-btn :global(.btn) {
      --size: 50px;
      width: 50px;
      height: 50px;
      padding: 6px;
    }
    .hint {
      max-width: 90%;
      margin-top: 16px;
      font-size: 13px;
    }
    .seed-row {
      margin-top: 14px;
    }
    .undo-bar {
      left: max(16px, calc(50% - 280px));
      right: max(16px, calc(50% - 280px));
    }
  }
  @media (min-width: 901px) and (max-height: 640px) {
    .col-left {
      width: clamp(200px, 32vh, 280px);
    }
    .cover {
      margin-bottom: 10px;
    }
    .info .name {
      font-size: 18px;
    }
    .lyric-box {
      min-height: 140px;
      gap: 8px;
    }
    .lyric-line.current {
      font-size: 20px;
    }
    .actions {
      margin-top: 12px;
    }
    .hint {
      margin-top: 10px;
    }
    .seed-row {
      margin-top: 8px;
    }
  }
</style>
