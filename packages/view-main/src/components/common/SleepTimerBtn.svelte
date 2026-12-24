<script lang="ts">
  import Menu, { type MenuList, type Position } from '@/components/base/Menu.svelte'
  import { t } from '@/plugins/i18n'
  import { clearSleepTimer, setSleepTimerAfterCurrentSong, setSleepTimerMinutes } from '@/modules/sleepTimer/actions'
  import { sleepTimerState } from '@/modules/sleepTimer/state.svelte'

  type Action = 'off' | '15' | '30' | '60' | 'song'

  const minuteOptions = [15, 30, 60] as const

  let menuVisible = $state(false)
  let menuLocation = $state<Position>({ x: 0, y: 0 })
  let domBtn = $state<HTMLButtonElement | null>(null)

  const menus = $derived<MenuList<Action>>([
    { action: 'off', label: $t('sleep_timer__off'), checked: sleepTimerState.mode === 'off' },
    null,
    ...minuteOptions.map((n) => ({
      action: String(n) as Action,
      label: $t('sleep_timer__minutes', { n }),
      checked: sleepTimerState.mode === 'minutes' && sleepTimerState.minutes === n,
    })),
    {
      action: 'song',
      label: $t('sleep_timer__after_song'),
      checked: sleepTimerState.mode === 'song',
    },
  ])

  const isActive = $derived(sleepTimerState.mode !== 'off')

  const handleShowMenu = (event: MouseEvent) => {
    event.stopPropagation()
    if (!domBtn) return
    const rect = domBtn.getBoundingClientRect()
    const menuHeight = 6 * 34 + 12
    menuLocation = {
      x: Math.max(6, Math.min(rect.left - 10, window.innerWidth - 168)),
      y: Math.max(6, rect.top - menuHeight),
    }
    menuVisible = true
  }

  const handleClick = (item: NonNullable<MenuList<Action>[number]>) => {
    switch (item.action) {
      case 'off':
        clearSleepTimer()
        break
      case 'song':
        setSleepTimerAfterCurrentSong()
        break
      default:
        setSleepTimerMinutes(Number(item.action))
        break
    }
    menuVisible = false
  }
</script>

<button
  type="button"
  bind:this={domBtn}
  class="btn"
  class:active={isActive}
  aria-label={$t('sleep_timer__title')}
  aria-haspopup="menu"
  onclick={handleShowMenu}
>
  <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 24 24">
    <use xlink:href="#icon-sleep" />
  </svg>
</button>
<Menu bind:visible={menuVisible} location={menuLocation} {menus} onclick={handleClick} />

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
    &.active {
      color: var(--color-primary);
      svg {
        opacity: 1;
      }
    }
  }
</style>
