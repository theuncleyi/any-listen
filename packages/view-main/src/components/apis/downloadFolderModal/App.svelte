<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { t } from '@/plugins/i18n'
  import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'
  import { filterFileName } from '@any-listen/common/utils'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let folders = $state<string[]>([])
  let lastFolder = $state('')
  let newName = $state('')
  let promise: [(folder: string) => void, (error: Error) => void] | null = null

  const choose = (folder: string) => {
    promise?.[0](folder)
    visible = false
  }

  const handleCreate = () => {
    const name = filterFileName(newName.trim()).trim()
    if (!name || name === '.' || name === '..') return
    choose(name)
  }

  const handleCancel = () => {
    visible = false
    promise?.[1](new Error(CANCELED_ERROR_MSG))
  }

  export const show = (folderList: string[], lastUsed = '') => {
    folders = folderList
    lastFolder = lastUsed
    newName = ''
    visible = true
    return new Promise<string>((resolve, reject) => {
      promise = [resolve, reject]
    })
  }
</script>

<Modal
  bind:visible
  teleport="#root"
  width="380px"
  bgclose={false}
  closebtn={false}
  title="选择下载文件夹"
  onafterleave={onafterleave}
>
  <div class="main">
    <div class="section-label">歌曲分类</div>
    <div class="folders">
      {#each folders as folder (folder)}
        <button class="folder-item" class:last={folder === lastFolder} onclick={() => choose(folder)}>{folder}</button>
      {/each}
      <button class="folder-item root" class:last={lastFolder === ''} onclick={() => choose('')}>根目录（不分类）</button>
    </div>
    <div class="new-row">
      <input
        class="name-input"
        type="text"
        placeholder="新建文件夹名称"
        bind:value={newName}
        onkeydown={(e) => {
          if (e.key === 'Enter') handleCreate()
        }}
      />
      <Btn min onclick={handleCreate} disabled={!newName.trim()}>新建并选择</Btn>
    </div>
  </div>
  <div class="footer">
    <Btn onclick={handleCancel}>{$t('btn_cancel')}</Btn>
  </div>
</Modal>

<style lang="less">
  .main {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 10px;
    padding: 15px 15px 0;
    min-height: 0;
    overflow-y: auto;
  }

  .section-label {
    flex: none;
    font-size: 12px;
    color: var(--color-400);
  }

  .folders {
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    gap: 8px;
  }

  .folder-item {
    display: block;
    width: 100%;
    padding: 8px 12px;
    font-size: 13px;
    text-align: left;
    color: var(--color-font);
    background-color: var(--color-primary-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: @radius-border;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;

    &:hover {
      border-color: var(--color-primary);
    }

    &.root {
      color: var(--color-font-label);
    }

    &.last {
      position: relative;
      border-color: var(--color-primary);

      &::after {
        position: absolute;
        top: 50%;
        right: 10px;
        padding: 1px 6px;
        font-size: 10px;
        color: var(--color-primary);
        content: '上次';
        background: var(--color-primary-background-active);
        border-radius: 999px;
        transform: translateY(-50%);
      }
    }
  }

  .new-row {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: center;
  }

  .name-input {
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
