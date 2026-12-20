<script lang="ts">
  import Logo from './Logo.svelte'
  import Nav from './Nav.svelte'
  import MyList from './MyList/index.svelte'
  import StorageInfo from './StorageInfo.svelte'
  import { asideDrawer, saveAsideDrawerWidth, setAsideDrawerWidth } from '@/modules/app/drawer.svelte'
  // import { useSettingValue } from '@/modules/setting/reactive.svelte'
  // export let params = {}

  let resizing = false
  let startX = 0
  let startWidth = 0

  const handleResizeDown = (event: PointerEvent) => {
    resizing = true
    startX = event.clientX
    startWidth = asideDrawer.width
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  const handleResizeMove = (event: PointerEvent) => {
    if (!resizing) return
    setAsideDrawerWidth(startWidth + event.clientX - startX)
  }
  const handleResizeUp = () => {
    if (!resizing) return
    resizing = false
    saveAsideDrawerWidth()
  }
  // console.log(params)
</script>

<div class="aside" class:open={asideDrawer.open} style={`--aside-width: ${asideDrawer.width}px;`}>
  {#if import.meta.env.VITE_IS_MAC}
    <div class="drag-no-any-modal" style="padding-top: calc(env(titlebar-area-height, 30px) + 4px)"></div>
  {/if}
  {#if !import.meta.env.VITE_IS_MAC}
    <Logo />
  {/if}
  <Nav />
  <MyList />
  <StorageInfo />
  <div
    class="aside-resize-handle"
    role="separator"
    aria-label="调整侧栏宽度"
    onpointerdown={handleResizeDown}
    onpointermove={handleResizeMove}
    onpointerup={handleResizeUp}
    onpointercancel={handleResizeUp}
  ></div>
</div>

<style lang="less">
  .aside {
    // background-color: var(--color-primary-light-900-alpha-900);
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    width: 20%;
    max-width: 320px;
    // box-shadow: 0 0 5px rgba(0, 0, 0, .3);
    // transition: @transition-normal;
    // transition-property: background-color;
    // background-color: @color-theme-sidebar;
    // background-color: @color-aside-background;
    // border-right: 2px solid var(--color-primary);
    // -webkit-user-select: none;
    background-color: var(--color-app-background);

    @media (max-width: 900px) {
      position: relative;
      z-index: auto;
      display: none;
      flex: none;
      width: var(--aside-width, 168px);
      max-width: none;
      border-right: 1px solid var(--color-primary-alpha-700);
      background-color: var(--color-content-background);

      &.open {
        display: flex;
      }
    }

    // &.fullscreen {
    //   .logo {
    //     display: none;
    //   }
    // }
    // TODO: 兼容MAC
    // :global(.aside-logo + .aside-nav) {
    //   padding-top: 20px;
    // }
  }

  // :global(html.mac .aside-nav) {
  //   padding-top: env(titlebar-area-height, 30px);
  // }

  .aside-resize-handle {
    display: none;
  }

  @media (max-width: 900px) {
    .aside-resize-handle {
      position: absolute;
      top: 0;
      right: -7px;
      bottom: 0;
      z-index: 5;
      display: block;
      width: 14px;
      cursor: col-resize;
      touch-action: none;
    }
  }
</style>
