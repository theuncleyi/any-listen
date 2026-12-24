<script lang="ts">
  import type { Snippet } from 'svelte'
  import Popup from '@/components/base/Popup.svelte'
  import type { WheelEventHandler } from 'svelte/elements'
  const {
    autoshow = true,
    children,
    content,
    onwheel,
    'aria-label': arialabel,
    debug,
    height,
    maxheight,
    ontransitionend,
    onvisible,
    btncls,
  }: {
    children: Snippet
    content: Snippet
    btncls?: boolean
    debug?: boolean
    height?: string
    maxheight?: number
    onwheel?: WheelEventHandler<HTMLButtonElement>
    autoshow?: boolean
    'aria-label': string
    ontransitionend?: (visible: boolean) => void
    onvisible?: (visible: boolean) => void
  } = $props()

  let visible = $state(false)
  let domBtn = $state<HTMLElement | null>(null)

  const handleShowPopup = (evt: MouseEvent) => {
    evt.stopPropagation()
    if (visible) {
      // 再次点击同一按钮：收起已展开的弹层
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      visible = false
      onvisible?.(visible)
      return
    }
    handlMsEnter()
  }

  let timeout: number | null = null
  const handlMsEnter = () => {
    if (timeout) {
      clearTimeout(timeout)
      timeout = null
    }
    if (visible) return
    timeout = setTimeout(() => {
      visible = true
      onvisible?.(visible)
    }, 100)
  }
  const handlMsLeave = () => {
    if (debug) return
    if (timeout) {
      clearTimeout(timeout)
      timeout = null
    }
    if (!visible) return
    timeout = setTimeout(() => {
      timeout = null
      visible = false
      onvisible?.(visible)
    }, 100)
  }

  export const hide = () => {
    visible = false
    onvisible?.(visible)
  }

  // 点击弹层/按钮以外的区域时收起（手机端没有 hover/mouseleave 可用）
  $effect(() => {
    if (!visible) return
    const handleDocClick = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (domBtn?.contains(target)) return
      if ((target as Element).closest?.('.popup')) return
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      visible = false
      onvisible?.(visible)
    }
    document.addEventListener('click', handleDocClick, true)
    return () => {
      document.removeEventListener('click', handleDocClick, true)
    }
  })
</script>

<button
  bind:this={domBtn}
  class="container"
  class:btn={btncls}
  onclick={handleShowPopup}
  onmouseenter={() => {
    if (!autoshow) return
    handlMsEnter()
  }}
  onmouseleave={() => {
    if (!autoshow) return
    handlMsLeave()
  }}
  aria-label={arialabel}
  {onwheel}
>
  {@render children()}
  <Popup
    {visible}
    {height}
    {maxheight}
    btnel={domBtn}
    ontransitionend={() => {
      ontransitionend?.(visible)
    }}
    onmouseenter={handlMsEnter}
    onmouseleave={handlMsLeave}
  >
    {@render content()}
  </Popup>
</button>

<style lang="less">
  .container {
    position: relative;
    display: inline-block;
    padding: 0;
    background-color: transparent;
    border: none;

    &.btn {
      flex: none;
      width: var(--size, 1.6rem);
      aspect-ratio: 1 / 1;
      padding: 0.25em;
      font-size: 14px;
      color: var(--btn-font, var(--color-button-font));
      cursor: pointer;
      background-color: var(--color-button-background);
      border-radius: @form-radius;
      // outline: none;
      transition: @transition-normal;
      transition-property: background-color, opacity;
      &:hover {
        background-color: var(--color-button-background-hover);
      }
      &:active {
        background-color: var(--color-button-background-active);
      }

      :global(svg) {
        width: 100%;
        height: 100%;
      }
    }
  }
</style>
