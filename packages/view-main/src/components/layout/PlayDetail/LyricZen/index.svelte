<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { fade, fly } from 'svelte/transition'
  import { buildUrl } from '@any-listen/web'
  import { lyricEvent } from '@/modules/lyric/store/event'
  import { lyricState, type Line } from '@/modules/lyric/store/state'
  import { playMusicInfo, progress as progressStore } from '@/modules/player/reactive.svelte'
  import { appState } from '@/modules/app/store/state'
  import { settingState } from '@/modules/setting/store/state'
  import { formatPlayTime2 } from '@/shared'

  let open = $state(false)
  let lines = $state.raw<Line[]>(lyricState.lines)
  let currentLine = $state(lyricState.line)
  let offset = $state(0)
  let offsetReady = $state(false)
  let viewportEl = $state<HTMLDivElement | null>(null)
  let trackEl = $state<HTMLDivElement | null>(null)

  // 选句静赏：选起点 → 选终点 → 只展示这几句（静止不随歌曲滚动）
  let selectStart = $state<number | null>(null)
  let selectEnd = $state<number | null>(null)
  let showcase = $state(false)

  const closeZen = () => {
    open = false
    selectStart = null
    selectEnd = null
    showcase = false
  }

  const rangeStart = $derived(selectStart == null ? -1 : Math.min(selectStart, selectEnd ?? selectStart))
  const rangeEnd = $derived(selectStart == null ? -1 : Math.max(selectStart, selectEnd ?? selectStart))
  const selectedCount = $derived(selectStart == null ? 0 : rangeEnd - rangeStart + 1)

  const picBg = $derived.by(() => {
    const pic = $playMusicInfo?.musicInfo?.pic
    if (!pic) return 'none'
    const url = buildUrl(pic, settingState.setting['network.proxyAllResources'], appState.proxyServerHost)
    return `url("${url}")`
  })
  const progressPercent = $derived.by(() => {
    const { nowPlayTime, maxPlayTime } = $progressStore
    if (!maxPlayTime) return 0
    return Math.min(100, Math.max(0, (nowPlayTime / maxPlayTime) * 100))
  })

  const updateOffset = (animate = true) => {
    if (showcase) return
    const vp = viewportEl
    const track = trackEl
    if (!vp || !track) return
    const els = track.querySelectorAll<HTMLElement>('.zline')
    if (!els.length) {
      offset = 0
      return
    }
    const idx = Math.min(Math.max(currentLine, 0), els.length - 1)
    const el = els[idx]!
    const next = el.offsetTop + el.offsetHeight / 2 - vp.clientHeight * 0.44
    if (!animate) {
      offsetReady = false
      offset = next
      window.requestAnimationFrame(() => {
        offsetReady = true
      })
    } else {
      offset = next
    }
  }

  const lineOpacity = (i: number): number => {
    if (selectStart != null) {
      return i >= rangeStart && i <= rangeEnd ? 1 : 0.16
    }
    if (i === currentLine) return 1
    const d = Math.abs(i - currentLine)
    if (d === 1) return 0.62
    if (d === 2) return 0.42
    if (d === 3) return 0.27
    return 0.15
  }

  const handleLineClick = (index: number) => {
    if (showcase) return
    if (selectStart == null) {
      selectStart = index
      selectEnd = null
      return
    }
    if (selectEnd == null) {
      if (index === selectStart) {
        selectStart = null
        return
      }
      selectEnd = index
      return
    }
    selectStart = index
    selectEnd = null
  }
  const cancelSelection = () => {
    selectStart = null
    selectEnd = null
  }
  const enterShowcase = () => {
    if (selectStart == null) return
    showcase = true
  }
  const exitShowcase = () => {
    showcase = false
    selectStart = null
    selectEnd = null
    void tick().then(() => updateOffset(false))
  }

  onMount(() => {
    const onOpen = () => {
      lines = lyricState.lines
      currentLine = lyricState.line
      selectStart = null
      selectEnd = null
      showcase = false
      offsetReady = false
      offset = 0
      open = true
      void tick().then(() => updateOffset(false))
    }
    const onLines = (list: Line[]) => {
      lines = list
      currentLine = lyricState.line
      selectStart = null
      selectEnd = null
      showcase = false
      void tick().then(() => updateOffset(false))
    }
    const onLine = (_text: string, line: number) => {
      currentLine = line
      if (!showcase) void tick().then(() => updateOffset(true))
    }
    const unsub1 = lyricEvent.on('linesChanged', onLines)
    const unsub2 = lyricEvent.on('lineChanged', onLine)
    const onResize = () => updateOffset(false)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !open) return
      if (showcase) exitShowcase()
      else closeZen()
    }
    window.addEventListener('anylisten-lyric-zen-open', onOpen)
    window.addEventListener('resize', onResize)
    window.addEventListener('keydown', onKey)
    return () => {
      unsub1()
      unsub2()
      window.removeEventListener('anylisten-lyric-zen-open', onOpen)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('keydown', onKey)
    }
  })
</script>

