<script lang="ts">
  import Image from '@/components/base/Image.svelte'
  import MusicHeartBtn from '@/components/common/MusicHeartBtn.svelte'
  import StarRating from '@/components/common/StarRating.svelte'
  import { getListMusics } from '@/modules/musicLibrary/actions'
  import { userListsAll } from '@/modules/musicLibrary/reactive.svelte'
  import { playList } from '@/modules/player/store/actions'
  import { setRating } from '@/modules/rating/actions'
  import { ratingState } from '@/modules/rating/state.svelte'
  import { t } from '@/plugins/i18n'
  import { LIST_IDS } from '@any-listen/common/constants'
  import { get } from 'svelte/store'
  import { untrack } from 'svelte'

  let { text = '' }: { text?: string } = $props()

  let matches = $state.raw<AnyListen.Music.MusicInfo[]>([])
  let requestId = 0

  const collectLocalSongs = async (): Promise<AnyListen.Music.MusicInfo[]> => {
    const lists = get(userListsAll).filter((l) => l.type === 'local')
    const results = await Promise.all([
      ...lists.map((l) => getListMusics(l.id).catch(() => [] as AnyListen.Music.MusicInfo[])),
      getListMusics(LIST_IDS.LOVE).catch(() => [] as AnyListen.Music.MusicInfo[]),
    ])
    const seen = new Set<string>()
    const songs: AnyListen.Music.MusicInfo[] = []
    for (const list of results) {
      for (const m of list) {
        if (seen.has(m.id)) continue
        seen.add(m.id)
        songs.push(m)
      }
    }
    return songs
  }

  $effect(() => {
    const q = (text ?? '').trim().toLowerCase()
    const id = ++requestId
    if (!q) {
      matches = []
      return
    }
    untrack(() => {
      const tokens = q.split(/\s+/).filter(Boolean)
      void collectLocalSongs()
        .then((songs) => {
          if (id !== requestId) return
          matches = songs
            .filter((m) => {
              const hay = `${m.name ?? ''} ${m.singer ?? ''} ${m.meta.albumName ?? ''}`.toLowerCase()
              return tokens.every((tk) => hay.includes(tk))
            })
            .slice(0, 50)
        })
        .catch(() => {
          if (id === requestId) matches = []
        })
    })
  })

  const play = (index: number) => {
    const list = matches
    if (!list.length) return
    void playList('local_search', list, index, true)
  }
</script>

{#if matches.length}
  <div class="local-results">
    <div class="lr-head">
      <span class="lr-title">{$t('search__local_results')}</span>
      <span class="lr-count">{$t('search__local_count', { count: matches.length })}</span>
    </div>
    <div class="lr-list">
      {#each matches as music, index (music.id)}
        <div
          class="lr-row"
          role="button"
          tabindex="0"
          aria-label={music.name}
          onclick={() => play(index)}
          onkeydown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              play(index)
            }
          }}
        >
          <div class="lr-cover">
            <Image src={music.meta.picUrl} icon="music" />
          </div>
          <div class="lr-meta">
            <p class="lr-name">{music.name}</p>
            <p class="lr-singer">{music.singer}{#if music.meta.albumName} · {music.meta.albumName}{/if}</p>
          </div>
          <div class="lr-ops">
            <MusicHeartBtn musicinfo={music} min />
            {#if music.isLocal}
              <StarRating
                value={ratingState.ratings[music.id] ?? 0}
                onchange={(value) => void setRating(music.id, value)}
                size="14px"
              />
            {/if}
          </div>
        </div>
      {/each}
    </div>
  </div>
{/if}

<style lang="less">
  .local-results {
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    max-height: 44%;
    padding: 4px 12px 0;
    overflow: hidden;
    border-bottom: 1px solid var(--color-primary-light-300-alpha-700);
  }
  .lr-head {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: baseline;
    padding: 4px 2px 6px;
  }
  .lr-title {
    font-size: 13px;
    font-weight: 600;
  }
  .lr-count {
    font-size: 12px;
    color: var(--color-font-label);
  }
  .lr-list {
    flex: auto;
    min-height: 0;
    overflow-y: auto;
  }
  .lr-row {
    display: flex;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    padding: 6px 4px;
    cursor: pointer;
    border-radius: @radius-border;
    transition: background-color @transition-fast;
    &:hover {
      background-color: var(--color-primary-background-hover);
    }
    &:active {
      background-color: var(--color-primary-background-active);
    }
  }
  .lr-cover {
    flex: none;
    width: 40px;
    height: 40px;
    :global(.pic) {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: @radius-border;
    }
  }
  .lr-meta {
    flex: auto;
    min-width: 0;
  }
  .lr-name {
    font-size: 14px;
    .mixin-ellipsis-1();
  }
  .lr-singer {
    margin-top: 2px;
    font-size: 12px;
    color: var(--color-font-label);
    .mixin-ellipsis-1();
  }
  .lr-ops {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 4px;
    align-items: center;
    :global(.music-heart-btn .btn) {
      width: 30px;
      height: 30px;
    }
  }
</style>
