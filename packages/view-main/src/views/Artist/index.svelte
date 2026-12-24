<script lang="ts">
  import { onMount } from 'svelte'
  import MusicList from '@/components/common/MusicList/MusicList.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import type { ListInfo } from '@/components/common/MusicList/type'
  import { query, push, replace } from '@/plugins/routes'
  import { t, i18n } from '@/plugins/i18n'
  import { useArtists } from '@/modules/artist/reactive.svelte'
  import { getArtistImages, setArtistImage } from '@/shared/ipc/list'
  import showImagePicker from '@/components/apis/imagePickerModal'
  import { showNotify } from '@/components/apis/notify'

  const artists = useArtists()

  const currentArtist = $derived($query.name ?? '')
  const currentSongs = $derived(artists.singers.find((s) => s.name === currentArtist)?.songs ?? [])

  let artistImages = $state<Record<string, string>>({})

  onMount(() => {
    void getArtistImages()
      .then((map) => {
        artistImages = map
      })
      .catch(() => {})
  })

  const currentImage = $derived(artistImages[currentArtist] ?? null)

  const listInfo = $derived.by(() => {
    return {
      id: artists.rootListId,
      name: currentArtist,
      type: 'default',
      count: currentSongs.length,
      pic: currentImage ?? undefined,
    } satisfies ListInfo
  })

  const handlePickImage = async () => {
    if (!currentArtist) return
    const url = await showImagePicker({ query: currentArtist, kind: 'artist' })
    if (!url) return
    try {
      const local = await setArtistImage(currentArtist, url)
      artistImages[currentArtist] = local
    } catch {
      showNotify(i18n.t('artist_image__set_failed'))
    }
  }

  const goArtist = (name: string) => {
    void push(`/artist?name=${encodeURIComponent(name)}`)
  }
  const goBack = () => {
    void replace('/artist')
  }
</script>

<div class="view-container container">
  {#if currentArtist}
    <div class="artist-header">
      <button class="back-btn" aria-label={$t('btn_back')} onclick={goBack}><SvgIcon name="back" /></button>
      <span class="artist-title">{currentArtist}</span>
    </div>
    <MusicList listinfo={listInfo} list={currentSongs} onpicclick={handlePickImage} />
  {:else}
    <div class="artist-header">
      <span class="artist-title">{$t('list_name__artist')}</span>
    </div>
    {#if artists.loaded && !artists.singers.length}
      <div class="empty">{$t('artist_empty_tip')}</div>
    {:else}
      <div class="singer-list">
        {#each artists.singers as s (s.name)}
          <button class="singer-item" onclick={() => goArtist(s.name)}>
            <span class="singer-name">{s.name}</span>
            <span class="singer-count">{$t('artist_song_count', { count: s.songs.length })}</span>
          </button>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style lang="less">
  .container {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-height: 0;
  }

  .artist-header {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    gap: 8px;
    padding: 12px 16px;
    font-size: 16px;
  }

  .back-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: @radius-border;
    background-color: transparent;
    color: var(--color-font);
    cursor: pointer;
    &:hover {
      background-color: var(--color-primary-background-hover);
    }
  }

  .artist-title {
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

  .singer-list {
    flex: auto;
    min-height: 0;
    overflow-y: auto;
    padding: 0 6px;
  }

  .singer-item {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 10px 12px;
    border: none;
    border-radius: @radius-border;
    background-color: transparent;
    color: var(--color-font);
    font-size: 14px;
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
    margin-left: 12px;
    font-size: 12px;
    color: var(--color-400);
  }
</style>
