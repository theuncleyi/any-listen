<script lang="ts">
  import Badge from '@/components/base/Badge.svelte'
  import Image from '@/components/base/Image.svelte'

  // import SvgIcon from '@/components/base/SvgIcon.svelte'
  import type { MouseEventHandler } from 'svelte/elements'
  import { fade } from 'svelte/transition'
  import { buildSourceLabel } from '@any-listen/common/tools'
  import { onMount, tick } from 'svelte'
  import { getMusicPicDelay } from '@/modules/player/store/actions'
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { t } from '@/plugins/i18n'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { saveMusicInfo, saveMusicCover } from '@/components/apis/musicEditModal'
  import showImagePicker from '@/components/apis/imagePickerModal'
  import StarRating from '@/components/common/StarRating.svelte'
  import MusicHeartBtn from '@/components/common/MusicHeartBtn.svelte'
  import { ratingState } from '@/modules/rating/state.svelte'
  import { setRating } from '@/modules/rating/actions'
  // console.log(querystring)
  let {
    musicinfo,
    listid,
    index,
    source,
    picStyle,
    selected,
    selectedactive,
    playing,
    active,
    favoriteColumn,
    oncontextmenu,
    onclick,
    onplay,
  }: {
    musicinfo: AnyListen.Music.MusicInfo
    listid: string
    source: AnyListen.Player.SourceType
    index: number
    picStyle: string
    playing?: boolean
    selected?: boolean
    active?: boolean
    selectedactive?: boolean
    favoriteColumn?: boolean
    oncontextmenu?: MouseEventHandler<HTMLDivElement>
    onclick: (isKey: boolean) => void
    onplay?: () => void
  } = $props()

  let sourceLabel = $derived(buildSourceLabel(musicinfo))
  let picUrl = $state<null | string>(null)
  let hovered = $state(false)
  let isShowActionBtn = useSettingValue('list.isShowActionBtn')
  // let isPlaying = $derived(isplaylist && $playInfo.index === index)
  const badgeTypes = ['primary', 'secondary', 'tertiary'] as const

  let editingName = $state(false)
  let editingSinger = $state(false)
  let nameValue = $state('')
  let singerValue = $state('')
  let nameInput: HTMLInputElement | undefined = $state()
  let singerInput: HTMLInputElement | undefined = $state()

  const isMobileView = () => window.matchMedia('(max-width: 900px)').matches

  const startEditName = (event: MouseEvent) => {
    event.stopPropagation()
    if (!musicinfo.isLocal || isMobileView()) return
    nameValue = musicinfo.name
    editingName = true
    void tick().then(() => nameInput?.focus())
  }

  const startEditSinger = (event: MouseEvent) => {
    event.stopPropagation()
    if (!musicinfo.isLocal || isMobileView()) return
    singerValue = musicinfo.singer
    editingSinger = true
    void tick().then(() => singerInput?.focus())
  }

  const commitName = async () => {
    if (!editingName) return
    editingName = false
    const value = nameValue.trim()
    if (value === musicinfo.name) return
    if (!musicinfo.isLocal) return
    await saveMusicInfo(musicinfo, value, musicinfo.singer)
  }

  const commitSinger = async () => {
    if (!editingSinger) return
    editingSinger = false
    const value = singerValue.trim()
    if (value === musicinfo.singer) return
    if (!musicinfo.isLocal) return
    await saveMusicInfo(musicinfo, musicinfo.name, value)
  }

  const handleNameKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      void commitName()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      editingName = false
    }
  }

  const handleSingerKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      void commitSinger()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      editingSinger = false
    }
  }

  // 触摸手势识别：只有「真正的快速单击」才当作点击；
  // 滑动时的手指触碰、长按（呼出菜单）都不会触发点击，避免滑动/长按误触播放
  let touchStartInfo: { x: number; y: number; time: number; moved: boolean; target: Element | null } | null = null
  let suppressClickUntil = 0
  let longPressTimer: number | null = null
  let longPressFired = false
  const TOUCH_MOVE_THRESHOLD = 10
  const TOUCH_TAP_MAX_DURATION = 450
  const LONG_PRESS_DURATION = 480
  const clearLongPressTimer = () => {
    if (longPressTimer != null) {
      window.clearTimeout(longPressTimer)
      longPressTimer = null
    }
  }
  const handleTouchStart = (event: TouchEvent) => {
    clearLongPressTimer()
    longPressFired = false
    if (event.touches.length !== 1) {
      touchStartInfo = null
      return
    }
    const touch = event.touches[0]
    const target = event.target instanceof Element ? event.target : null
    touchStartInfo = { x: touch.clientX, y: touch.clientY, time: performance.now(), moved: false, target }
    // 手机上没有鼠标右键：长按 480ms 主动派发 contextmenu 呼出行菜单（iOS Safari 不会自己发）
    longPressTimer = window.setTimeout(() => {
      longPressTimer = null
      if (!touchStartInfo || touchStartInfo.moved || longPressFired) return
      longPressFired = true
      suppressClickUntil = performance.now() + 900
      const { x, y, target: el } = touchStartInfo
      el?.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: x,
          clientY: y,
        })
      )
    }, LONG_PRESS_DURATION)
  }
  const handleTouchMove = (event: TouchEvent) => {
    if (!touchStartInfo || event.touches.length !== 1) return
    const touch = event.touches[0]
    if (
      Math.abs(touch.clientX - touchStartInfo.x) > TOUCH_MOVE_THRESHOLD ||
      Math.abs(touch.clientY - touchStartInfo.y) > TOUCH_MOVE_THRESHOLD
    ) {
      touchStartInfo.moved = true
      clearLongPressTimer()
    }
  }
  const handleTouchEnd = () => {
    clearLongPressTimer()
    if (longPressFired) {
      longPressFired = false
      touchStartInfo = null
      suppressClickUntil = performance.now() + 700
      return
    }
    if (!touchStartInfo) return
    const held = performance.now() - touchStartInfo.time
    if (touchStartInfo.moved || held > TOUCH_TAP_MAX_DURATION) suppressClickUntil = performance.now() + 700
    touchStartInfo = null
  }
  const handleTouchCancel = () => {
    clearLongPressTimer()
    longPressFired = false
    touchStartInfo = null
    suppressClickUntil = performance.now() + 700
  }

  const handleClick = (event: KeyboardEvent | Event) => {
    if ('key' in event) {
      if (event.repeat || event.key != 'Enter') return
      onclick(true)
    } else {
      if (performance.now() < suppressClickUntil) return
      onclick(false)
    }
  }

  const handlePickCover = async (event: MouseEvent) => {
    event.stopPropagation()
    if (!musicinfo.isLocal || isMobileView()) return
    const local = musicinfo
    const singer = local.singer.trim()
    const albumName = local.meta.albumName.trim()
    const kind: AnyListen.IPCList.MusicImageKind = albumName ? 'album' : 'song'
    const base = albumName || local.name
    const query = singer ? `${base} ${singer}` : base
    const url = await showImagePicker({
      query,
      kind,
      altSearch: { query: singer || local.name, kind: 'artist' },
    })
    if (!url) return
    const newPic = await saveMusicCover(local, url)
    if (newPic) picUrl = newPic
  }

  let cancelLoadPic: (() => void) | undefined = undefined
  let retryedLoadPic = false
  const loadPic = () => {
    cancelLoadPic?.()
    cancelLoadPic = getMusicPicDelay({ musicInfo: musicinfo, listId: listid, source, isRefresh: retryedLoadPic }, (url) => {
      cancelLoadPic = undefined
      void tick().then(() => {
        picUrl = url
      })
    })
  }

  onMount(() => {
    retryedLoadPic = false
    loadPic()
    return () => {
      cancelLoadPic?.()
    }
  })
