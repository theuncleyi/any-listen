<script lang="ts">
  import { push } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import { useArtists } from '@/modules/artist/reactive.svelte'

  const artists = useArtists()

  const goArtist = (name: string) => {
    void push(`/artist?name=${encodeURIComponent(name)}`)
  }
</script>

{#if artists.singers.length}
  <div class="artist-sub-list">
    {#each artists.singers as s (s.name)}
      <button class="artist-sub-item" onclick={() => goArtist(s.name)}>
        <span class="singer-name">{s.name}</span>
        <span class="singer-count">{$t('artist_song_count', { count: s.songs.length })}</span>
      </button>
    {/each}
  </div>
{:else if artists.loaded}
  <div class="artist-sub-list">
    <div class="artist-sub-tip">{$t('artist_empty_tip')}</div>
  </div>
{/if}

<style lang="less">
  .artist-sub-list {
    display: flex;
    flex-flow: column nowrap;
    padding: 2px 0 4px 28px;
  }

  .artist-sub-tip {
    padding: 6px 12px;
    font-size: 12px;
    color: var(--color-400);
  }

  .artist-sub-item {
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
  }

  .singer-name {
    .mixin-ellipsis-1();
    min-width: 0;
  }

  .singer-count {
    flex: none;
    font-size: 11px;
    color: var(--color-400);
  }
</style>