{#if open}
  <div class="lyric-zen" role="dialog" aria-modal="true" aria-label="纯享歌词">
  <div class="zen-bg" style:background-image={picBg}></div>
  <header class="zen-top">
    <button type="button" class="zen-back" aria-label="返回播放器" onclick={closeZen}>
      <span class="arrow">‹</span>
      <span>返回播放器</span>
    </button>
    <div class="zen-song">
      {#if $playMusicInfo?.musicInfo}
        <span class="song-name">{$playMusicInfo.musicInfo.name}</span>
        <span class="song-singer">{$playMusicInfo.musicInfo.singer}</span>
      {/if}
    </div>
    <span class="zen-top-space" aria-hidden="true"></span>
  </header>

  {#if showcase}
    <div class="zen-focus" in:fade={{ duration: 240 }}>
      {#each lines.slice(rangeStart, rangeEnd + 1) as line, k (rangeStart + k)}
        <p class="zline focus" class:current={rangeStart + k === currentLine}>{line.text || '···'}</p>
      {/each}
    </div>
  {:else}
    <div class="zen-viewport" bind:this={viewportEl}>
      {#if lines.length}
        <div
          class="zen-track"
          class:ready={offsetReady}
          bind:this={trackEl}
          style={`transform: translate3d(0, ${-offset}px, 0);`}
        >
          {#each lines as line, i (i)}
            <p
              class="zline"
              class:current={i === currentLine}
              class:selected={selectStart != null && i >= rangeStart && i <= rangeEnd}
              class:anchor={selectStart === i}
              style={`opacity:${lineOpacity(i)};`}
              role="button"
              tabindex="0"
              onclick={() => handleLineClick(i)}
              onkeydown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  handleLineClick(i)
                }
              }}
            >
              {line.text || '···'}
            </p>
          {/each}
        </div>
      {:else}
        <p class="zen-empty" in:fade={{ duration: 240 }}>暂无可欣赏的歌词</p>
      {/if}
    </div>
  {/if}

  <footer class="zen-bottom">
    {#if showcase}
      <div class="zen-selbar" in:fly={{ y: 8, duration: 220 }}>
        <span class="sel-text">静赏所选 {selectedCount} 句 · 不随歌曲滚动</span>
        <button type="button" class="sel-btn" onclick={exitShowcase}>返回实时歌词</button>
      </div>
    {:else if selectStart != null}
      <div class="zen-selbar" in:fly={{ y: 8, duration: 200 }}>
        {#if selectEnd == null}
          <span class="sel-text">已选一句，再点一句可选出连续几句</span>
          <button type="button" class="sel-btn ghost" onclick={cancelSelection}>取消</button>
        {:else}
          <span class="sel-text">已选 {selectedCount} 句</span>
          <button type="button" class="sel-btn" onclick={enterShowcase}>只展示这几句</button>
          <button type="button" class="sel-btn ghost" onclick={cancelSelection}>取消</button>
        {/if}
      </div>
    {:else if lines.length}
      <div class="zen-hint">点歌词可选连续几句静赏</div>
    {/if}
    <div class="zen-progress">
      <span class="ptime">{formatPlayTime2($progressStore.nowPlayTime)}</span>
      <div class="pbar"><div class="pfill" style={`width:${progressPercent}%`}></div></div>
      <span class="ptime">{formatPlayTime2($progressStore.maxPlayTime)}</span>
    </div>
  </footer>
  </div>
{/if}

<style lang="less">
  .lyric-zen {
    --zen-accent: #e6c58a;
    --zen-font: #efe8dc;

    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    flex-flow: column nowrap;
    overflow: hidden;
    color: var(--zen-font);
    background: #0b0a09;
    animation: zen-in 0.32s cubic-bezier(0.22, 0.9, 0.24, 1) both;
  }
  .zen-bg {
    position: absolute;
    inset: -12%;
    background-position: center;
    background-size: cover;
    opacity: 0.22;
    filter: blur(64px) saturate(115%);
    transform: scale(1.12);
  }
  .lyric-zen::before {
    position: absolute;
    inset: 0;
    z-index: 1;
    content: '';
    background:
      radial-gradient(90% 60% at 50% 10%, rgb(230 197 138 / 10%), transparent 62%),
      linear-gradient(180deg, rgb(11 10 9 / 72%) 0%, rgb(11 10 9 / 82%) 55%, rgb(11 10 9 / 94%) 100%);
    pointer-events: none;
  }

  .zen-top {
    position: relative;
    z-index: 2;
    display: flex;
    flex: none;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    padding: calc(env(safe-area-inset-top, 0px) + 12px) 14px 8px;
  }
  .zen-back {
    display: inline-flex;
    flex: none;
    gap: 5px;
    align-items: center;
    padding: 7px 12px 7px 9px;
    font-size: 13px;
    color: rgb(239 232 220 / 72%);
    cursor: pointer;
    background: rgb(255 255 255 / 6%);
    border: 1px solid rgb(255 255 255 / 9%);
    border-radius: 999px;
    transition:
      color 0.2s ease,
      background-color 0.2s ease;

    &:hover {
      color: #fff;
      background: rgb(255 255 255 / 11%);
    }
    &:active {
      opacity: 0.7;
    }
    .arrow {
      font-size: 18px;
      line-height: 0.7;
      transform: translateY(-1px);
    }
  }
  .zen-song {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 2px;
    align-items: center;
    min-width: 0;
  }
  .song-name {
    max-width: 56vw;
    overflow: hidden;
    font-size: 13px;
    color: rgb(239 232 220 / 72%);
    text-overflow: ellipsis;
    letter-spacing: 0.04em;
    white-space: nowrap;
  }
  .song-singer {
    font-size: 11px;
    color: rgb(239 232 220 / 40%);
    letter-spacing: 0.03em;
  }
  .zen-top-space {
    flex: none;
    width: 96px;
  }

  .zen-viewport {
    position: relative;
    z-index: 2;
    flex: auto;
    min-height: 0;
    overflow: hidden;
    -webkit-mask-image: linear-gradient(transparent 0%, #000 18%, #000 82%, transparent 100%);
    mask-image: linear-gradient(transparent 0%, #000 18%, #000 82%, transparent 100%);
  }
  .zen-track {
    position: relative;
    padding: 42vh 0 48vh;
    transition: transform 0.65s cubic-bezier(0.22, 0.9, 0.24, 1);

    &:not(.ready) {
      transition: none;
    }
  }
  .zline {
    padding: 0.4em 7vw;
    margin: 0;
    font-size: 1.12rem;
    line-height: 1.5;
    color: #e9e1d3;
    text-align: center;
    overflow-wrap: anywhere;
    cursor: pointer;
    outline: none;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
    transition:
      opacity 0.55s ease,
      transform 0.55s cubic-bezier(0.22, 0.9, 0.24, 1),
      color 0.45s ease,
      box-shadow 0.3s ease,
      background-color 0.3s ease;

    &.current {
      font-weight: 600;
      color: #fbf7ee;
      text-shadow: 0 0 26px rgb(230 197 138 / 38%);
      transform: scale(1.16);
    }
    &.selected {
      background: rgb(230 197 138 / 7%);
      border-radius: 12px;
      box-shadow: inset 0 0 0 1px rgb(230 197 138 / 26%);
    }
    &.anchor {
      color: var(--zen-accent);
    }
  }
  .zen-empty {
    padding-top: 30vh;
    margin: 0;
    font-size: 14px;
    color: rgb(239 232 220 / 45%);
    text-align: center;
    letter-spacing: 0.08em;
  }

  .zen-focus {
    position: relative;
    z-index: 2;
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 0.35em;
    justify-content: center;
    min-height: 0;
    padding: 7vh 8vw;
    overflow-y: auto;
    text-align: center;
  }
  .zline.focus {
    padding: 0.26em 0;
    font-size: 1.35rem;
    line-height: 1.55;
    color: #e9e1d3;
    cursor: default;
    opacity: 0.82;
    transform: none;

    &.current {
      opacity: 1;
      color: #fbf7ee;
      text-shadow: 0 0 28px rgb(230 197 138 / 40%);
    }
  }

  .zen-bottom {
    position: relative;
    z-index: 2;
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    gap: 10px;
    align-items: center;
    padding: 8px 18px calc(env(safe-area-inset-bottom, 0px) + 14px);
  }
  .zen-hint {
    font-size: 11px;
    color: rgb(239 232 220 / 34%);
    letter-spacing: 0.06em;
  }
  .zen-selbar {
    display: flex;
    gap: 8px;
    align-items: center;
    max-width: 100%;
    padding: 5px 6px 5px 14px;
    font-size: 12px;
    color: rgb(239 232 220 / 86%);
    background: rgb(255 255 255 / 7%);
    border: 1px solid rgb(230 197 138 / 32%);
    border-radius: 999px;
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
  }
  .sel-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sel-btn {
    flex: none;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    color: #17130d;
    white-space: nowrap;
    cursor: pointer;
    background: var(--zen-accent);
    border: none;
    border-radius: 999px;
    transition: opacity 0.2s ease;

    &:active {
      opacity: 0.75;
    }
    &.ghost {
      color: rgb(239 232 220 / 72%);
      background: transparent;
      border: 1px solid rgb(255 255 255 / 18%);
    }
  }
  .zen-progress {
    display: flex;
    gap: 10px;
    align-items: center;
    width: 100%;
  }
  .ptime {
    flex: none;
    min-width: 34px;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: rgb(239 232 220 / 38%);
    text-align: center;
  }
  .pbar {
    flex: auto;
    height: 2px;
    overflow: hidden;
    background: rgb(255 255 255 / 12%);
    border-radius: 2px;
  }
  .pfill {
    height: 100%;
    background: var(--zen-accent);
    border-radius: 2px;
    transition: width 0.4s linear;
  }

  @keyframes zen-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @media (max-width: 900px) {
    .zline {
      padding: 0.36em 6vw;
      font-size: 1.06rem;

      &.current {
        transform: scale(1.12);
      }
    }
    .zline.focus {
      font-size: 1.2rem;
    }
    .zen-top-space {
      width: 84px;
    }
  }
</style>
