<script lang="ts">
  import { onMount } from 'svelte'

  import { t } from '@/plugins/i18n'
  import { getDownloadList } from '@/shared/ipc/download'
  import { downloadActionEvent } from '@/shared/ipc/download/event'

  interface ToastItem {
    id: string
    name: string
    singer: string
    status: AnyListen.Download.DownloadTaskStatus
    statusText?: string
    progress: number
  }

  let items = $state<ToastItem[]>([])
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  const clearTimer = (id: string) => {
    const timer = timers.get(id)
    if (timer != null) {
      clearTimeout(timer)
      timers.delete(id)
    }
  }
  const remove = (id: string) => {
    clearTimer(id)
    items = items.filter((item) => item.id !== id)
  }
  const scheduleRemove = (id: string, ms: number) => {
    clearTimer(id)
    timers.set(
      id,
      setTimeout(() => {
        remove(id)
      }, ms)
    )
  }
  const upsert = (id: string, patch: Partial<ToastItem>) => {
    const idx = items.findIndex((item) => item.id === id)
    if (idx >= 0) {
      items = items.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    } else {
      items = [...items, { id, name: '', singer: '', status: 'run', progress: 0, ...patch }]
    }
  }
  const applyItem = (item: AnyListen.Download.ListItem, autoHide: boolean) => {
    const musicInfo = item.metadata?.musicInfo
    const progress = item.status === 'completed' ? 100 : Math.max(0, Math.min(100, Math.round(item.progress || 0)))
    upsert(item.id, {
      name: musicInfo?.name ?? '',
      singer: musicInfo?.singer ?? '',
      status: item.status,
      statusText: item.statusText,
      progress,
    })
    if (autoHide) scheduleRemove(item.id, item.status === 'completed' ? 4500 : 10000)
  }
  const statusText = (item: ToastItem) => {
    if (item.status === 'completed') return $t('download__status_completed')
    if (item.status === 'error') return item.statusText || $t('download__status_error')
    if (item.status === 'pause') return $t('download__status_pause')
    if (item.status === 'waiting') return $t('download__status_waiting')
    return $t('download__status_run')
  }

  onMount(() => {
    void getDownloadList()
      .then((list) => {
        for (const item of list ?? []) {
          if (item.status === 'run' || item.status === 'waiting' || item.status === 'pause') applyItem(item, false)
        }
      })
      .catch(() => {})
    const unsub = downloadActionEvent.on((action) => {
      switch (action.action) {
        case 'start':
        case 'progress':
        case 'pause':
        case 'resume':
          applyItem(action.data, false)
          break
        case 'complete':
        case 'error':
          applyItem(action.data, true)
          break
        case 'remove':
          for (const id of action.data) remove(id)
          break
        case 'clear':
          for (const item of items) clearTimer(item.id)
          items = []
          break
      }
    })
    return () => {
      unsub?.()
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  })
</script>

{#if items.length}
  <div class="download-toasts" aria-live="polite">
    {#each items as item (item.id)}
      <div class="download-toast {item.status}">
        <div class="toast-head">
          <span class="toast-name"
            >{item.name}{#if item.singer}<span class="toast-singer"> · {item.singer}</span>{/if}</span
          >
          <button type="button" class="toast-close" aria-label={$t('radio__remove')} onclick={() => remove(item.id)}>×</button>
        </div>
        <div class="toast-progress">
          <div class="toast-bar"><span style={`width:${item.progress}%`}></span></div>
          <span class="toast-percent">{item.status === 'completed' ? '100%' : `${item.progress}%`}</span>
        </div>
        <div class="toast-status">
          {#if item.status === 'completed'}✓{/if}
          {statusText(item)}
        </div>
      </div>
    {/each}
  </div>
{/if}

<style lang="less">
  .download-toasts {
    position: fixed;
    top: calc(10px + env(safe-area-inset-top, 0px));
    left: 50%;
    z-index: 90;
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    width: min(92vw, 360px);
    pointer-events: none;
    transform: translateX(-50%);
  }
  .download-toast {
    padding: 10px 12px;
    font-size: 12px;
    color: var(--color-font);
    pointer-events: auto;
    background: var(--color-content-background);
    border: 1px solid var(--color-border);
    border-radius: 14px;
    box-shadow: 0 10px 30px rgb(0 0 0 / 22%);
    animation: toast-in 0.22s ease both;
  }
  .toast-head {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }
  .toast-name {
    flex: auto;
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .toast-singer {
    font-weight: 400;
    color: var(--color-font-label);
  }
  .toast-close {
    flex: none;
    width: 22px;
    height: 22px;
    padding: 0;
    font-size: 15px;
    line-height: 1;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
  }
  .toast-progress {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 8px;
  }
  .toast-bar {
    flex: auto;
    height: 4px;
    overflow: hidden;
    background: color-mix(in srgb, var(--color-font) 14%, transparent);
    border-radius: 999px;

    span {
      display: block;
      height: 100%;
      background: var(--color-primary);
      border-radius: inherit;
      transition: width 0.25s ease;
    }
  }
  .toast-percent {
    flex: none;
    min-width: 34px;
    font-size: 11px;
    color: var(--color-font-label);
    text-align: right;
  }
  .toast-status {
    margin-top: 5px;
    font-size: 11px;
    color: var(--color-font-label);
  }
  .download-toast.completed .toast-bar span {
    background: #2fb36d;
  }
  .download-toast.completed .toast-status {
    color: #2fb36d;
  }
  .download-toast.error .toast-bar span {
    background: #e5484d;
  }
  .download-toast.error .toast-status {
    color: #e5484d;
  }
  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateY(-8px) scale(0.98);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
</style>
