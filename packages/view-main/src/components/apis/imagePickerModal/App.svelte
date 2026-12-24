<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import Image from '@/components/base/Image.svelte'
  import { t } from '@/plugins/i18n'
  import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'
  import { searchMusicImages } from '@/shared/ipc/list'
  import type { ShowImagePickerOptions } from './index'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let query = $state('')
  let kind = $state<AnyListen.IPCList.MusicImageKind>('album')
  let altSearch = $state<ShowImagePickerOptions['altSearch'] | null>(null)
  let results = $state<AnyListen.IPCList.MusicSearchImage[]>([])
  let loading = $state(false)
  let failed = $state(false)
  let selected = $state<string | null>(null)
  let pasteUrl = $state('')
  let promise: [(url: string) => void, (error: Error) => void] | null = null

  const doSearch = async (q: string, k: AnyListen.IPCList.MusicImageKind) => {
    loading = true
    failed = false
    selected = null
    try {
      results = await searchMusicImages(q, k)
    } catch (err) {
      console.error('[imagePicker] searchMusicImages failed:', err)
      failed = true
      results = []
    } finally {
      loading = false
    }
  }

  const handleSearch = () => {
    void doSearch(query, kind)
  }

  const handleAltSearch = () => {
    if (!altSearch) return
    query = altSearch.query
    kind = altSearch.kind
    void doSearch(altSearch.query, altSearch.kind)
  }

  const closeModal = () => {
    visible = false
  }

  const handleConfirm = () => {
    const url = pasteUrl.trim() || selected
    if (!url) return
    promise?.[0](url)
    closeModal()
  }

  const handleCancel = () => {
    closeModal()
    promise?.[1](new Error(CANCELED_ERROR_MSG))
  }

  export const show = (options: ShowImagePickerOptions) => {
    query = options.query
    kind = options.kind ?? 'album'
    altSearch = options.altSearch ?? null
    selected = null
    pasteUrl = ''
    visible = true
    void doSearch(query, kind)
    return new Promise<string>((resolve, reject) => {
      promise = [resolve, reject]
    })
  }
</script>

<Modal
  bind:visible
  teleport="#root"
  width="560px"
  height="480px"
  bgclose={false}
  closebtn={false}
  title={$t('image_picker__title')}
  onafterleave={onafterleave}
>
  <div class="main">
    <div class="search-bar">
      <input
        class="search-input"
        type="text"
        placeholder={$t('image_picker__search_placeholder')}
        bind:value={query}
        onkeydown={(e) => {
          if (e.key === 'Enter') handleSearch()
        }}
      />
      <Btn min icontext onclick={handleSearch}><SvgIcon name="search" />{$t('image_picker__search')}</Btn>
      {#if altSearch}
        <Btn min outline onclick={handleAltSearch}>{altSearch.label ?? $t('image_picker__search_artist')}</Btn>
      {/if}
    </div>

    <div class="grid-wrap">
      {#if loading}
        <div class="tip">{$t('image_picker__loading')}</div>
      {:else if results.length}
        <div class="grid">
          {#each results as item (item.url)}
            <button
              class="cell"
              class:selected={selected === item.url}
              title={item.title}
              onclick={() => (selected = item.url)}
            >
              <Image src={item.thumbUrl} />
            </button>
          {/each}
        </div>
      {:else}
        <div class="tip">{$t(failed ? 'image_picker__load_failed' : 'image_picker__empty')}</div>
      {/if}
    </div>

    <div class="paste-row">
      <input
        class="search-input"
        type="text"
        placeholder={$t('image_picker__paste_url')}
        bind:value={pasteUrl}
      />
    </div>
  </div>
  <div class="footer">
    <Btn onclick={handleCancel}>{$t('btn_cancel')}</Btn>
    <Btn onclick={handleConfirm} disabled={!selected && !pasteUrl.trim()}>{$t('btn_confirm')}</Btn>
  </div>
</Modal>

<style lang="less">
  .main {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 12px;
    padding: 15px 15px 0;
    min-height: 0;
  }

  .search-bar {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: center;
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
  }

  .grid-wrap {
    flex: auto;
    min-height: 0;
    overflow-y: auto;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
    gap: 10px;
  }

  .cell {
    padding: 0;
    border: 2px solid transparent;
    border-radius: @radius-border;
    background-color: transparent;
    cursor: pointer;
    overflow: hidden;

    &:hover {
      border-color: var(--color-primary-alpha-700);
    }

    &.selected {
      border-color: var(--color-primary);
    }
  }

  .tip {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    font-size: 13px;
    color: var(--color-400);
  }

  .paste-row {
    flex: none;
  }

  .footer {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 15px;
    justify-content: flex-end;
    padding: 15px;

    :global(.btn) {
      min-width: 70px;
    }
  }
</style>
