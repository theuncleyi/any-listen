<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { showNotify } from '@/components/apis/notify'
  import { localLibraryAction } from '@/shared/ipc/list'
  import type { ListInfo } from '@/components/common/MusicList/type'

  let {
    visible = $bindable(false),
    listinfo,
    list,
    onchanged,
    onrefresh,
  }: {
    visible: boolean
    listinfo: ListInfo
    list: AnyListen.Music.MusicInfo[]
    onchanged?: () => void
    onrefresh?: () => void
  } = $props()

  let duplicates = $state<AnyListen.IPCList.LocalLibraryDuplicateGroup[]>([])
  let scanning = $state(false)
  let busy = $state('')
  let renamePattern = $state('{name} - {singer}')
  let message = $state('')

  const localItems = $derived.by(() => {
    const items: Array<{ path: string; name: string; singer: string }> = []
    for (const m of list) {
      if (!m.isLocal) continue
      const fp = (m.meta as { filePath?: string }).filePath
      if (!fp) continue
      items.push({ path: fp, name: m.name ?? '', singer: m.singer ?? '' })
    }
    return items
  })

  const runScanDuplicates = async () => {
    if (scanning) return
    scanning = true
    message = ''
    try {
      const res = await localLibraryAction({ action: 'find_duplicates' })
      duplicates = res.duplicates ?? []
      if (!duplicates.length) message = '没有扫描到重复文件'
    } catch (err) {
      message = `扫描失败：${(err as Error).message}`
    } finally {
      scanning = false
    }
  }

  const removeDuplicates = async (group: AnyListen.IPCList.LocalLibraryDuplicateGroup, keepIndex: number) => {
    const removeFiles = group.files.filter((_, idx) => idx !== keepIndex)
    if (!removeFiles.length) return
    const ok = await showSimpleConfirmModal(
      `将保留「${group.files[keepIndex]?.rel}」，删除其余 ${removeFiles.length} 个重复文件：\n${removeFiles.map((f) => f.rel).join('\n')}`,
      { confirmBtn: '删除重复', cancelBtn: '取消' }
    )
    if (!ok) return
    busy = '正在删除重复文件…'
    try {
      const res = await localLibraryAction({ action: 'delete_files', paths: removeFiles.map((f) => f.path) })
      showNotify(`已删除 ${res.deleted ?? 0} 个重复文件${res.failed?.length ? `，${res.failed.length} 个失败` : ''}`, 3)
      onchanged?.()
      await runScanDuplicates()
    } catch (err) {
      message = `删除失败：${(err as Error).message}`
    } finally {
      busy = ''
    }
  }

  const runAutoCovers = async () => {
    const items = localItems.slice(0, 60)
    if (!items.length) {
      message = '当前列表没有本地歌曲'
      return
    }
    const ok = await showSimpleConfirmModal(`将为当前列表的 ${items.length} 首本地歌曲自动搜索并写入封面，继续？`, {
      confirmBtn: '开始补全',
      cancelBtn: '取消',
    })
    if (!ok) return
    busy = '正在搜索并写入封面（可能需要几分钟）…'
    message = ''
    try {
      const res = await localLibraryAction({ action: 'auto_covers', items })
      showNotify(`已补全 ${res.updated ?? 0} 首封面${res.failed?.length ? `，${res.failed.length} 首失败` : ''}`, 4)
      onchanged?.()
    } catch (err) {
      message = `补全封面失败：${(err as Error).message}`
    } finally {
      busy = ''
    }
  }

  const runBatchRename = async () => {
    const items = localItems
    if (!items.length) {
      message = '当前列表没有本地歌曲'
      return
    }
    const pattern = renamePattern.trim()
    if (!pattern) {
      message = '请输入命名模板'
      return
    }
    const targets = items.map((item) => ({
      path: item.path,
      fileName: pattern.replaceAll('{name}', item.name).replaceAll('{singer}', item.singer),
    }))
    const ok = await showSimpleConfirmModal(`将按模板「${pattern}」重命名当前列表的 ${targets.length} 个本地文件，继续？`, {
      confirmBtn: '开始重命名',
      cancelBtn: '取消',
    })
    if (!ok) return
    busy = '正在批量重命名…'
    message = ''
    try {
      const res = await localLibraryAction({ action: 'rename_files', items: targets })
      showNotify(`已重命名 ${res.renamed ?? 0} 个文件${res.failed?.length ? `，${res.failed.length} 个失败：${res.failed[0]}` : ''}`, 4)
      onchanged?.()
    } catch (err) {
      message = `重命名失败：${(err as Error).message}`
    } finally {
      busy = ''
    }
  }
