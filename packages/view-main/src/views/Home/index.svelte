<script lang="ts">
  import Image from '@/components/base/Image.svelte'
  import { t } from '@/plugins/i18n'
  import { LIST_IDS } from '@any-listen/common/constants'
  import { getListMusics } from '@/modules/musicLibrary/actions'
  import { musicLibraryEvent } from '@/modules/musicLibrary/store/event'
  import { playList } from '@/modules/player/store/actions'
  import { homeState } from '@/modules/home/state.svelte'
  import { getSourceId, useResourceList, type SourceType } from '@/views/Online/shared.svelte'
  import Source from '@/views/Online/Source.svelte'
  import TopSongsList from '@/views/Online/TopSongs/list/List.svelte'

  // ---- 页首「继续听」：最近播放过的歌 ----
  let recentList = $state.raw<AnyListen.Music.MusicInfo[]>([])
  $effect(() => {
    let disposed = false
    const load = () => {
      void getListMusics(LIST_IDS.LAST_PLAYED)
        .then((_list) => {
          if (disposed) return
          recentList = _list.slice(0, 5)
        })
        .catch(() => {})
    }
    load()
    const unsub = musicLibraryEvent.on('listMusicChanged', (ids) => {
      if (ids.includes(LIST_IDS.LAST_PLAYED)) load()
    })
    const unsub2 = musicLibraryEvent.on('listMusicUpdated', (updateInfo) => {
      if (updateInfo.has(LIST_IDS.LAST_PLAYED)) load()
    })
    return () => {
      disposed = true
      unsub()
      unsub2()
    }
  })

  const playRecent = async (index: number) => {
    const target = recentList[index]
    if (!target) return
    const fullList = await getListMusics(LIST_IDS.LAST_PLAYED)
    const idx = fullList.findIndex((m) => m.id === target.id)
    if (idx < 0) return
    // 在新首页主动播放：唤起底部播放条
    homeState.showPlayerBar = true
    void playList(LIST_IDS.LAST_PLAYED, fullList, idx)
  }

  // ---- 网易音乐排行榜（左侧音源列表默认收起） ----
  const resourceList = useResourceList('topSongs')
  const sList = $derived<SourceType[]>(
    resourceList.val.topSongs?.map((s) => ({ ...s, sId: getSourceId(s) })) ?? []
  )
  let activeSId = $state<string | null>(null)
  const activeSource = $derived(
    (activeSId ? sList.find((s) => s.sId === activeSId) : undefined) ??
      sList.find((s) => /网易|\bwy\b/i.test(`${s.name} ${s.id}`)) ??
      sList[0]
  )
</script>

<div class="view-container home-page">
  {#if recentList.length}
    <section class="home-continue">
      <div class="continue-title">{$t('home__continue_listen')}</div>
      <div class="continue-list">
        {#each recentList as item, index (item.id)}
          <button type="button" class="continue-card" aria-label={item.name} onclick={() => void playRecent(index)}>
            <div class="continue-cover">
              <Image src={item.meta.picUrl} icon="music" />
            </div>
            <div class="continue-info">
              <span class="continue-name">{item.name}</span>
              <span class="continue-singer">{item.singer}</span>
            </div>
          </button>
        {/each}
      </div>
    </section>
  {/if}
  <div class="home-main">
    {#if sList.length}
      <Source
        list={sList}
        active={activeSource?.sId}
        collapsible
        onchange={(source) => {
          activeSId = source.sId
        }}
      />
    {/if}
    {#if activeSource}
      <TopSongsList source={activeSource} />
    {/if}
  </div>
</div>

<style lang="less">
  .home-page {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-height: 0;
    overflow: hidden;
  }
  .home-continue {
    flex: none;
    padding: 8px 12px 0;
  }
  .continue-title {
    padding-left: 2px;
    margin-bottom: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-font);
  }
  .continue-list {
    display: flex;
    flex-flow: row nowrap;
    gap: 8px;
    padding-bottom: 8px;
    overflow-x: auto;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }
  .continue-card {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: center;
    width: 164px;
    padding: 6px;
    color: inherit;
    text-align: left;
    cursor: pointer;
    background-color: var(--color-primary-background);
    border: none;
    border-radius: @radius-border;
    transition: background-color @transition-fast;

    &:hover {
      background-color: var(--color-primary-background-hover);
    }
    &:active {
      background-color: var(--color-primary-background-active);
    }
  }
  .continue-cover {
    flex: none;
    width: 40px;
    height: 40px;
    overflow: hidden;
    border-radius: 4px;

    :global(.pic) {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }
  .continue-info {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 2px;
    min-width: 0;
  }
  .continue-name {
    overflow: hidden;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-font);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .continue-singer {
    overflow: hidden;
    font-size: 11px;
    color: var(--color-font-label);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .home-main {
    position: relative;
    display: flex;
    flex: auto;
    flex-flow: row nowrap;
    min-height: 0;
    padding-top: 4px;
  }
</style>
