<script lang="ts">
  import MusicList from '@/components/common/MusicList/MusicList.svelte'
  import { query, replace } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import { getListMusics } from '@/modules/musicLibrary/actions'
  import { musicLibraryEvent } from '@/modules/musicLibrary/store/event'
  import type { ListInfo } from '@/components/common/MusicList/type'
  import { useListCover, userListInited, userListsAll } from '@/modules/musicLibrary/reactive.svelte'
  import { dateFormat } from '@/shared'
  import {
    getListScrollPosition,
    saveListScrollPosition,
    userListExist,
    sortListMusics,
    getListPrevSelectId,
    saveListPrevSelectId,
  } from '@/modules/musicLibrary/store/actions'
  import { type ComponentExports, tick, untrack } from 'svelte'
  import { LIST_IDS } from '@any-listen/common/constants'
  import { resourceList } from '@/modules/extension/reactive.svelte'
  import { LIST_PIC_ICON } from '@/shared/constants'
  import { syncUserList } from '@/shared/ipc/list'
  import LocalLibraryTools from '@/components/apis/localLibraryTools/App.svelte'

  let list = $state.raw<AnyListen.Music.MusicInfo[]>([])
  let musicList = $state<ComponentExports<typeof MusicList> | null>(null)
  let toolsVisible = $state(false)

  const getTargetActiveListInfo = (allList: typeof $userListsAll, activeId: string) => {
    return allList.find((l) => l.id == activeId)
  }
  const buildActiveListInfo = (
    resourceList: AnyListen.Extension.ResourceList,
    info?: AnyListen.List.MyListInfo,
    listCover?: string | null
  ) => {
    if (!info) return undefined
    switch (info.type) {
      case 'default':
      case 'general':
        return {
          id: info.id,
          name: info.name,
          createTime: info.type == 'default' ? '' : dateFormat(info.meta.createTime, 'Y-M-D'),
          playCount: info.meta.playCount,
          pic: info.type == 'default' ? '' : info.meta.pic || listCover || '',
          picIcon: LIST_PIC_ICON[info.id as keyof typeof LIST_PIC_ICON],
          type: info.type,
        } satisfies ListInfo
      case 'local':
        return {
          id: info.id,
          name: info.name,
          createTime: dateFormat(info.meta.createTime, 'Y-M-D'),
          playCount: info.meta.playCount,
          pic: info.meta.pic || listCover || '',
          type: info.type,
          listMeta: {
            deviceId: info.meta.deviceId,
          },
          getSortTimeFn() {
            return async (list, type) => {
              return sortListMusics(info.id, list, type)
            }
          },
        } satisfies ListInfo
      case 'online':
      case 'remote':
        return {
          id: info.id,
          name: info.name,
          createTime: dateFormat(info.meta.createTime, 'Y-M-D'),
          playCount: info.meta.playCount,
          pic: info.meta.pic || listCover || '',
          type: info.type,
          listMeta: {
            extensionId: info.meta.extensionId,
            source: info.meta.source,
          },
          getSortTimeFn() {
            if (
              info.type === 'remote' &&
              resourceList.listProvider.find((l) => l.extensionId === info.meta.extensionId && l.id === info.meta.source)
                ?.fileSortable
            ) {
              return async (list, type) => {
                return sortListMusics(info.id, list, type)
              }
            }
            return null
          },
        } satisfies ListInfo
    }
  }
  const targetListInfo = $derived(getTargetActiveListInfo($userListsAll, $query.id))
  const listCover = $derived(useListCover(targetListInfo))
  const listInfo = $derived(buildActiveListInfo($resourceList, targetListInfo, listCover.val))

  let currentId = ''
  const handleScroll = (pos: number) => {
    if (!currentId) return
    void saveListScrollPosition(currentId, pos)
  }
  const refreshLocalList = async () => {
    const id = currentId
    if (!id) return
    try {
      await syncUserList(id)
    } catch {}
    const latest = await getListMusics(id).catch(() => null)
    if (latest && currentId === id) list = [...latest]
  }
  $effect(() => {
    if (listInfo?.type !== 'local') return
    const handler = () => void refreshLocalList()
    window.addEventListener('anylisten-local-list-refresh', handler)
    return () => window.removeEventListener('anylisten-local-list-refresh', handler)
  })

  $effect(() => {
    const id = $query.id
    if (id != currentId) {
      currentId = id
      untrack(() => {
        const musicId = $query.mid
        if (!id) return
        void Promise.all([getListMusics(id), getListScrollPosition(id)]).then(([_list, pos]) => {
          // a slow response for a previous list must not overwrite the current view
          if (id != currentId) return
          list = _list
          void tick().then(() => {
            let idx = -1
            if (musicId) {
              idx = _list.findIndex((m) => m.id == musicId)
              void replace(`/library?id=${id}`)
            }
            if (idx < 0) {
              musicList?.setScrollPosition(pos)
            } else {
              musicList?.setScrollIndex(idx)
            }
          })
        })
      })
    }
    const unsub = musicLibraryEvent.on('listMusicChanged', (ids) => {
      if (!ids.includes(id) || !userListExist(id)) return
      void getListMusics(id).then((_list) => {
        list = [..._list]
      })
    })
    const unsub2 = musicLibraryEvent.on('listMusicUpdated', (updateInfo) => {
      if (!updateInfo.has(id) || !userListExist(id)) return
      void getListMusics(id).then((_list) => {
        list = [..._list]
      })
    })

    return () => {
      unsub()
      unsub2()
    }
  })

  $effect(() => {
    const id = $query.id
    if (!$userListInited) return
    if (id && $userListsAll.some((l) => l.id == id)) {
      void saveListPrevSelectId(id)
    } else {
      void getListPrevSelectId().then((prevId) => {
        if (!prevId || $userListsAll.every((l) => l.id != prevId)) prevId = LIST_IDS.LAST_PLAYED
        void replace(`/library?id=${prevId}`)
      })
    }
  })
