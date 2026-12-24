<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import {
    cancelDownload,
    clearDownload,
    getDownloadList,
    openDownloadDir,
    pauseDownload,
    removeDownload,
    resumeDownload,
  } from '@/shared/ipc/download'
  import { downloadActionEvent } from '@/shared/ipc/download/event'

  let list = $state.raw<AnyListen.Download.ListItem[]>([])

  const statusLabel: Record<AnyListen.Download.DownloadTaskStatus, string> = {
    run: '下载中',
    waiting: '等待中',
    pause: '已暂停',
    error: '失败',
    completed: '已完成',
  }

  const upsert = (item: AnyListen.Download.ListItem) => {
    const idx = list.findIndex((l) => l.id === item.id)
    if (idx < 0) list = [item, ...list]
    else list = list.map((l) => (l.id === item.id ? item : l))
  }

  $effect(() => {
    void getDownloadList().then((l) => {
      list = l
    })
    const unsub = downloadActionEvent.on((action) => {
      switch (action.action) {
        case 'start':
          upsert(action.data)
          break
        case 'progress':
        case 'pause':
        case 'resume':
        case 'complete':
        case 'error':
          upsert(action.data)
          break
        case 'remove': {
          const ids = new Set(action.data)
          list = list.filter((item) => !ids.has(item.id))
          break
        }
        case 'clear':
          list = []
          break
      }
    })
    return () => {
      unsub()
    }
  })

  const handleClear = async () => {
    await clearDownload()
  }

  const retryFailed = async () => {
    const failed = list.filter((item) => item.status === 'error')
    for (const item of failed) {
      await resumeDownload(item.id).catch(() => {})
    }
  }
</script>

<div class="view-container container">
  <header class="toolbar">
    <div class="toolbar-left">
      <span class="count">{list.length} 个任务</span>
    </div>
    <div class="toolbar-right">
      {#if list.some((item) => item.status === 'error')}
        <Btn min onclick={() => void retryFailed()}>重试失败</Btn>
      {/if}
      {#if import.meta.env.VITE_IS_DESKTOP}
        <Btn min onclick={openDownloadDir}>打开目录</Btn>
      {/if}
      <Btn min onclick={handleClear}>清空全部</Btn>
    </div>
  </header>

  <div class="scroll list">
    {#if list.length}
      {#each list as item (item.id)}
        {@const music = item.metadata.musicInfo}
        <div class="download-item">
          <div class="cover">
            {#if music.meta.picUrl}
              <img src={music.meta.picUrl} alt="" />
            {/if}
          </div>
          <div class="info">
            <div class="name" title={music.name}>{music.name}</div>
            <div class="singer" title={music.singer}>{music.singer} · {item.metadata.quality}</div>
            <div class="progress-row">
              <div class="progress-bar">
                <div class="progress-fill" style={`width: ${item.progress}%`}></div>
              </div>
              <span class="progress-text">{item.status === 'completed' ? '100%' : `${item.progress}%`}</span>
            </div>
            <div class="status">
              {item.statusText || statusLabel[item.status]}{#if item.status === 'run' && item.speed} · {item.speed}{/if}
            </div>
          </div>
          <div class="actions">
            {#if item.status === 'run' || item.status === 'waiting'}
              <Btn min onclick={() => void pauseDownload(item.id)}>暂停</Btn>
              <Btn min onclick={() => void cancelDownload(item.id)}>取消</Btn>
            {:else if item.status === 'pause'}
              <Btn min onclick={() => void resumeDownload(item.id)}>继续</Btn>
              <Btn min onclick={() => void cancelDownload(item.id)}>取消</Btn>
            {:else if item.status === 'error'}
              <Btn min onclick={() => void resumeDownload(item.id)}>重试</Btn>
              <Btn min onclick={() => void removeDownload([item.id])}>移除</Btn>
            {:else}
              <Btn min onclick={() => void removeDownload([item.id])}>移除</Btn>
            {/if}
          </div>
        </div>
      {/each}
    {:else}
      <div class="empty">暂无下载任务</div>
    {/if}
  </div>
</div>

<style lang="less">
  .container {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    overflow: hidden;
  }
  .toolbar {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: 10px 16px;
    border-bottom: 1px solid var(--color-border);
    .count {
      font-size: 13px;
      color: var(--color-font-label);
    }
    .toolbar-right {
      display: flex;
      gap: 8px;
    }
  }
  .list {
    flex: auto;
    min-height: 0;
    overflow-y: auto;
    padding: 8px 16px;
  }
  .download-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px;
    border-radius: 8px;
    &:hover {
      background-color: var(--color-primary-light-400-alpha-700);
    }
    .cover {
      flex: none;
      width: 44px;
      height: 44px;
      overflow: hidden;
      border-radius: 6px;
      background-color: var(--color-primary-light-500-alpha-700);
      img {
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
    }
    .info {
      flex: auto;
      min-width: 0;
      .name {
        font-size: 14px;
        color: var(--color-primary-font);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .singer {
        margin-top: 2px;
        font-size: 12px;
        color: var(--color-font-label);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .progress-row {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 6px;
        .progress-bar {
          flex: auto;
          height: 4px;
          overflow: hidden;
          border-radius: 2px;
          background-color: var(--color-primary-light-500-alpha-700);
          .progress-fill {
            height: 100%;
            background-color: var(--color-primary);
            transition: width 0.2s;
          }
        }
        .progress-text {
          flex: none;
          font-size: 11px;
          color: var(--color-font-label);
        }
      }
      .status {
        margin-top: 4px;
        font-size: 11px;
        color: var(--color-font-label);
      }
    }
    .actions {
      flex: none;
      display: flex;
      gap: 6px;
    }
  }
  .empty {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    font-size: 14px;
    color: var(--color-font-label);
  }
</style>
