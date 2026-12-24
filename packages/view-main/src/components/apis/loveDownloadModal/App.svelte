<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import SourceList from '@/components/common/MusicList/List/components/MusicToggleModal/SourceList.svelte'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { t } from '@/plugins/i18n'
  import { extI18n } from '@/modules/extension/i18n'
  import { getSourceId, useResourceList } from '@/views/Online/shared.svelte'
  import { search } from '@/modules/resource/search/music/actions'
  import { buildSourceLabel } from '@any-listen/common/tools'
  import { generateId } from '@any-listen/common/common'
  import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  const resource = useResourceList('search')
  const limit = 30

  const sourceList = $derived(
    resource.val.musicSearch?.map((item) => {
      return {
        ...item,
        sId: getSourceId(item),
      }
    }) ?? []
  )

  let visible = $state(false)
  let target = $state.raw<AnyListen.Music.MusicInfoOnline | null>(null)
  let index = $state(1)
  let total = $state(1)
  let queryText = $state('')
  let activeSource = $state('')
  let lists = $state.raw<Record<string, AnyListen.Music.MusicInfoOnline[]>>({})
  let selected = $state.raw<AnyListen.Music.MusicInfoOnline | null>(null)
  let loading = $state(false)
  let isError = $state(false)
  let sourcePanelOpen = $state(false)
  let searchId = ''
  let promise: [(music: AnyListen.Music.MusicInfoOnline | null) => void, (error: Error) => void] | null = null

  const list = $derived(lists[activeSource] ?? [])
  const noItemLabel = $derived(loading ? $t('list_loading') : isError ? $t('list_error') : $t('no_item'))
  const activeSourceName = $derived.by(() => {
    const source = sourceList.find((item) => item.sId === activeSource)
    return source ? extI18n.t(source.extensionId, source.name) : ''
  })
  const toggleSourcePanel = () => {
    sourcePanelOpen = !sourcePanelOpen
  }

  const getQualityLabel = (item: AnyListen.Music.MusicInfoOnline) => buildSourceLabel(item)[1] ?? ''

  const normalizeTitle = (value: string) =>
    value
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[（(【\[].*?[）)】\]]/g, '')

  const getMatchLevel = (title: string, targetName: string) => {
    const a = normalizeTitle(title)
    const b = normalizeTitle(targetName)
    if (!a || !b) return 0
    if (a === b) return 2
    if (a.includes(b) || b.includes(a)) return 1
    return 0
  }

  const getItemMatchLevel = (item: AnyListen.Music.MusicInfoOnline) => {
    return target ? getMatchLevel(item.name, target.name) : 0
  }

  const QUALITY_RANK = ['128k', '192k', '320k', 'wav', 'flac', 'flac24bit', 'dolby', 'master']

  const getQualityRank = (item: AnyListen.Music.MusicInfoOnline) => {
    const qualitys = item.meta.qualitys
    if (!qualitys) return -1
    let rank = -1
    for (const key of Object.keys(qualitys)) {
      const idx = QUALITY_RANK.indexOf(key)
      if (idx > rank) rank = idx
    }
    return rank
  }

  const handleSourceChange = (source: (typeof sourceList)[number]) => {
    if (source.sId === activeSource) return
    selected = null
    activeSource = source.sId
  }

  const handleSearchMusic = async (source: (typeof sourceList)[number]) => {
    if (!visible || !target) return
    const query = queryText.trim() || target.name
    if (!query) return
    loading = true
    isError = false
    const currentSearchId = generateId()
    searchId = currentSearchId
    const targetName = target.name

    try {
      const { promise } = search(source.extensionId, source.id, query, '', 1, limit)
      const { list: result } = await promise
      if (searchId !== currentSearchId) return
      const sorted = [...result].sort((a, b) => {
        const matchDiff = getMatchLevel(b.name, targetName) - getMatchLevel(a.name, targetName)
        if (matchDiff !== 0) return matchDiff
        return getQualityRank(b) - getQualityRank(a)
      })
      lists = {
        ...lists,
        [source.sId]: sorted,
      }
      isError = false
    } catch (error) {
      console.log(error)
      if (searchId !== currentSearchId) return
      isError = true
      lists = {
        ...lists,
        [source.sId]: [],
      }
    } finally {
      if (searchId === currentSearchId) loading = false
    }
  }

  const handleResearch = () => {
    selected = null
    lists = {}
  }

  const handleClose = () => {
    visible = false
    promise?.[1](new Error(CANCELED_ERROR_MSG))
  }

  const handleSkip = () => {
    visible = false
    promise?.[0](null)
  }

  const handleConfirm = () => {
    if (!selected) return
    visible = false
    promise?.[0](selected)
  }

  $effect(() => {
    if (!visible) {
      lists = {}
      activeSource = ''
      selected = null
      isError = false
      loading = false
      sourcePanelOpen = false
      return
    }
    activeSource ||= sourceList[0]?.sId ?? ''
  })

  $effect(() => {
    if (!visible || !activeSource) return
    const source = sourceList.find((item) => item.sId === activeSource)
    if (!source || activeSource in lists) return
    void handleSearchMusic(source)
  })

  export const show = (_musicInfo: AnyListen.Music.MusicInfoOnline, info: { index: number; total: number }) => {
    target = _musicInfo
    index = info.index
    total = info.total
    queryText = `${_musicInfo.name} ${_musicInfo.singer}`.trim()
    visible = true
    return new Promise<AnyListen.Music.MusicInfoOnline | null>((resolve, reject) => {
      promise = [resolve, reject]
    })
  }
