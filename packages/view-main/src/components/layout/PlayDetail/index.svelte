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
  import SkinPicker from './SkinPicker.svelte'
  import { usePlayDetailDrag } from './usePlayDetailDrag.svelte'

  let introend = $state(playDetailState.isShowPlayDetail)
  let bgSrc = $state<string>()
  const isDynamicBackground = useSettingValue('playDetail.isDynamicBackground')
  const hidePlayDtail = useHidePlayDtail()

  const drag = usePlayDetailDrag()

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
        parentNode = drag.domContainer?.parentElement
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
    bind:this={drag.domContainer}
    oncontextmenu={hidePlayDtail}
    ontouchstart={drag.handleDetailTouchStart}
    ontouchend={drag.handleDetailTouchEnd}
    ontouchcancel={drag.handleDetailTouchEnd}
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
    <SkinPicker />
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
  @import './playDetailSkins.less';
</style>
