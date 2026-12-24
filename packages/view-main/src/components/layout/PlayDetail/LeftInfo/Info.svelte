<script lang="ts">
  import { musicInfo, playMusicInfo } from '@/modules/player/reactive.svelte'
  import { t } from '@/plugins/i18n'
  import StarRating from '@/components/common/StarRating.svelte'
  import { ratingState } from '@/modules/rating/state.svelte'
  import { setRating } from '@/modules/rating/actions'

  const localMusicId = $derived.by(() => {
    const info = $playMusicInfo?.musicInfo
    return info?.isLocal ? info.id : null
  })
  const localExt = $derived.by(() => {
    const info = $playMusicInfo?.musicInfo
    if (!info?.isLocal) return ''
    return ((info.meta as { ext?: string }).ext ?? '').toUpperCase()
  })

  const handleRatingChange = (value: number) => {
    const id = localMusicId
    if (!id) return
    void setRating(id, value)
  }
</script>

<div class="scroll info">
  <p><span>{$t('play_detail.music_name')}</span>{$musicInfo.name}</p>
  <p><span>{$t('play_detail.music_singer')}</span>{$musicInfo.singer}</p>
  {#if $musicInfo.album}
    <p class="album-row"><span>{$t('play_detail.music_album')}</span>{$musicInfo.album}</p>
  {/if}
  {#if localMusicId}
    <div class="local-badges">
      <span class="local-badge gold">{$t('play_detail.local_music')}</span>
      {#if localExt}<span class="local-badge">{localExt}</span>{/if}
    </div>
    <p class="rating-row">
      <span>{$t('music_rating')}</span>
      <StarRating
        value={ratingState.ratings[localMusicId] ?? 0}
        onchange={handleRatingChange}
        size="18px"
      />
    </p>
  {/if}
</div>

<style lang="less">
  .info {
    flex: auto;
    width: var(--content-width);
    // padding-bottom: 15px;
    min-height: 0;
    margin-top: 15px;
    p {
      font-size: 16px;
      line-height: 1.5;
      overflow-wrap: break-word;

      span {
        font-size: 14px;
        color: var(--color-font-label);
      }
    }
    .rating-row {
      display: flex;
      flex-flow: row nowrap;
      gap: 8px;
      align-items: center;
    }
    .local-badges {
      display: flex;
      flex-flow: row wrap;
      gap: 6px;
      margin-top: 10px;
    }
    .local-badge {
      padding: 2px 9px;
      font-size: 11px;
      color: var(--color-font-label);
      letter-spacing: 0.03em;
      background: color-mix(in srgb, var(--color-font) 8%, transparent);
      border: 1px solid color-mix(in srgb, var(--color-font) 12%, transparent);
      border-radius: 999px;
      &.gold {
        color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 12%, transparent);
        border-color: color-mix(in srgb, var(--color-primary) 30%, transparent);
      }
    }
  }
  @media (max-width: 900px) {
    .local-badges {
      display: none;
    }
  }

  @media (max-width: 900px) {
    .info {
      flex: auto;
      width: auto;
      min-width: 0;
      margin-top: 0;
      p {
        font-size: 13px;
        line-height: 1.4;
      }
      > p:not(.rating-row) > span {
        display: none;
      }
      > p:first-child {
        font-size: 15px;
        font-weight: 500;
      }
      .album-row {
        display: none;
      }
      .rating-row {
        gap: 6px;
        :global(.star-rating) {
          --star-size: 24px !important;
        }
      }
    }
  }
</style>