</script>

<Modal
  bind:visible
  bgclose
  teleport="#view"
  height="100%"
  maxwidth="780px"
  width="80%"
  minheight="0"
  title={$t('love_download__pick_title', { index, total, name: target?.name ?? '' })}
  onclose={handleClose}
  {onafterleave}
>
  {#if target}
    <main class="main">
      {#if sourceList.length}
        <div class="search-row">
          <input
            class="search-input"
            type="text"
            placeholder={$t('love_download__search_placeholder')}
            bind:value={queryText}
            onkeydown={(event) => {
              if (event.key === 'Enter') handleResearch()
            }}
          />
          <Btn min onclick={handleResearch}>{$t('love_download__search_btn')}</Btn>
        </div>
        <div class="target-line">
          <span class="target-name">{target.name}</span>
          <span class="target-singer">{target.singer}</span>
          <button
            type="button"
            class="source-toggle"
            class:open={sourcePanelOpen}
            aria-expanded={sourcePanelOpen}
            aria-label="切换音源"
            onclick={toggleSourcePanel}
          >
            <span class="source-toggle-label">音源 · {activeSourceName}</span>
            <SvgIcon name="angle-right-solid" />
          </button>
        </div>
        <div
          class="body"
          role="presentation"
          onclick={() => {
            if (sourcePanelOpen) sourcePanelOpen = false
          }}
        >
          {#if sourcePanelOpen}
            <div class="source-pop">
              <SourceList
                list={sourceList}
                active={activeSource}
                onchange={(source) => {
                  handleSourceChange(source)
                  sourcePanelOpen = false
                }}
              />
            </div>
          {/if}

          <div class="scroll list" {@attach verticalScrollbar({ offset: '0', autoHide: false })}>
            {#if list.length}
              {#each list as item (item.id)}
                <button
                  class="result-item"
                  class:selected={selected?.id === item.id}
                  class:matched={getItemMatchLevel(item) > 0}
                  onclick={() => (selected = item)}
                >
                  <div class="text-content">
                    <h3 class="text">{item.name}</h3>
                    <h3 class="text album-name">
                      {item.singer}
                      {#if item.meta.albumName}
                        <span> / {item.meta.albumName}</span>
                      {/if}
                    </h3>
                  </div>
                  {#if getItemMatchLevel(item) > 0}
                    <div class="match-tag">{getItemMatchLevel(item) === 2 ? '歌名匹配' : '部分匹配'}</div>
                  {/if}
                  {#if getQualityLabel(item)}
                    <div class="quality-label">{getQualityLabel(item)}</div>
                  {/if}
                  <div class="label">{item.interval}</div>
                </button>
              {/each}
            {:else}
              <div class="no-item">
                <p>{noItemLabel}</p>
              </div>
            {/if}
          </div>
        </div>

        <div class="footer">
          <div class="info">
            {#if selected}
              已选：{selected.name} - {selected.singer}
            {:else}
              选择一条与「{target.name}」对应的在线版本
            {/if}
          </div>
          <div class="footer-btns">
            <Btn onclick={handleSkip}>{$t('love_download__skip')}</Btn>
            <Btn onclick={handleClose}>{$t('btn_cancel')}</Btn>
            <Btn disabled={!selected} onclick={handleConfirm}>{$t('love_download__confirm_pick')}</Btn>
          </div>
        </div>
      {:else}
        <div class="no-source">
          <p>{$t('love_download__no_sources')}</p>
          <div class="footer-btns">
            <Btn onclick={handleSkip}>{$t('love_download__skip')}</Btn>
            <Btn onclick={handleClose}>{$t('btn_cancel')}</Btn>
          </div>
        </div>
      {/if}
    </main>
  {/if}
</Modal>

<style lang="less">
  .main {
    box-sizing: border-box;
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    max-width: 100%;
    height: 100%;
    min-height: 0;
    padding: 10px 7px 0;
  }

  .search-row {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: center;
    padding: 0 7px 8px;
  }
  .search-input {
    flex: auto;
    min-width: 0;
    height: 32px;
    padding: 0 10px;
    font-size: 13px;
    color: var(--color-font);
    background-color: var(--color-primary-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: @radius-border;
    outline: none;
    &:focus {
      border-color: var(--color-primary);
    }
  }

  .target-line {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: baseline;
    padding: 0 10px 8px;
    overflow: hidden;
  }
  .target-name {
    flex: 0 1 auto;
    min-width: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-font);
    .mixin-ellipsis-1();
  }
  .target-singer {
    flex: 0 1 auto;
    min-width: 0;
    font-size: 12px;
    color: var(--color-font-label);
    .mixin-ellipsis-1();
  }
  .source-toggle {
    display: inline-flex;
    flex: none;
    gap: 1px;
    align-items: center;
    max-width: 42%;
    padding: 2px 2px;
    margin-left: auto;
    font-size: 11px;
    color: var(--color-font-label);
    cursor: pointer;
    background: none;
    border: none;
    opacity: 0.75;

    &:active,
    &.open {
      color: var(--color-primary);
      opacity: 1;
    }

    :global(.svg-icon) {
      flex: none;
      width: 0.85em;
      height: 0.85em;
      font-size: 10px;
      transform: rotate(90deg);
      transition: transform 0.2s ease;
    }

    &.open :global(.svg-icon) {
      transform: rotate(-90deg);
    }
  }
  .source-toggle-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .body {
    position: relative;
    display: flex;
    flex: auto;
    gap: 10px;
    min-height: 0;
  }

  .source-pop {
    position: absolute;
    top: 0;
    right: 8px;
    z-index: 5;
    display: flex;
    width: 190px;
    max-width: 62%;
    max-height: 50vh;
    overflow: hidden;
    background-color: var(--color-content-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: @radius-border;
    box-shadow: 0 8px 22px rgb(0 0 0 / 30%);

    :global(.source-list) {
      flex: auto;
      width: 100%;
      min-width: 0;
      max-width: none;
      max-height: 50vh;
      border-radius: 0;
    }

    :global(.source-content) {
      max-height: 50vh;
    }
  }

  .list {
    flex: auto;
    min-width: 0;
    min-height: 100px;
    padding: 0 8px;
    font-size: 13px;
    transition-property: height;

    .no-item {
      position: relative;
      display: flex;
      flex-flow: column nowrap;
      align-items: center;
      justify-content: center;
      height: 100%;

      p {
        font-size: 16px;
        color: var(--color-font-label);
      }
    }
  }

  .result-item {
    position: relative;
    display: flex;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: center;
    width: 100%;
    padding: 8px 5px;
    line-height: 1.4;
    text-align: left;
    border-radius: 4px;
    transition: background-color 0.2s ease;

    &:hover {
      background-color: var(--color-primary-background-hover);
    }

    &.selected {
      background-color: var(--color-primary-light-400-alpha-700);
    }

    &.matched {
      box-shadow: inset 2px 0 0 var(--color-primary);
    }
  }

  .match-tag {
    flex: none;
    padding: 0 5px;
    font-size: 12px;
    color: var(--color-primary);
  }

  .text-content {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    align-items: flex-start;
    min-width: 0;
    padding: 0;
    overflow: hidden;
    color: var(--color-font);
    text-align: left;
    background: transparent;
    border: none;
  }

  .text {
    max-width: 100%;
    .mixin-ellipsis-1();
  }

  .album-name {
    font-size: 12px;
    opacity: 0.6;
  }

  .quality-label {
    flex: none;
    padding: 0 5px;
    font-size: 12px;
    color: var(--color-primary);
    opacity: 0.8;
  }

  .label {
    display: flex;
    flex: none;
    align-items: center;
    padding: 0 5px;
    font-size: 12px;
    opacity: 0.5;
  }

  .footer {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    padding: 10px 7px;

    .info {
      flex: auto;
      min-width: 0;
      font-size: 12px;
      color: var(--color-font-label);
      .mixin-ellipsis-1();
    }

    .footer-btns {
      display: flex;
      flex: none;
      gap: 8px;
    }
  }

  .no-source {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    align-items: center;
    justify-content: center;
    gap: 16px;
    padding: 20px;

    p {
      font-size: 15px;
      color: var(--color-font-label);
    }

    .footer-btns {
      display: flex;
      gap: 8px;
    }
  }

  @media (max-width: 900px) {
    .match-tag {
      display: none;
    }
  }
</style>
