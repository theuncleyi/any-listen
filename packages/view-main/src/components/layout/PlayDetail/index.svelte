<script lang="ts">
  import { isShowPlayDetail } from '@/modules/playDetail/reactive.svelte'
  import { fly } from 'svelte/transition'
  import Header from './Header.svelte'
  import Main from './Main.svelte'
  import { useHidePlayDtail } from './shared/useHidePlayDtail'
  import Footer from './Footer/index.svelte'
  import { playDetailState } from '@/modules/playDetail/store/state'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { tick, untrack } from 'svelte'
  import { MODAL_CLASSNAMES } from '@/shared/constants'
  import { buildUrl, checkPicUrl } from '@any-listen/web'
  import { settingState } from '@/modules/setting/store/state'
  import { musicInfo, playMusicInfo } from '@/modules/player/reactive.svelte'
  import { appState } from '@/modules/app/store/state'
  import { setShowPlayDetail } from '@/modules/playDetail/store/action'
  import { seekTo } from '@/modules/player/actions'
  import { updateSetting } from '@/modules/setting/store/action'
  import { playerState } from '@/modules/player/store/state'
  let introend = $state(playDetailState.isShowPlayDetail)
  let bgSrc = $state<string>()
  const isDynamicBackground = useSettingValue('playDetail.isDynamicBackground')
  const playerSkin = useSettingValue('player.skin')
  const SKIN_OPTIONS = [
    { id: 'gold', label: '黑金', bg: '#15110c', accent: '#d4a24c' },
    { id: 'noir', label: '暗夜', bg: '#0e1524', accent: '#6ea8ff' },
    { id: 'jade', label: '青玉', bg: '#0f1c18', accent: '#4cc9a4' },
    { id: 'rose', label: '玫瑰', bg: '#1d1018', accent: '#ff7eb6' },
    { id: 'dawn', label: '晨光', bg: '#211810', accent: '#ffb054' },
  ] as const
  // 隐藏皮肤入口：长按专辑封面弹出，点选即刻生效
  let skinPickerOpen = $state(false)
  const currentSkin = $derived(playerSkin.val ?? 'gold')
  const selectSkin = (id: string) => {
    void updateSetting({ 'player.skin': id as AnyListen.AppSetting['player.skin'] })
  }
  $effect(() => {
    const open = () => {
      skinPickerOpen = true
    }
    window.addEventListener('anylisten-skin-picker-open', open)
    return () => {
      window.removeEventListener('anylisten-skin-picker-open', open)
    }
  })
  const hidePlayDtail = useHidePlayDtail()
  let domContainer: HTMLElement | null = $state(null)

  let dragTracking = false
  let dragActive = false
  let dragStartY = 0
  let dragStartX = 0
  let dragDy = 0
  let dragLastY = 0
  let dragLastTime = 0
  let dragVelocity = 0
  let hSwipeTracking = false
  let hSwipeDx = 0

  const handleDetailTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) return
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('button, a, input, textarea')) return
    if (!target.closest('.header, .left-info')) return
    const touch = event.touches[0]
    dragStartX = touch.clientX
    dragStartY = touch.clientY
    dragLastY = touch.clientY
    dragLastTime = performance.now()
    dragVelocity = 0
    dragDy = 0
    dragActive = false
    dragTracking = true
    hSwipeTracking = false
    hSwipeDx = 0
  }

  const handleDetailTouchMove = (event: TouchEvent) => {
    if (!dragTracking || event.touches.length !== 1 || !domContainer) return
    const touch = event.touches[0]
    const dy = touch.clientY - dragStartY
    const dx = touch.clientX - dragStartX
    if (!dragActive) {
      if (!hSwipeTracking && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.25) hSwipeTracking = true
      if (hSwipeTracking) {
        hSwipeDx = dx
        return
      }
      if (dy < 8 || dy < Math.abs(dx)) return
      dragActive = true
      domContainer.style.transition = 'none'
    }
    if (event.cancelable) event.preventDefault()
    const now = performance.now()
    const dt = now - dragLastTime
    if (dt > 0) dragVelocity = (touch.clientY - dragLastY) / dt
    dragLastY = touch.clientY
    dragLastTime = now
    dragDy = Math.max(0, dy)
    domContainer.style.transform = `translateY(${dragDy}px)`
  }

  const handleDetailTouchEnd = () => {
    if (!dragTracking) return
    dragTracking = false
    if (hSwipeTracking) {
      hSwipeTracking = false
      const dx = hSwipeDx
      hSwipeDx = 0
      // 左右滑快进 / 快退 15 秒
      if (Math.abs(dx) > 50) {
        const { nowPlayTime, maxPlayTime } = playerState.progress
        const target = nowPlayTime + (dx < 0 ? 15 : -15)
        seekTo(maxPlayTime ? Math.min(Math.max(0, maxPlayTime - 0.2), Math.max(0, target)) : Math.max(0, target))
      }
      return
    }
    if (!dragActive || !domContainer) return
    dragActive = false
    const el = domContainer
    const shouldClose = dragDy > 90 || (dragVelocity > 0.5 && dragDy > 40)
    if (shouldClose) {
      // 清掉内联过渡，交给 out:fly 从当前位置继续缓动滑出
      el.style.transition = ''
      setShowPlayDetail(false)
    } else {
      el.style.transition = 'transform 0.32s cubic-bezier(0.2, 0.8, 0.2, 1)'
      el.style.transform = 'translateY(0px)'
      el.addEventListener(
        'transitionend',
        () => {
          el.style.transition = ''
          el.style.transform = ''
        },
        { once: true }
      )
    }
  }

  // Svelte 的 ontouchmove 是 passive，preventDefault 无效，会带着底层页面一起滚动；这里用非 passive 监听
  $effect(() => {
    const el = domContainer
    if (!el || !$isShowPlayDetail) return
    el.addEventListener('touchmove', handleDetailTouchMove, { passive: false })
    return () => {
      el.removeEventListener('touchmove', handleDetailTouchMove)
    }
  })

  const handlePic = (url?: string | null) => {
    if (url) {
      url = buildUrl(url, settingState.setting['network.proxyAllResources'], appState.proxyServerHost)
      void checkPicUrl(url, settingState.setting['network.proxyAllResources'], appState.proxyServerHost).then((vaild) => {
        if (vaild) {
          bgSrc = `url(${url})`
        } else {
          bgSrc = undefined
        }
      })
    } else {
      bgSrc = undefined
    }
  }
  $effect(() => {
    if (!isDynamicBackground.val) {
      bgSrc &&= undefined
      return
    }
    handlePic($musicInfo?.pic)
  })

  let parentNode: HTMLElement | null | undefined = null
  // 本地/已下载播放器开启时，把黑金主题变量挂到 #root：
  // 播放列表 / 播放模式 / 睡眠定时等弹层都 Portal 到 #root，必须继承同一套黑金底色
  $effect(() => {
    const root = document.getElementById('root')
    if (!root) return
    const localOpen = !!$isShowPlayDetail && !!$playMusicInfo?.musicInfo?.isLocal
    root.classList.toggle('local-player-theme', localOpen)
    return () => root.classList.remove('local-player-theme')
  })

  $effect(() => {
    if (!$isShowPlayDetail) {
      if (parentNode) {
        parentNode.classList.remove(MODAL_CLASSNAMES.fullscreenModal)
        parentNode = null
      }
      return
    }

    untrack(() => {
      void tick().then(() => {
        parentNode = domContainer?.parentElement
        if (!parentNode) return
        parentNode.classList.add(MODAL_CLASSNAMES.fullscreenModal)
      })
    })
  })
