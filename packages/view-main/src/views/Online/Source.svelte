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
    /** 顶部横排标签模式（首页用：不占侧栏宽度、不遮挡内容） */
    chips = false,
  }: {
    list: SourceType[]
    active?: string
    onchange: (source: SourceType) => void
    chips?: boolean
  } = $props()
</script>

{#if chips}
  <div class="source-chips" role="tablist" aria-label={$t('online__source_list')}>
    {#each list as source (source.sId)}
      <button
        type="button"
        role="tab"
        aria-selected={source.sId == active}
        class="source-chip"
        class:active={source.sId == active}
        onclick={() => {
          if (source.sId == active) return
          onchange(source)
        }}
      >
        {$extT(source.extensionId, source.name)}
      </button>
    {/each}
  </div>
{:else}
  <div class="source-list">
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
  </div>
{/if}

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

  /* 顶部横排音源标签（首页）：一行内展示，不占侧栏宽度也不遮挡榜单 */
  .source-chips {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: center;
    padding: 2px 12px 6px;
    overflow-x: auto;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }
  .source-chip {
    flex: none;
    padding: 5px 12px;
    font-size: 12px;
    color: var(--color-font-label);
    white-space: nowrap;
    cursor: pointer;
    background-color: var(--color-primary-background);
    border: 1px solid transparent;
    border-radius: 999px;
    transition:
      background-color @transition-fast,
      color @transition-fast;

    &:hover {
      background-color: var(--color-primary-background-hover);
    }
    &.active {
      font-weight: 600;
      color: var(--color-primary);
      background-color: var(--color-primary-light-300-alpha-900);
      border-color: var(--color-primary-alpha-700);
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
    }
    .source-chips {
      padding: 2px 8px 6px;
    }
  }
</style>