</script>

<div class="view-container container">
  {#if listInfo}
    <MusicList
      bind:this={musicList}
      listinfo={listInfo}
      {list}
      onscroll={handleScroll}
      onrefresh={listInfo.type === 'local' ? () => void refreshLocalList() : undefined}
      ontools={listInfo.type === 'local' ? () => (toolsVisible = true) : undefined}
    />
    {#if listInfo.type === 'local'}
      <LocalLibraryTools
        bind:visible={toolsVisible}
        listinfo={listInfo}
        {list}
        onchanged={() => void refreshLocalList()}
        onrefresh={() => void refreshLocalList()}
      />
    {/if}
  {/if}
</div>

<style lang="less">
  .container {
    position: relative;
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    // border-right: 1px solid var(--color-border);
    // background: #fff;
    // overflow: hidden;
    :global(.slider-content) {
      width: 200px;
    }
  }
  // .list {
  //   flex: auto;
  // }

  .continue-listen {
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
    padding-bottom: 6px;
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
    width: 38px;
    height: 38px;
    :global(.pic) {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: @radius-border;
    }
  }
  .continue-info {
    display: flex;
    flex-flow: column nowrap;
    min-width: 0;
  }
  .continue-name {
    font-size: 13px;
    .mixin-ellipsis-1();
  }
  .continue-singer {
    margin-top: 2px;
    font-size: 11px;
    color: var(--color-font-label);
    .mixin-ellipsis-1();
  }
  /* ---- 首页视觉增强：问候 + 大搜索 ---- */
  .home-hero {
    position: relative;
    flex: none;
    padding: 16px 16px 14px;
    margin: 8px 12px 4px;
    overflow: hidden;
    background:
      radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--color-primary) 26%, transparent), transparent 60%),
      radial-gradient(100% 120% at 100% 100%, color-mix(in srgb, #14b8a6 22%, transparent), transparent 62%),
      color-mix(in srgb, var(--color-content-background) 78%, transparent);
    border: 1px solid color-mix(in srgb, var(--color-font) 10%, transparent);
    border-radius: 22px;
    box-shadow:
      0 16px 40px rgb(0 0 0 / 14%),
      0 2px 8px rgb(0 0 0 / 8%);
    -webkit-backdrop-filter: blur(22px) saturate(160%);
    backdrop-filter: blur(22px) saturate(160%);
    animation: hero-enter 0.5s cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .hero-greeting {
    animation: hero-enter 0.55s cubic-bezier(0.22, 1, 0.36, 1) 0.05s both;
  }
  .hero-title {
    margin: 0;
    font-size: 19px;
    font-weight: 700;
    line-height: 1.3;
    letter-spacing: -0.01em;
  }
  .hero-sub {
    margin: 4px 0 0;
    font-size: 12px;
    color: var(--color-font-label);
    opacity: 0.8;
  }
  .hero-search {
    display: flex;
    gap: 8px;
    align-items: center;
    height: 42px;
    padding: 0 12px;
    margin-top: 12px;
    background: color-mix(in srgb, var(--color-content-background) 70%, transparent);
    border: 1px solid color-mix(in srgb, var(--color-font) 10%, transparent);
    border-radius: 999px;
    box-shadow:
      inset 0 1px 2px rgb(0 0 0 / 6%),
      0 6px 18px rgb(0 0 0 / 8%);
    animation: hero-enter 0.55s cubic-bezier(0.22, 1, 0.36, 1) 0.1s both;
    transition:
      border-color 0.2s ease,
      box-shadow 0.2s ease;
    &:focus-within {
      border-color: color-mix(in srgb, var(--color-primary) 50%, transparent);
      box-shadow:
        0 0 0 3px color-mix(in srgb, var(--color-primary) 18%, transparent),
        0 8px 22px rgb(0 0 0 / 10%);
    }
  }
  .hero-search-icon {
    display: flex;
    flex: none;
    align-items: center;
    font-size: 16px;
    color: var(--color-font-label);
    opacity: 0.7;
  }
  .hero-search-input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    font-size: 14px;
    color: var(--color-font);
    background: transparent;
    border: none;
    outline: none;
  }
  .hero-search-go {
    flex: none;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-primary-font, #fff);
    cursor: pointer;
    background: var(--color-primary);
    border: none;
    border-radius: 999px;
    transition:
      transform 0.16s ease,
      opacity 0.2s ease;
    &:active {
      transform: scale(0.94);
    }
  }
  @keyframes hero-enter {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.985);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }
  @media (max-width: 900px) {
    .home-hero {
      padding: 13px 13px 12px;
      margin: 6px 10px 4px;
      border-radius: 18px;
    }
    .hero-title {
      font-size: 16px;
    }
  }
</style>