</script>

<Modal bind:visible bgclose teleport="#root" width="560px" maxwidth="92vw" maxheight="82%">
  <div class="tools">
    <div class="tools-head">
      <h2>本地曲库工具 · {listinfo.name}</h2>
    </div>
    <div class="tools-body">
      <section class="tool-card">
        <div class="tool-title">跨文件夹查重</div>
        <div class="tool-desc">扫描下载目录下所有文件夹，找出同名重复音频文件。</div>
        <div class="tool-row">
          <Btn min disabled={scanning || !!busy} onclick={() => void runScanDuplicates()}>
            {scanning ? '扫描中…' : '扫描重复文件'}
          </Btn>
        </div>
        {#if duplicates.length}
          <div class="dup-list">
            {#each duplicates as group (group.base)}
              <div class="dup-group">
                <div class="dup-name">{group.base}</div>
                {#each group.files as file, idx (file.path)}
                  <div class="dup-file">
                    <span class="dup-path" title={file.path}>{file.rel}</span>
                    <span class="dup-size">{(file.size / 1024 / 1024).toFixed(1)} MB</span>
                    <button type="button" class="dup-keep" onclick={() => void removeDuplicates(group, idx)}>
                      保留此首，删其余
                    </button>
                  </div>
                {/each}
              </div>
            {/each}
          </div>
        {/if}
      </section>

      <section class="tool-card">
        <div class="tool-title">批量重命名文件</div>
        <div class="tool-desc">把当前列表内的本地文件重命名为模板格式（{'{name}'} 歌名、{'{singer}'} 歌手）。</div>
        <div class="tool-row">
          <input class="tool-input" bind:value={renamePattern} placeholder="{name} - {singer}" />
          <Btn min disabled={!!busy} onclick={() => void runBatchRename()}>执行批量重命名</Btn>
        </div>
      </section>

      <section class="tool-card">
        <div class="tool-title">自动补全封面</div>
        <div class="tool-desc">为当前列表中缺少封面的本地歌曲自动搜索并写入专辑封面（最多 60 首）。</div>
        <div class="tool-row">
          <Btn min disabled={!!busy} onclick={() => void runAutoCovers()}>自动补全封面</Btn>
        </div>
      </section>

      <section class="tool-card">
        <div class="tool-title">刷新 / 重建索引</div>
        <div class="tool-desc">重新扫描当前本地列表，清理磁盘上已不存在的条目，添加新文件。</div>
        <div class="tool-row">
          <Btn min disabled={!!busy} onclick={() => onrefresh?.()}>刷新当前曲库</Btn>
        </div>
      </section>
      {#if busy}
        <div class="tool-status">{busy}</div>
      {/if}
      {#if message}
        <div class="tool-status">{message}</div>
      {/if}
    </div>
  </div>
</Modal>

<style lang="less">
  .tools {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-height: 0;
  }
  .tools-head {
    flex: none;
    padding: 15px 15px 8px;
    text-align: center;
    h2 {
      font-size: 17px;
      word-break: break-all;
    }
  }
  .tools-body {
    flex: auto;
    min-height: 0;
    padding: 0 15px 15px;
    overflow-y: auto;
  }
  .tool-card {
    padding: 10px 12px;
    margin-top: 8px;
    background-color: var(--color-primary-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: 8px;
  }
  .tool-title {
    font-size: 14px;
    font-weight: 600;
  }
  .tool-desc {
    margin-top: 3px;
    font-size: 12px;
    color: var(--color-font-label);
  }
  .tool-row {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 8px;
  }
  .tool-input {
    flex: auto;
    min-width: 0;
    height: 32px;
    padding: 0 10px;
    font-size: 13px;
    color: var(--color-font);
    background-color: var(--color-content-background);
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: 4px;
    outline: none;
  }
  .dup-list {
    max-height: 240px;
    margin-top: 8px;
    overflow-y: auto;
  }
  .dup-group {
    padding: 6px 0;
    border-bottom: 1px solid var(--color-border);
  }
  .dup-name {
    font-size: 12px;
    font-weight: 600;
  }
  .dup-file {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 3px 0 3px 8px;
    font-size: 12px;
    color: var(--color-font-label);
  }
  .dup-path {
    flex: auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dup-size {
    flex: none;
  }
  .dup-keep {
    flex: none;
    padding: 3px 8px;
    font-size: 11px;
    color: var(--color-primary);
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary-alpha-700);
    border-radius: 999px;
  }
  .tool-status {
    padding: 8px 2px;
    margin-top: 8px;
    font-size: 12px;
    color: var(--color-font-label);
  }
</style>
