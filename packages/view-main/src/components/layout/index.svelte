<script lang="ts">
  import type { Component } from 'svelte'
  import Aside from '@/components/layout/Aside/index.svelte'
  import Header from '@/components/layout/Header/index.svelte'
  import Main from '@/components/layout/Main.svelte'
  import PlayBar from '@/components/layout/PlayBar/index.svelte'
  import RadioFab from '@/components/common/RadioFab.svelte'
  import DownloadToast from '@/components/common/DownloadToast.svelte'
  import UpdateToast from '@/components/common/UpdateToast.svelte'
  import AudioRecoveryToast from '@/components/common/AudioRecoveryToast.svelte'
  import PlaybackHandoffPill from '@/components/common/PlaybackHandoffPill.svelte'
  import LyricZen from '@/components/layout/PlayDetail/LyricZen/index.svelte'
  import { asideDrawer } from '@/modules/app/drawer.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { playing } from '@/modules/player/reactive.svelte'
  import { isShowPlayDetail } from '@/modules/playDetail/reactive.svelte'
  import { radioState } from '@/modules/radio/state.svelte'
  import { homeState } from '@/modules/home/state.svelte'
  import { location, query } from '@/plugins/routes'

  // 电台页与播放详情页体积大且非首屏必需：用到时再按需加载
  let RadioPage = $state.raw<Component | null>(null)
  let PlayDetail = $state.raw<Component | null>(null)
  $effect(() => {
    if (radioState.open && !RadioPage) {
      void import('@/components/layout/RadioPage/index.svelte').then((m) => {
        RadioPage = m.default
      })
    }
  })
  $effect(() => {
    if ($isShowPlayDetail && !PlayDetail) {
      void import('@/components/layout/PlayDetail/index.svelte').then((m) => {
        PlayDetail = m.default
      })
    }
  })

  $effect(() => {
    void $location
    void $query
    asideDrawer.open = false
  })

  $effect(() => {
    if ($isShowPlayDetail) asideDrawer.open = false
  })

  $effect(() => {
    if ($playing) asideDrawer.open = false
  })

  // 新首页（排行榜）：每次进入都隐藏残留的底部播放条，只有首页内主动播放才唤起
  $effect(() => {
    if ($location === '/') homeState.showPlayerBar = false
  })

  // 全站主题：把当前播放器皮肤（黑金/暗夜/青玉/玫瑰/晨光）挂到 #root 上，
  // 由全局 skins.less 覆盖 --color-primary* 变量，整个 app 跟随皮肤主色
  const PLAYER_SKINS = ['gold', 'noir', 'jade', 'rose', 'dawn'] as const
  const playerSkin = useSettingValue('player.skin')
  $effect(() => {
    const root = document.getElementById('root')
    if (!root) return
    const skin = playerSkin.val ?? 'gold'
    for (const s of PLAYER_SKINS) root.classList.toggle(`player-skin-${s}`, skin === s)
  })
</script>

<div id="app-main">
  <Aside />
  <div
    id="app-right"
    role="presentation"
    onclick={() => {
      if (asideDrawer.open) asideDrawer.open = false
    }}
  >
    <Header />
    <Main />
  </div>
</div>
{#if !radioState.active && !($location === '/' && !homeState.showPlayerBar)}
  <PlayBar />
{/if}
{#if PlayDetail}
  <PlayDetail />
{/if}
{#if RadioPage}
  <RadioPage />
{/if}
<LyricZen />
<RadioFab />
<DownloadToast />
<UpdateToast />
<AudioRecoveryToast />
<PlaybackHandoffPill />

<style lang="less">
  #app-main {
    position: relative;
    z-index: 1;
    display: flex;
    flex: auto;
    flex-flow: row nowrap;
  }
  #app-right {
    position: relative;
    display: flex;
    // border-left: 2px solid var(--color-border);

    flex: auto;
    flex-flow: column nowrap;

    // border-top-left-radius: @radius-border;
    // border-bottom-left-radius: @radius-border;
    overflow: hidden;
    // box-shadow: 0px 0px 4px rgba(0, 0, 0, 0.1);

    // &:before {
    //   .mixin-after();
    //   left: 0;
    //   top: 0;
    //   width: 100%;
    //   height: 100%;
    //   transition: background-color @transition-normal;
    //   background-color: var(--color-main-background);
    //   opacity: .9;
    //   // z-index: -1;
    // }
  }
</style>
