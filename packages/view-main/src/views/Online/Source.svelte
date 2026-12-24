<script lang="ts">
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { extT } from '@/modules/extension/i18n'
  import { t } from '@/plugins/i18n'
  import type { SourceType } from './shared.svelte'

  let {
    list,
    active,
    onchange,
    collapsible = false,
  }: {
    list: SourceType[]
    active?: string
    onchange: (source: SourceType) => void
    /** 可展开/收起（默认收起） */
    collapsible?: boolean
  } = $props()

  let expanded = $state(false)
</script>

<div class="source-list" class:collapsible class:expanded={collapsible && expanded} class:collapsed={collapsible && !expanded}>
  {#if collapsible}
    <button
      type="button"
      class="source-toggle"
      aria-label={$t('online__source_list')}
      aria-expanded={expanded}
      onclick={() => (expanded = !expanded)}
    >
      <span class="source-toggle-text">{$t('online__source_list')}</span>
      <span class="source-toggle-arrow" aria-hidden="true">{expanded ? '‹' : '›'}</span>
    </button>
  {/if}
  {#if !collapsible || expanded}
    <div class="list" {@attach verticalScrollbar({ offset: '0', scrollbarWidth: '0.4rem' })}>
      {#each list as source (source.sId)}
        <div
          role="button"
          tabindex="0"
          class="list-item"
          class:active={source.sId == active}
          aria-label={$extT(source.extensionId, source.name)}
          onkeydown={(e) => {
            if (e.key === 'Enter') {
              onchange(source)
            }
          }}
          onclick={() => {
            if (source.sId == active) return
            onchange(source)
          }}
        >
          {#if source.sId == active}
            <SvgIcon name="angle-right-solid" />
          {/if}
          {$extT(source.extensionId, source.name)}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style lang="less">
  .source-list {
    flex: none;
    width: 15%;
    min-width: 50px;
    max-width: 200px;
    margin-bottom: 12px;
    margin-left: 12px;
    overflow: hidden;
    // border-right: 1px solid var(--color-border);
    background-color: var(--color-primary-light-300-alpha-900);
    border-radius: @radius-border;
    // border-top-left-radius: 8px;
    // border-top-right-radius: 8px;
    // border-bottom-right-radius: 8px;

    .list {
      height: 100%;
    }
    .list-item {
      position: relative;
      display: block;
      padding: 0 10px;
      font-size: 13px;
      line-height: 36px;
      background-color: transparent;
      border-radius: @radius-border;
      transition: 0.3s ease;
      transition-property: color, background-color;
      .mixin-ellipsis-1();

      &:hover:not(.active) {
        cursor: pointer;
        background-color: var(--color-primary-background-hover);
      }
      &.active {
        // background-color:
        color: var(--color-primary);
      }

      & > :global(svg) {
        width: 0.9em;
        height: 0.9em;
        margin-left: -0.45em;
        vertical-align: -0.05em;
      }
    }
  }

  /* 可折叠音源列表：默认收起成一条竖向小按钮，点开显示音源列表 */
  .source-list.collapsible {
    display: flex;
    flex-flow: column nowrap;
    width: 36px;
    min-width: 36px;
    max-width: 36px;
    overflow: visible;
    background-color: transparent;
    transition:
      width 0.22s ease,
      max-width 0.22s ease;

    .list {
      flex: auto;
      min-height: 0;
      height: auto;
    }
    .source-toggle {
      display: flex;
      flex-flow: column nowrap;
      gap: 6px;
      align-items: center;
      justify-content: center;
      width: 100%;
      padding: 14px 0;
      font-size: 12px;
      font-weight: 600;
      color: var(--color-font-label);
      letter-spacing: 3px;
      cursor: pointer;
      background-color: var(--color-primary-light-300-alpha-900);
      border: none;
      border-radius: @radius-border;
      transition: background-color 0.2s ease;

      &:active {
        background-color: var(--color-primary-light-400-alpha-800);
      }
    }
    .source-toggle-text {
      writing-mode: vertical-rl;
    }
    .source-toggle-arrow {
      font-size: 13px;
      line-height: 1;
      letter-spacing: 0;
    }
    &.expanded {
      width: 96px;
      min-width: 96px;
      max-width: 96px;
      overflow: hidden;
      background-color: var(--color-primary-light-300-alpha-900);

      .source-toggle {
        flex-flow: row nowrap;
        gap: 2px;
        padding: 9px 4px;
        letter-spacing: 1px;
        background-color: transparent;
        border-radius: 0;
        border-bottom: 1px solid var(--color-border);
      }
      .source-toggle-text {
        writing-mode: horizontal-tb;
      }
    }
    /* 收起时不占布局位置：悬浮成一条小标签，让右侧排行榜占满宽度 */
    &.collapsed {
      position: absolute;
      top: 2px;
      left: 8px;
      z-index: 6;
      width: 26px;
      min-width: 26px;
      max-width: 26px;
      margin: 0;
      overflow: hidden;
      box-shadow: 0 4px 14px rgb(0 0 0 / 18%);
      border-radius: @radius-border;

      .source-toggle {
        padding: 10px 0;
        font-size: 11px;
        letter-spacing: 2px;
        border-radius: @radius-border;
      }
    }
  }

  @media (max-width: 900px) {
    .source-list {
      width: 20%;
      min-width: 70px;
      max-width: 110px;
      margin-left: 8px;

      .list-item {
        padding: 0 6px;
        font-size: 12px;
        line-height: 34px;
      }
      &.collapsible {
        width: 34px;
        min-width: 34px;
        max-width: 34px;
        &.expanded {
          width: 92px;
          min-width: 92px;
          max-width: 92px;
        }
        &.collapsed {
          left: 6px;
          width: 24px;
          min-width: 24px;
          max-width: 24px;
        }
      }
    }
  }
</style>
