<script lang="ts">
  import Menu, { type MenuList, type Position } from '@/components/base/Menu.svelte'
  import { useNextTogglePlay } from '@/shared/compositions/useNextTogglePlay.svelte'
  import { t } from '@/plugins/i18n'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'

  type ModeKey = AnyListen.AppSetting['player.togglePlayMethod']

  const togglePlayMethod = useSettingValue('player.togglePlayMethod')
  const nextTogglePlay = useNextTogglePlay()

  let menuVisible = $state(false)
  let menuLocation = $state<Position>({ x: 0, y: 0 })
  let domBtn = $state<HTMLButtonElement | null>(null)
  // Menu 的 document 捕获监听会在点击按钮（视为外部点击）时先一步收起菜单，
  // 记录收起时间，避免随后的 click 又把菜单重新打开
  let lastMenuHiddenAt = 0

  const modeKeys: ModeKey[] = ['listLoop', 'singleLoop', 'random', 'list']
  const modeLabel = (mode: ModeKey) => {
    switch (mode) {
      case 'listLoop':
        return $t('player__play_toggle_mode_list_loop')
      case 'singleLoop':
        return $t('player__play_toggle_mode_single_loop')
      case 'random':
        return $t('player__play_toggle_mode_random')
      default:
        return $t('player__play_toggle_mode_list')
    }
  }
  const menus = $derived<MenuList<ModeKey>>(
    modeKeys.map((mode) => ({
      action: mode,
      label: modeLabel(mode),
      checked: togglePlayMethod.val === mode,
    }))
  )

  const handleShowMenu = (event: MouseEvent) => {
    event.stopPropagation()
    if (!domBtn) return
    // 再次点击按钮：收起菜单
    if (menuVisible || performance.now() - lastMenuHiddenAt < 300) {
      menuVisible = false
      return
    }
    const rect = domBtn.getBoundingClientRect()
    // 模式按钮位于底部播放器区域，菜单向上弹出
    menuLocation = { x: rect.left - 10, y: Math.max(6, rect.top - 144) }
    menuVisible = true
  }
</script>

<button
  type="button"
  bind:this={domBtn}
  class="btn"
  aria-label={nextTogglePlay.name}
  aria-haspopup="menu"
  onclick={handleShowMenu}
>
  {#if togglePlayMethod.val == 'listLoop'}
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="80%" viewBox="0 0 24 24">
      <use xlink:href="#icon-list-loop" />
    </svg>
  {:else if togglePlayMethod.val == 'random'}
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 24 24">
      <use xlink:href="#icon-list-random" />
    </svg>
  {:else if togglePlayMethod.val == 'singleLoop'}
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 24 24">
      <use xlink:href="#icon-list-single-loop" />
    </svg>
  {:else if togglePlayMethod.val == 'list'}
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 24 24">
      <use xlink:href="#icon-list-order" />
    </svg>
  {:else}
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 24 24">
      <use xlink:href="#icon-unavailable" />
    </svg>
  {/if}
</button>
<Menu
  bind:visible={menuVisible}
  location={menuLocation}
  {menus}
  onhide={() => {
    lastMenuHiddenAt = performance.now()
  }}
  onclick={(item) => {
    if (item.checked) return
    nextTogglePlay.toggleMode(item.action)
  }}
/>

<style lang="less">
  .btn {
    position: relative;
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    cursor: pointer;
    background-color: transparent;
    border: none;
    transition: color @transition-normal;

    svg {
      opacity: 0.5;
      transition: opacity @transition-fast;
    }
    &:hover {
      svg {
        opacity: 0.9;
      }
    }
    &:active {
      svg {
        opacity: 1;
      }
    }
  }
</style>
