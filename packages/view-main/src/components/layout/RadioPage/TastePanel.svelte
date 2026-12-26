<script lang="ts">
  import { showNotify } from '@/components/apis/notify'
  import { clearSingerCoPenalty, clearStyleDislikes } from '@/modules/radio/feedback'
  import {
    clearDislikeLog,
    clearSoftSignals,
    clearTempMutedSingers,
    getDislikeLog,
    getSoftSignalEntries,
    getTempMutedSingers,
    removeSoftSignal,
    unmuteSingers,
    type RadioDislikeLogEntry,
    type SoftSignalKind,
  } from '@/modules/radio/softReduce'

  let { onclose }: { onclose: () => void } = $props()

  let tasteTick = $state(0)
  const TASTE_SIGNAL_SECTIONS: Array<{ kind: SoftSignalKind; label: string }> = [
    { kind: 'song', label: '少推的歌曲' },
    { kind: 'singer', label: '少推的歌手' },
    { kind: 'version', label: '不想听的版本' },
  ]
  const TASTE_KIND_LABELS: Record<string, string> = {
    song: '不喜欢这首歌',
    singer: '不喜欢这个歌手',
    version: '不喜欢这个版本',
    style: '不喜欢这个曲风',
    theme: '不想听这类主题',
  }
  const tasteData = $derived.by(() => {
    void tasteTick
    return {
      muted: getTempMutedSingers(),
      signals: getSoftSignalEntries(),
      log: getDislikeLog(),
    }
  })
  const formatSignalKey = (_kind: SoftSignalKind, key: string) => key.split('::').filter(Boolean).join(' · ')
  const formatTasteTime = (ts: number) => {
    const d = new Date(ts)
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const formatTasteDate = (ts: number) => {
    const d = new Date(ts)
    return `${d.getMonth() + 1}月${d.getDate()}日`
  }
  const tasteLogText = (entry: RadioDislikeLogEntry) => {
    const who = [entry.name, entry.singer].filter(Boolean).join(' · ')
    const reason = entry.reason ? `（${entry.reason}）` : ''
    const removed = entry.removed ? ` · 移除待播 ${entry.removed} 首` : ''
    return `${TASTE_KIND_LABELS[entry.kind] ?? entry.kind}${reason}：${who || '—'}${removed}`
  }
  const removeTasteSignal = async (kind: SoftSignalKind, key: string) => {
    await removeSoftSignal(kind, [key])
    tasteTick++
  }
  const removeTasteMute = (name: string) => {
    unmuteSingers([name])
    tasteTick++
  }
  const clearAllTaste = async () => {
    clearTempMutedSingers()
    clearDislikeLog()
    clearStyleDislikes()
    clearSingerCoPenalty()
    tasteTick++
    await clearSoftSignals()
    tasteTick++
    showNotify('已清空电台口味记录', 2)
  }
</script>

<div class="overlay-panel taste-panel">
  <div class="panel-header">
    <span>我的电台口味</span>
    <div class="panel-header-actions">
      <button type="button" class="panel-action" onclick={() => void clearAllTaste()}>全部清空</button>
      <button type="button" class="panel-close" onclick={onclose}>×</button>
    </div>
  </div>
  <div class="panel-body">
    <p class="taste-desc">这里记录电台从你的「不喜欢」里学到的东西，可随时撤销。</p>
    <h4 class="taste-heading">临时封禁歌手（{tasteData.muted.length}）</h4>
    {#if tasteData.muted.length}
      {#each tasteData.muted as muted (muted.name)}
        <div class="taste-row">
          <span class="taste-row-text">{muted.name}<small> · 至 {formatTasteDate(muted.until)}</small></span>
          <button type="button" class="taste-row-btn" onclick={() => removeTasteMute(muted.name)}>解除</button>
        </div>
      {/each}
    {:else}
      <p class="taste-empty">暂无</p>
    {/if}
    {#each TASTE_SIGNAL_SECTIONS as section (section.kind)}
      <h4 class="taste-heading">{section.label}（{tasteData.signals[section.kind].length}）</h4>
      {#if tasteData.signals[section.kind].length}
        {#each tasteData.signals[section.kind].slice(0, 50) as key (key)}
          <div class="taste-row">
            <span class="taste-row-text">{formatSignalKey(section.kind, key)}</span>
            <button type="button" class="taste-row-btn" onclick={() => void removeTasteSignal(section.kind, key)}>移除</button>
          </div>
        {/each}
      {:else}
        <p class="taste-empty">暂无</p>
      {/if}
    {/each}
    <h4 class="taste-heading">最近记录（{tasteData.log.length}）</h4>
    {#if tasteData.log.length}
      {#each tasteData.log.slice(0, 20) as entry, idx (entry.at + '-' + idx)}
        <div class="taste-row taste-log-row">
          <span class="taste-row-text">{tasteLogText(entry)}</span>
          <span class="taste-row-time">{formatTasteTime(entry.at)}</span>
        </div>
      {/each}
    {:else}
      <p class="taste-empty">暂无</p>
    {/if}
  </div>
</div>

<style lang="less">
  .overlay-panel {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: flex;
    flex-flow: column nowrap;
    background-color: var(--color-content-background);
  }
  .panel-header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: calc(12px + env(safe-area-inset-top, 0px)) 16px 8px;
    font-size: 15px;
    font-weight: 600;
    border-bottom: 1px solid var(--color-border);
  }
  .panel-close {
    width: 32px;
    height: 32px;
    font-size: 20px;
    color: var(--color-font);
    cursor: pointer;
    background: transparent;
    border: none;
  }
  .panel-header-actions {
    display: flex;
    flex: none;
    gap: 4px;
    align-items: center;
  }
  .panel-action {
    padding: 4px 10px;
    font-size: 12px;
    color: var(--color-primary);
    white-space: nowrap;
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary);
    border-radius: 999px;

    &:disabled {
      cursor: default;
      opacity: 0.5;
    }
  }
  .panel-body {
    flex: auto;
    padding: 8px 16px calc(12px + env(safe-area-inset-bottom, 0px));
    overflow-y: auto;
  }
  .taste-desc {
    margin: 2px 0 10px;
    font-size: 12px;
    color: var(--color-font-label);
  }
  .taste-heading {
    margin: 14px 0 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-font);
  }
  .taste-row {
    display: flex;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    padding: 7px 2px;
    border-bottom: 1px solid var(--color-border);
  }
  .taste-row-text {
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    color: var(--color-font);
    text-overflow: ellipsis;
    white-space: nowrap;

    small {
      font-size: 11px;
      color: var(--color-font-label);
    }
  }
  .taste-row-btn {
    flex: none;
    padding: 3px 10px;
    font-size: 12px;
    color: var(--color-primary);
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--color-primary-alpha-500);
    border-radius: 999px;

    &:active {
      opacity: 0.7;
    }
  }
  .taste-row-time {
    flex: none;
    font-size: 11px;
    color: var(--color-font-label);
  }
  .taste-empty {
    padding: 4px 2px;
    margin: 0;
    font-size: 12px;
    color: var(--color-font-label);
    opacity: 0.8;
  }
</style>
