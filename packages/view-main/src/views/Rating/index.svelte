<script lang="ts">
  import MusicList from '@/components/common/MusicList/MusicList.svelte'
  import { i18n, t } from '@/plugins/i18n'
  import { useRatings } from '@/modules/rating/reactive.svelte'
  import { ratingState } from '@/modules/rating/state.svelte'

  const ratings = useRatings()

  const selectedLabels = $derived(
    ratings.groups.filter((group) => ratingState.selected.includes(group.key)).map((group) => group.label)
  )
  const songs = $derived(ratings.selectedSongs)
  const listInfo = $derived({
    id: ratings.rootListId,
    name: selectedLabels.length
      ? `${i18n.t('list_name__rating')} · ${selectedLabels.join(' + ')}`
      : i18n.t('list_name__rating'),
    type: 'default' as const,
    count: songs.length,
    pic: undefined,
  })
</script>

<div class="view-container container">
  <div class="rating-header">
    <span class="rating-title">{listInfo.name}</span>
  </div>
  {#if !ratingState.selected.length}
    <div class="empty">{$t('rating_filter_empty_tip')}</div>
  {:else}
    <MusicList listinfo={listInfo} list={songs} />
  {/if}
</div>

<style lang="less">
  .container {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-height: 0;
  }

  .rating-header {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    padding: 12px 16px;
    font-size: 16px;
  }

  .rating-title {
    .mixin-ellipsis-1();
    font-weight: 500;
  }

  .empty {
    display: flex;
    flex: auto;
    align-items: center;
    justify-content: center;
    padding: 40px;
    font-size: 14px;
    color: var(--color-400);
  }
</style>
