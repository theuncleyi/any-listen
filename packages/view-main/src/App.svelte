<script lang="ts">
  import Icons from '@/components/layout/Icons.svelte'
  import AppLayout from '@/components/layout/index.svelte'
  import Loading from '@/components/layout/Loading.svelte'
  import Login from '@/views/Login/index.svelte'
  import { useAppAeady, useShowLogin } from '@/modules/app/reactive.svelte'
  import { getLocation, replace } from '@/plugins/routes'
  import { onMount } from 'svelte'

  const appReady = useAppAeady()
  const showLogin = useShowLogin()

  onMount(() => {
    document.getElementById('root')!.style.display = 'block'
    // iPhone / PWA 冷启动固定回到新首页（网易音乐排行榜），
    // 避免 PWA 恢复上次的 hash 路由而直接进入旧的文件夹页
    try {
      const nav = navigator as Navigator & { standalone?: boolean }
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true
      const isIOS =
        /iP(hone|ad|od)/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      if (standalone || isIOS) {
        const loc = getLocation()
        if (loc.location !== '/') void replace('/')
      }
    } catch {}
  })
</script>

<div id="container" class="view-container">
  <Icons />
  {#if import.meta.env.VITE_IS_DESKTOP}
    {#if appReady.appAeady}
      <AppLayout />
    {/if}
  {/if}
  {#if import.meta.env.VITE_IS_WEB}
    {#if appReady.appAeady}
      <AppLayout />
    {:else}
      <Loading />
    {/if}
    {#if showLogin.showLogin}
      <Login />
    {/if}
  {/if}
  <!-- <layout-view id="view" />
  <layout-play-bar id="player" />
  <layout-icons />
  <layout-change-log-modal />
  <layout-update-modal />
  <layout-pact-modal />
  <layout-sync-mode-modal />
  <layout-sync-auth-code-modal />
  <layout-play-detail /> -->
</div>