</script>

<div
  class="container"
  class:selected
  class:active
  class:selectedactive
  role="button"
  tabindex="0"
  onkeydown={handleClick}
  onclick={handleClick}
  ontouchstart={handleTouchStart}
  ontouchmove={handleTouchMove}
  ontouchend={handleTouchEnd}
  ontouchcancel={handleTouchCancel}
  {oncontextmenu}
  onmouseenter={() => (hovered = true)}
  onmouseleave={() => (hovered = false)}
>
  <div class="pic" style={picStyle}>
    {#if playing}
      <div class="play-icon" transition:fade={{ delay: 200 }}>
        <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
          <use xlink:href="#icon-play" />
        </svg>
      </div>
    {/if}
    <Image
      src={picUrl}
      onerror={() => {
        picUrl = null
        if (retryedLoadPic) return
        retryedLoadPic = true
        loadPic()
      }}
    />
    {#if hovered}
      <div class="num" transition:fade={{ duration: 200 }}>
        {index + 1}
      </div>
    {/if}
    {#if hovered && musicinfo.isLocal}
      <button class="cover-edit" aria-label={$t('music_cover__change')} onclick={handlePickCover}>
        <SvgIcon name="edit" />
      </button>
    {/if}
  </div>
  <div class="list-item-cell auto name-cell">
    <div class="name-left">
      {#if editingName}
        <input
          class="edit-input"
          bind:this={nameInput}
          bind:value={nameValue}
          onclick={(e) => e.stopPropagation()}
          onkeydown={handleNameKeydown}
          onblur={() => void commitName()}
        />
      {:else}
        <div class="name-row">
          <div class="select name" aria-label={musicinfo.name}>{musicinfo.name}</div>
          {#if hovered && musicinfo.isLocal}
            <button class="edit-btn" aria-label={$t('user_list_music_menu__edit_info')} onclick={startEditName}>
              <SvgIcon name="edit" />
            </button>
          {/if}
        </div>
      {/if}
      <div class="label">
        {#each sourceLabel as label, index (index)}
          <Badge {label} opacity={0.7} type={badgeTypes[index % badgeTypes.length]} />
        {/each}
      </div>
    </div>
    {#if isShowActionBtn.val}
      <div class="name-right">
        {#if hovered}
          <div class="auto-hide-btns" transition:fade={{ duration: 200 }}>
            <Btn
              onclick={(evt) => {
                evt.stopPropagation()
                onplay?.()
              }}
              min
              icon
              outline
              aria-label={$t('player__play')}
              class={['play-btn']}
            >
              <SvgIcon name="play" />
            </Btn>
          </div>
        {/if}
      </div>
    {/if}
  </div>
  <div class="list-item-cell singer-cell" style="flex: 0 0 22%;">
    {#if editingSinger}
      <input
        class="edit-input"
        bind:this={singerInput}
        bind:value={singerValue}
        onclick={(e) => e.stopPropagation()}
        onkeydown={handleSingerKeydown}
        onblur={() => void commitSinger()}
      />
    {:else}
      <div class="singer-row">
        <span class="select" aria-label={musicinfo.singer}>{musicinfo.singer}</span>
        {#if hovered && musicinfo.isLocal}
          <button class="edit-btn" aria-label={$t('user_list_music_menu__edit_info')} onclick={startEditSinger}>
            <SvgIcon name="edit" />
          </button>
        {/if}
      </div>
    {/if}
  </div>
  <div class="list-item-cell album-cell" style="flex: 0 0 22%;">
    <span class="select" aria-label={musicinfo.meta.albumName}>{musicinfo.meta.albumName}</span>
  </div>
  <div class="list-item-cell rating-cell" style="flex: 0 0 10%;">
    {#if favoriteColumn || !musicinfo.isLocal}
      <MusicHeartBtn musicinfo={musicinfo} min />
    {:else}
      <StarRating
        value={ratingState.ratings[musicinfo.id] ?? 0}
        onchange={(value) => void setRating(musicinfo.id, value)}
      />
    {/if}
  </div>
  <div class="list-item-cell time-cell" style="flex: 0 0 9%;">
    <span class="no-select">{musicinfo.interval || '--/--'}</span>
  </div>
</div>

<style lang="less">
  .container {
    position: relative;
    display: flex;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    height: 100%;
    padding: 5px;
    font-size: 13px;
    touch-action: manipulation;
    background-color: transparent;
    border: 1px dashed transparent;
    border-radius: @radius-border;
    transition: 0.3s ease;
    transition-property: color, background-color, opacity, border-color;
    // &:hover {
    //   .num {
    //     opacity: 1;
    //   }
    // }

    &:not(.active, .selected) {
      &:hover {
        background-color: var(--color-primary-background-hover);
      }
    }
    &.selected {
      background-color: var(--color-primary-background-selected);
    }
    &.active {
      background-color: var(--color-primary-background-active);
    }
    &.selectedactive {
      border-color: var(--color-primary-alpha-700);
    }
  }
  // .active {
  //   background-color: var(--color-primary-background);
  // }

  .pic {
    position: relative;
    flex: none;
    overflow: hidden;
    // background-color: var(--color-primary-light-200-alpha-900);
    // display: flex;
    // align-items: center;
    // justify-content: center;
    border-radius: @radius-border;
    // user-select: none;
    // flex: none;
    // > span {
    //   // width: 100%;
    //   // height: 80%;
    //   color: var(--color-primary-light-400-alpha-200);
    //   font-size: 18px;
    //   font-family: Consolas, 'Courier New', monospace;
    //   span {
    //     padding-left: 2px;
    //   }
    // }
    :global(.pic) {
      transition: opacity @transition-normal;
    }
  }
  // .num {
  //   position: absolute;
  //   bottom: 0;
  //   right: 0;
  //   .nobreak;
  //   .center;
  //   opacity: 0;
  //   transition: opacity .2s ease;
  //   padding-left: 2px;
  //   padding-right: 2px;
  //   font-size: 11px;
  //   line-height: 1.2;
  //   color: var(--color-button-font);
  //   background-color: var(--color-button-background);
  //   border-top-left-radius: @radius-border;
  //   border-bottom-right-radius: @radius-border;
  // }
  .play-icon {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    padding: 6px;
    color: var(--color-button-font);

    + :global(.pic) {
      opacity: 0.1;
    }
  }

  .num {
    position: absolute;
    right: 0;
    bottom: 0;
    max-width: 100%;
    padding: 0 2px;
    font-size: 11px;
    line-height: 1.2;
    color: var(--color-000);
    user-select: none;
    background-color: var(--color-primary-dark-800-alpha-200);
    border-top-left-radius: @radius-border;
  }

  .cover-edit {
    position: absolute;
    top: 2px;
    right: 2px;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background-color: var(--color-primary-dark-800-alpha-200);
    color: var(--color-000);
    cursor: pointer;

    &:hover {
      background-color: var(--color-primary-dark-800-alpha-400);
    }
  }

  // .right {
  //   flex: auto;
  //   display: flex;
  //   flex-flow: row nowrap;
  //   font-size: 14px;
  //   gap: 2px;
  //   min-width: 0;
  //   span {
  //     .mixin-ellipsis-1();
  //   }
  // }

  .list-item-cell {
    // padding: 0 6px;
    position: relative;
    flex: none;
    // transition:  0.3s cubic-bezier(0.4, 0, 0.2, 1);
    line-height: 16px;
    vertical-align: middle;
    .mixin-ellipsis-1();

    &.auto {
      flex: auto;
      min-width: 0;
    }

    // .badge {
    //   margin-left: 3px;
    //   opacity: 0.85;
    // }

    // &.meta {
    //   font-size: 12px;
    //   color: var(--color-font-label);
    // }
  }
  .name-cell {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
  }
  .name-left {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    align-items: flex-start;
    // gap: 4px;
    justify-content: center;
    min-width: 0;
    overflow: hidden;
    text-overflow: initial;
    white-space: initial;

    .name-row {
      display: flex;
      flex-flow: row nowrap;
      align-items: center;
      gap: 4px;
      max-width: 100%;
      min-width: 0;

      .name {
        .mixin-ellipsis-1();

        max-width: 100%;
        padding: 2px 0;
      }
    }

    .label {
      display: flex;
      flex-flow: row nowrap;
      gap: 8px;
      padding: 2px 0;
      :global(.badge) {
        padding: 0;
      }
    }
  }
  .name-right {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 4px;
    align-items: center;
    margin: 0 8px;
    color: var(--color-font-label);

    :global {
      .play-btn {
        padding: 3px;
      }
    }
  }
  .auto-hide-btns {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 4px;
    align-items: center;
  }

  .singer-row {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    gap: 4px;
    min-width: 0;

    .select {
      .mixin-ellipsis-1();
      min-width: 0;
    }
  }

  .edit-btn {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background-color: transparent;
    color: var(--color-font-label);
    cursor: pointer;

    &:hover {
      background-color: var(--color-primary-background-hover);
      color: var(--color-font);
    }
  }

  .edit-input {
    width: 100%;
    max-width: 100%;
    padding: 2px 4px;
    font-size: 13px;
    color: var(--color-font);
    background-color: var(--color-primary-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: 4px;
    outline: none;
  }

  @media (max-width: 900px) {
    .container {
      gap: 6px;
      padding: 5px 8px;
    }
    .cover-edit,
    .edit-btn {
      display: none;
    }
    .singer-cell,
    .album-cell {
      display: none;
    }
    .rating-cell {
      flex: 0 0 108px !important;
      overflow: visible;
    }
    .rating-cell :global(.music-heart-btn .btn) {
      --size: 34px;
    }
    .rating-cell :global(.star-rating) {
      --star-gap: 2px;
    }
    .rating-cell :global(.star) {
      width: 18px !important;
      height: 18px !important;
    }
    .time-cell {
      flex: 0 0 44px !important;
      text-align: right;
    }
    // 手机端不需要行内小播放按钮（单击歌曲即播放）
    .name-right {
      display: none;
    }
  }
</style>
