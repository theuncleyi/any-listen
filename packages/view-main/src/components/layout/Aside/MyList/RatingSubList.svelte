<script lang="ts">
  import { location, push } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import { useRatings } from '@/modules/rating/reactive.svelte'
  import { ratingState } from '@/modules/rating/state.svelte'
  import { toggleRatingFilter } from '@/modules/rating/actions'

  const ratings = useRatings()

  const visibleGroups = $derived(ratings.groups.filter((group) => group.songs.length > 0))

  const handleToggle = (key: string) => {
    toggleRatingFilter(key)
    if ($location !== '/rating') void push('/rating')
  }
</script>

<div class="rating-sub-list">
  {#each visibleGroups as group (group.key)}
    <button
      class="rating-sub-item"
      class:selected={ratingState.selected.includes(group.key)}
      onclick={() => handleToggle(group.key)}
    >
      <span class="rating-name">{group.label}</span>
      <span class="rating-count">{$t('artist_song_count', { count: group.songs.length })}</span>
    </button>
  {/each}
</div>

<style lang="less">
  .rating-sub-list {
    display: flex;
    flex-flow: column nowrap;
    padding: 2px 0 4px 28px;
  }

  .rating-sub-item {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 6px 12px;
    border: none;
    border-radius: @radius-border;
    background-color: transparent;
    color: var(--color-font);
    font-size: 13px;
    text-align: left;
    cursor: pointer;

    &:hover {
      background-color: var(--color-primary-background-hover);
    }

    &.selected {
      color: var(--color-primary);
      background-color: var(--color-primary-background);
    }
  }

  .rating-name {
    .mixin-ellipsis-1();
    min-width: 0;
  }

  .rating-count {
    flex: none;
    font-size: 11px;
    color: var(--color-400);
  }
</style>