</script>

{#if $isShowPlayDetail}
  <div
    in:fly={{ x: '100%', opacity: 1, delay: 10 }}
    out:fly={{ y: '100%', opacity: 1, delay: 10 }}
    class="play-detail"
    class:dybg={bgSrc}
    class:local-mode={!!$playMusicInfo?.musicInfo?.isLocal}
    role="alert"
    bind:this={domContainer}
    oncontextmenu={hidePlayDtail}
    ontouchstart={handleDetailTouchStart}
    ontouchend={handleDetailTouchEnd}
    ontouchcancel={handleDetailTouchEnd}
    onintroend={() => {
      introend = true
    }}
    onoutroend={() => {
      introend = false
    }}
  >
    <div class="bg" style:background-image={bgSrc}></div>
    <div class="ambient" aria-hidden="true">
      <span class="ambient-blob a"></span>
      <span class="ambient-blob b"></span>
    </div>
    <Header />
    <Main {introend} />
    <Footer {introend} />
    {#if skinPickerOpen}
      <div class="skin-mask" role="presentation" onclick={() => (skinPickerOpen = false)}>
        <div class="skin-picker" role="dialog" aria-label="播放器皮肤" onclick={(event) => event.stopPropagation()}>
          <div class="skin-title">主题与皮肤</div>
          <div class="skin-options">
            {#each SKIN_OPTIONS as opt (opt.id)}
              <button
                type="button"
                class="skin-option"
                class:active={currentSkin === opt.id}
                style={`--sw-bg:${opt.bg}; --sw-accent:${opt.accent};`}
                onclick={() => selectSkin(opt.id)}
              >
                <span class="skin-swatch"></span>
                <span class="skin-name">{opt.label}</span>
              </button>
            {/each}
          </div>
          <div class="skin-tip">点按即刻生效，播放器与全站主色一起切换 · 点空白处关闭</div>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style lang="less">
  .play-detail {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 10;
    display: flex;
    flex-flow: column nowrap;
    width: 100%;
    height: 100%;
    contain: strict;
    color: var(--color-font);
    background-color: var(--color-content-background);
    // overflow: hidden;
    border-radius: @radius-border;
    // border-left: 12px solid var(--color-primary-alpha-900);
    // will-change: transform;

    // 顶部可下滑收起的区域禁用浏览器原生手势，避免拖动时底层页面跟着滚动/回弹
    :global(.header),
    :global(.left-info) {
      touch-action: none;
    }

    &.dybg {
      :global {
        * {
          text-shadow:
            0 0 2px var(--color-primary-light-100-alpha-900),
            0 0 3px var(--color-primary-light-100-alpha-900),
            0 0 4px var(--color-primary-dark-700-alpha-900);
        }
        svg {
          filter: drop-shadow(0 0 2px var(--color-primary-light-100-alpha-600))
            drop-shadow(0 0 4px var(--color-primary-light-100-alpha-700));
        }
        .progress {
          > .progress {
            box-shadow:
              0 0 2px var(--color-primary-light-200-alpha-800),
              0 0 4px var(--color-primary-light-200-alpha-800);
          }
        }
      }
      .bg {
        top: -40px;
        left: -40px;
        width: calc(100% + 80px);
        height: calc(100% + 80px);
        background-size: 125% 125%;
        // 用 filter 直接模糊背景图，避免 iOS 上 backdrop-filter 刷新时的闪烁
        filter: blur(30px);
        &::before {
          background-color: var(--color-content-background);
          opacity: 0.7;
        }
        &::after {
          background-color: transparent;
        }
      }
    }
  }
  .bg {
    position: absolute;
    top: 0;
    left: 0;
    z-index: -1;
    width: 100%;
    height: 100%;
    background: var(--background-image) var(--background-image-position) no-repeat;
    background-size: var(--background-image-size);
    // background-size: 110% 110%;
    // filter: blur(60px);
    opacity: 0.7;
    &::before {
      display: block;
      width: 100%;
      height: 100%;
      content: '';
      background-color: var(--color-app-background);
    }
    &::after {
      position: absolute;
      top: 0;
      left: 0;
      display: block;
      width: 100%;
      height: 100%;
      content: '';
      background-color: var(--color-main-background);
    }
  }
  /* 沉浸式播放器：跟随皮肤主色的缓慢流动氛围光 */
  .ambient {
    position: absolute;
    inset: 0;
    z-index: -1;
    overflow: hidden;
    pointer-events: none;
    contain: strict;
  }
  .ambient-blob {
    position: absolute;
    width: 64vmax;
    height: 64vmax;
    background: radial-gradient(circle at 40% 40%, color-mix(in srgb, var(--color-primary) 55%, transparent), transparent 66%);
    border-radius: 50%;
    opacity: 0.34;
    filter: blur(72px);
    will-change: transform;
    animation: ambient-float 24s ease-in-out infinite alternate;

    &.a {
      top: -30vmax;
      left: -24vmax;
    }

    &.b {
      right: -28vmax;
      bottom: -32vmax;
      opacity: 0.26;
      animation-duration: 30s;
      animation-direction: alternate-reverse;
    }
  }
  @keyframes ambient-float {
    from {
      transform: translate3d(-4%, -3%, 0) scale(1);
    }
    to {
      transform: translate3d(6%, 5%, 0) scale(1.14);
    }
  }
  /* ---- 已下载 / 本地音乐：黑胶唱片 + 暖铜黑金主题 ---- */
  :global(.play-detail.local-mode) {
    position: fixed;
    inset: 0;
    z-index: 10;
    width: 100%;
    height: 100%;
    border-radius: 0;
    --color-content-background: #14110d;
    --color-app-background: #0d0b08;
    --color-main-background: #100d09;
    --color-font: #f4ead8;
    --color-font-label: #b7a68a;
    --color-550: #8f8069;
    --color-button-font: #f4ead8;
    --color-primary: #d4a24c;
    color: #f4ead8;
    background:
      radial-gradient(120% 80% at 50% 0%, rgb(212 162 76 / 16%), transparent 60%),
      linear-gradient(180deg, #15110c 0%, #0c0a07 100%);
  }
  /* 弹层（Portal 到 #root）跟随黑金主题 */
  :global(#root.local-player-theme) {
    --color-content-background: #14110d;
    --color-app-background: #0d0b08;
    --color-main-background: #100d09;
    --color-font: #f4ead8;
    --color-font-label: #b7a68a;
    --color-550: #8f8069;
    --color-button-font: #f4ead8;
    --color-primary: #d4a24c;
    --color-primary-background-hover: rgb(212 162 76 / 14%);
    --color-primary-background-active: rgb(212 162 76 / 24%);
    --color-button-background-hover: rgb(212 162 76 / 14%);
    --color-button-background-active: rgb(212 162 76 / 22%);
  }
  :global(.play-detail.local-mode .bg::before) {
    background-color: #0d0b08;
    opacity: 0.82;
  }
  :global(.play-detail.local-mode .bg::after) {
    background-color: transparent;
  }
  :global(.play-detail.local-mode .left-info .cover) {
    position: relative;
    padding: 0;
    overflow: visible;
    contain: none;
    background: transparent;
    border-radius: 50%;
    box-shadow: none;
    opacity: 1;
  }
  :global(.play-detail.local-mode .left-info .cover .top-dot),
  :global(.play-detail.local-mode .left-info .cover .bottom-dot) {
    display: none;
  }
  :global(.play-detail.local-mode .left-info .cover .disc) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: repeating-radial-gradient(circle at 50% 50%, #1c1c1c 0 1.5px, #101010 1.5px 3.5px, #191919 3.5px 4.5px);
    border-radius: 50%;
    box-shadow:
      0 0 0 1px rgb(212 162 76 / 26%) inset,
      0 16px 34px -16px rgb(0 0 0 / 85%),
      0 0 26px rgb(212 162 76 / 12%);
    animation-duration: 14s;
  }
  /* 黑胶中心：专辑封面作为唱片标签，随唱片一起旋转 */
  :global(.play-detail.local-mode .left-info .cover .disc .pic) {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 64% !important;
    height: 64% !important;
    object-fit: cover;
    border-radius: 50%;
    transform: translate(-50%, -50%);
    box-shadow:
      0 0 0 2px rgb(212 162 76 / 46%),
      0 0 0 4px rgb(10 8 6 / 80%),
      0 4px 14px rgb(0 0 0 / 55%);
  }
  :global(.play-detail.local-mode .left-info .cover .disc-sheen) {
    background: conic-gradient(
      from 24deg,
      transparent 0%,
      rgb(255 255 255 / 10%) 12%,
      transparent 24%,
      transparent 54%,
      rgb(255 255 255 / 7%) 66%,
      transparent 78%
    );
  }
  :global(.play-detail.local-mode .left-info .cover .disc-hole) {
    display: none;
  }
  /* 唱臂支点 */
  :global(.play-detail.local-mode .left-info .cover::before) {
    position: absolute;
    top: -15%;
    right: -26%;
    z-index: 3;
    width: 15%;
    height: 15%;
    content: '';
    background: radial-gradient(circle at 35% 35%, #f6dba2, #a87f42 72%);
    border-radius: 50%;
    box-shadow: 0 4px 10px rgb(0 0 0 / 45%);
    pointer-events: none;
  }
  /* 唱臂 */
  :global(.play-detail.local-mode .left-info .cover::after) {
    position: absolute;
    top: -2%;
    right: -27%;
    z-index: 2;
    width: 40%;
    height: 4.5%;
    min-height: 3px;
    content: '';
    background: linear-gradient(90deg, #8a6a34, #e7c27a 55%, #b3894a);
    border-radius: 999px;
    box-shadow: 0 4px 10px rgb(0 0 0 / 45%);
    transform: rotate(28deg);
    transform-origin: 100% 50%;
    pointer-events: none;
  }
  :global(.play-detail.local-mode .footer) {
    color: #f4ead8;
  }
  /* 本地播放器：上一首/播放暂停/下一首统一图标大小 */
  :global(.play-detail.local-mode .play-btns svg) {
    width: 38px !important;
    height: 38px !important;
  }
  :global(.play-detail.local-mode .middle-play-progress) {
    color: #d8c7a8;
  }
  :global(.play-detail.local-mode .header .control-btn button) {
    color: #d8c7a8;
  }
  /* ---- 本地播放器：手机端顶部整块（黑胶 + 曲目信息）史诗级视觉 ---- */
  @media (max-width: 900px) {
    :global(.play-detail.local-mode .left-info) {
      box-sizing: border-box;
      flex-wrap: wrap;
      gap: 10px 16px;
      align-items: center;
      width: calc(100% - 24px);
      max-width: calc(100% - 24px);
      padding: 14px 18px 12px;
      margin: 2px 12px 4px;
      --content-width: 92px;
      background:
        radial-gradient(140% 170% at 6% 0%, rgb(212 162 76 / 20%), transparent 58%),
        linear-gradient(155deg, rgb(38 31 22 / 94%), rgb(15 12 8 / 82%));
      border: 1px solid rgb(212 162 76 / 22%);
      border-radius: 24px;
      box-shadow:
        0 20px 44px -22px rgb(0 0 0 / 88%),
        0 1px 0 rgb(255 255 255 / 5%) inset;
      -webkit-backdrop-filter: blur(16px) saturate(135%);
      backdrop-filter: blur(16px) saturate(135%);
    }
    :global(.play-detail.local-mode .left-info .info) {
      gap: 2px;
    }
    :global(.play-detail.local-mode .left-info .info > p:first-child) {
      font-size: 19px;
      font-weight: 700;
      line-height: 1.3;
      color: #f7eee0;
      letter-spacing: -0.01em;
      text-shadow: 0 2px 18px rgb(0 0 0 / 60%);
    }
    :global(.play-detail.local-mode .left-info .info > p:nth-child(2)) {
      font-size: 13px;
      color: #c9b592;
    }
    :global(.play-detail.local-mode .left-info .info .local-badges) {
      display: flex;
      gap: 5px;
      margin-top: 5px;
    }
    :global(.play-detail.local-mode .left-info .info .rating-row) {
      gap: 4px;
      margin-top: 4px;
      white-space: nowrap;
    }
    :global(.play-detail.local-mode .left-info .info .rating-row .star-rating) {
      --star-size: 18px !important;
    }
    /* 心动模式按钮单独占一行、靠右，避免挤压标题与评分 */
    :global(.play-detail.local-mode .left-info .mobile-heart) {
      flex: 0 0 100%;
      justify-content: flex-end;
      padding-left: 0;
      margin-top: -2px;
    }
    :global(.play-detail.local-mode .left-info .cover::before) {
      top: -12%;
      right: -20%;
      width: 14%;
      height: 14%;
    }
    :global(.play-detail.local-mode .left-info .cover::after) {
      top: -1%;
      right: -21%;
      width: 36%;
      height: 4%;
      min-height: 2.5px;
    }
  }
  /* ---- 播放器皮肤：黑金（默认）/ 暗夜 / 青玉 / 玫瑰 / 晨光 ---- */
  :global(#root.player-skin-noir.local-player-theme),
  :global(#root.player-skin-noir.local-player-theme .play-detail.local-mode) {
    --color-content-background: #0b0f18;
    --color-app-background: #070a10;
    --color-main-background: #090d14;
    --color-font: #e6edf7;
    --color-font-label: #93a4bd;
    --color-550: #6c7f99;
    --color-button-font: #e6edf7;
    --color-primary: #6ea8ff;
    --color-primary-background-hover: rgb(110 168 255 / 14%);
    --color-primary-background-active: rgb(110 168 255 / 24%);
    --color-button-background-hover: rgb(110 168 255 / 14%);
    --color-button-background-active: rgb(110 168 255 / 22%);
    --skin-bg-top: #0e1524;
    --skin-bg-bottom: #06080e;
  }
  :global(#root.player-skin-jade.local-player-theme),
  :global(#root.player-skin-jade.local-player-theme .play-detail.local-mode) {
    --color-content-background: #0c1412;
    --color-app-background: #08100e;
    --color-main-background: #0a120f;
    --color-font: #e8f3ec;
    --color-font-label: #9db5a8;
    --color-550: #74897d;
    --color-button-font: #e8f3ec;
    --color-primary: #4cc9a4;
    --color-primary-background-hover: rgb(76 201 164 / 14%);
    --color-primary-background-active: rgb(76 201 164 / 24%);
    --color-button-background-hover: rgb(76 201 164 / 14%);
    --color-button-background-active: rgb(76 201 164 / 22%);
    --skin-bg-top: #0f1c18;
    --skin-bg-bottom: #070f0c;
  }
  :global(#root.player-skin-rose.local-player-theme),
  :global(#root.player-skin-rose.local-player-theme .play-detail.local-mode) {
    --color-content-background: #150d12;
    --color-app-background: #0e080c;
    --color-main-background: #110a0e;
    --color-font: #f7e9f0;
    --color-font-label: #c2a1b1;
    --color-550: #947a87;
    --color-button-font: #f7e9f0;
    --color-primary: #ff7eb6;
    --color-primary-background-hover: rgb(255 126 182 / 14%);
    --color-primary-background-active: rgb(255 126 182 / 24%);
    --color-button-background-hover: rgb(255 126 182 / 14%);
    --color-button-background-active: rgb(255 126 182 / 22%);
    --skin-bg-top: #1d1018;
    --skin-bg-bottom: #0e080c;
  }
  :global(#root.player-skin-dawn.local-player-theme),
  :global(#root.player-skin-dawn.local-player-theme .play-detail.local-mode) {
    --color-content-background: #17130f;
    --color-app-background: #100d0a;
    --color-main-background: #13100c;
    --color-font: #f7f0e4;
    --color-font-label: #bfb29b;
    --color-550: #958a76;
    --color-button-font: #f7f0e4;
    --color-primary: #ffb054;
    --color-primary-background-hover: rgb(255 176 84 / 14%);
    --color-primary-background-active: rgb(255 176 84 / 24%);
    --color-button-background-hover: rgb(255 176 84 / 14%);
    --color-button-background-active: rgb(255 176 84 / 22%);
    --skin-bg-top: #211810;
    --skin-bg-bottom: #100c08;
  }
  /* 背景与主色随皮肤变量变化（黑金保持原样） */
  :global(#root.local-player-theme .play-detail.local-mode) {
    color: var(--color-font);
    background:
      radial-gradient(120% 80% at 50% 0%, color-mix(in srgb, var(--color-primary) 16%, transparent), transparent 60%),
      linear-gradient(180deg, var(--skin-bg-top, #15110c) 0%, var(--skin-bg-bottom, #0c0a07) 100%);
  }
  :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .footer),
  :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .middle-play-progress),
  :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .header .control-btn button) {
    color: var(--color-font-label);
  }
  :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .left-info .cover .disc) {
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--color-primary) 26%, transparent) inset,
      0 16px 34px -16px rgb(0 0 0 / 85%),
      0 0 26px color-mix(in srgb, var(--color-primary) 12%, transparent);
  }
  :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .left-info .cover .disc .pic) {
    box-shadow:
      0 0 0 2px color-mix(in srgb, var(--color-primary) 46%, transparent),
      0 0 0 4px rgb(10 8 6 / 80%),
      0 4px 14px rgb(0 0 0 / 55%);
  }
  :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .left-info .cover::before) {
    background: radial-gradient(
      circle at 35% 35%,
      color-mix(in srgb, var(--color-primary) 55%, #fff),
      color-mix(in srgb, var(--color-primary) 85%, #000) 72%
    );
  }
  :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .left-info .cover::after) {
    background: linear-gradient(
      90deg,
      color-mix(in srgb, var(--color-primary) 60%, #000),
      color-mix(in srgb, var(--color-primary) 80%, #fff) 55%,
      color-mix(in srgb, var(--color-primary) 70%, #000)
    );
  }
  @media (max-width: 900px) {
    :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .left-info) {
      background:
        radial-gradient(140% 170% at 6% 0%, color-mix(in srgb, var(--color-primary) 20%, transparent), transparent 58%),
        linear-gradient(
          155deg,
          color-mix(in srgb, var(--color-content-background) 94%, #fff 4%),
          color-mix(in srgb, var(--color-app-background) 88%, transparent)
        );
      border: 1px solid color-mix(in srgb, var(--color-primary) 22%, transparent);
    }
    :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .left-info .info > p:first-child) {
      color: var(--color-font);
    }
    :global(#root.local-player-theme:not(.player-skin-gold) .play-detail.local-mode .left-info .info > p:nth-child(2)) {
      color: var(--color-font-label);
    }
  }
  /* ---- 皮肤对在线歌曲的播放详情同样生效（长按封面切换，隐藏入口） ---- */
  .play-detail:not(.local-mode) {
    color: var(--color-font);
    background:
      radial-gradient(120% 80% at 50% 0%, color-mix(in srgb, var(--color-primary) 16%, transparent), transparent 60%),
      linear-gradient(180deg, var(--skin-bg-top, #15110c) 0%, var(--skin-bg-bottom, #0c0a07) 100%);
  }
  :global(#root.player-skin-gold) .play-detail:not(.local-mode) {
    --color-content-background: #14110d;
    --color-app-background: #0d0b08;
    --color-main-background: #100d09;
    --color-font: #f4ead8;
    --color-font-label: #b7a68a;
    --color-550: #8f8069;
    --color-button-font: #f4ead8;
    --color-primary: #d4a24c;
    --color-primary-background-hover: rgb(212 162 76 / 14%);
    --color-primary-background-active: rgb(212 162 76 / 24%);
    --color-button-background-hover: rgb(212 162 76 / 14%);
    --color-button-background-active: rgb(212 162 76 / 22%);
    --skin-bg-top: #15110c;
    --skin-bg-bottom: #0c0a07;
  }
  :global(#root.player-skin-noir) .play-detail:not(.local-mode) {
    --color-content-background: #0b0f18;
    --color-app-background: #070a10;
    --color-main-background: #090d14;
    --color-font: #e6edf7;
    --color-font-label: #93a4bd;
    --color-550: #6c7f99;
    --color-button-font: #e6edf7;
    --color-primary: #6ea8ff;
    --color-primary-background-hover: rgb(110 168 255 / 14%);
    --color-primary-background-active: rgb(110 168 255 / 24%);
    --color-button-background-hover: rgb(110 168 255 / 14%);
    --color-button-background-active: rgb(110 168 255 / 22%);
    --skin-bg-top: #0e1524;
    --skin-bg-bottom: #06080e;
  }
  :global(#root.player-skin-jade) .play-detail:not(.local-mode) {
    --color-content-background: #0c1412;
    --color-app-background: #08100e;
    --color-main-background: #0a120f;
    --color-font: #e8f3ec;
    --color-font-label: #9db5a8;
    --color-550: #74897d;
    --color-button-font: #e8f3ec;
    --color-primary: #4cc9a4;
    --color-primary-background-hover: rgb(76 201 164 / 14%);
    --color-primary-background-active: rgb(76 201 164 / 24%);
    --color-button-background-hover: rgb(76 201 164 / 14%);
    --color-button-background-active: rgb(76 201 164 / 22%);
    --skin-bg-top: #0f1c18;
    --skin-bg-bottom: #070f0c;
  }
  :global(#root.player-skin-rose) .play-detail:not(.local-mode) {
    --color-content-background: #150d12;
    --color-app-background: #0e080c;
    --color-main-background: #110a0e;
    --color-font: #f7e9f0;
    --color-font-label: #c2a1b1;
    --color-550: #947a87;
    --color-button-font: #f7e9f0;
    --color-primary: #ff7eb6;
    --color-primary-background-hover: rgb(255 126 182 / 14%);
    --color-primary-background-active: rgb(255 126 182 / 24%);
    --color-button-background-hover: rgb(255 126 182 / 14%);
    --color-button-background-active: rgb(255 126 182 / 22%);
    --skin-bg-top: #1d1018;
    --skin-bg-bottom: #0e080c;
  }
  :global(#root.player-skin-dawn) .play-detail:not(.local-mode) {
    --color-content-background: #17130f;
    --color-app-background: #100d0a;
    --color-main-background: #13100c;
    --color-font: #f7f0e4;
    --color-font-label: #bfb29b;
    --color-550: #958a76;
    --color-button-font: #f7f0e4;
    --color-primary: #ffb054;
    --color-primary-background-hover: rgb(255 176 84 / 14%);
    --color-primary-background-active: rgb(255 176 84 / 24%);
    --color-button-background-hover: rgb(255 176 84 / 14%);
    --color-button-background-active: rgb(255 176 84 / 22%);
    --skin-bg-top: #211810;
    --skin-bg-bottom: #100c08;
  }
  /* ---- 隐藏皮肤选择浮层（长按封面唤起，仅点按时出现，不影响布局） ---- */
  .skin-mask {
    position: absolute;
    inset: 0;
    z-index: 58;
    display: flex;
    flex-flow: column nowrap;
    align-items: center;
    justify-content: flex-end;
    padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 118px);
  }
  .skin-picker {
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    align-items: center;
    max-width: calc(100vw - 28px);
    padding: 12px 16px 10px;
    color: #efe8dc;
    background: rgb(20 18 15 / 95%);
    border: 1px solid rgb(255 255 255 / 14%);
    border-radius: 18px;
    box-shadow: 0 16px 40px rgb(0 0 0 / 42%);
    animation: skin-picker-in 0.2s ease both;
  }
  .skin-title {
    font-size: 12px;
    color: rgb(239 232 220 / 62%);
    letter-spacing: 0.08em;
  }
  .skin-options {
    display: flex;
    gap: 14px;
  }
  .skin-option {
    display: flex;
    flex-flow: column nowrap;
    gap: 5px;
    align-items: center;
    padding: 0;
    font-size: 11px;
    color: rgb(239 232 220 / 62%);
    cursor: pointer;
    background: none;
    border: none;
  }
  .skin-swatch {
    box-sizing: border-box;
    width: 30px;
    height: 30px;
    background: radial-gradient(circle at 34% 28%, var(--sw-accent), var(--sw-bg) 72%);
    border: 1px solid rgb(255 255 255 / 18%);
    border-radius: 50%;
    transition: box-shadow 0.2s ease;
  }
  .skin-option.active {
    .skin-name {
      color: var(--sw-accent, #e6c58a);
    }
    .skin-swatch {
      box-shadow:
        0 0 0 2px rgb(20 18 15 / 95%),
        0 0 0 4px var(--sw-accent, #e6c58a);
    }
  }
  .skin-tip {
    font-size: 10px;
    color: rgb(239 232 220 / 34%);
    letter-spacing: 0.04em;
  }
  @keyframes skin-picker-in {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.96);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }
</style>
