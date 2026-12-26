<script lang="ts">
  import { skipNext } from '@/modules/player/actions'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import { dislikeRadioMusic } from '@/modules/radio/actions'
  import { ignoreNextFastSkip } from '@/modules/radio/sessionSignals'
  import { radioState, type RadioDislikeReason, type RadioLastDislike } from '@/modules/radio/state.svelte'

  let {
    onclose,
    onresult,
    onopentaste,
  }: {
    onclose: () => void
    onresult: (entry: RadioLastDislike) => void
    onopentaste: () => void
  } = $props()

  const DISLIKE_REASON_TAGS = ['太吵', '太慢', '听腻了', '风格不对'] as const
  let dislikeReasonTag = $state('')
  const currentSingerShort = $derived(
    ($playMusicInfo?.musicInfo?.singer ?? '')
      .split(/[、,，&/／;；]/)
      .map((s) => s.trim())
      .filter(Boolean)[0] ?? ''
  )
  // 场景/心情主题电台里，「不想听这个曲风」应理解为「少推这个主题」（退出主题、不误伤个人电台的同名曲风流）
  const inPresetTheme = $derived(radioState.theme?.kind === 'scene' || radioState.theme?.kind === 'mood')

  const handleAction = async (action: 'justSkip' | RadioDislikeReason, opts: { muteDays?: number } = {}) => {
    const reasonTag = dislikeReasonTag || undefined
    dislikeReasonTag = ''
    if (action === 'justSkip') {
      onclose()
      if (!$playMusicInfo?.musicInfo) return
      ignoreNextFastSkip()
      void skipNext()
      return
    }
    onclose()
    const res = await dislikeRadioMusic(action, { reason: reasonTag, muteDays: opts.muteDays })
    if (res) onresult(res)
  }
</script>

<div class="sheet-mask" role="presentation" onclick={onclose}>
  <div class="dislike-sheet" role="dialog" aria-label="不喜欢" onclick={(event) => event.stopPropagation()}>
    <div class="sheet-head">
      <span class="sheet-title">不喜欢这首歌？</span>
      <button type="button" class="panel-close" aria-label="关闭" onclick={onclose}>×</button>
    </div>
    <p class="sheet-song">{$playMusicInfo?.musicInfo?.name ?? ''} · {$playMusicInfo?.musicInfo?.singer ?? ''}</p>
    <div class="sheet-options">
      <button type="button" class="sheet-opt" onclick={() => void handleAction('justSkip')}>
        <span class="sheet-opt-title">只换一首</span>
        <span class="sheet-opt-sub">不记口味，马上跳过</span>
      </button>
      <button type="button" class="sheet-opt" onclick={() => void handleAction('song')}>
        <span class="sheet-opt-title">不喜欢这首歌</span>
        <span class="sheet-opt-sub">以后少推这首歌</span>
      </button>
      <button type="button" class="sheet-opt" onclick={() => void handleAction('singer')}>
        <span class="sheet-opt-title">不喜欢这个歌手</span>
        <span class="sheet-opt-sub"
          >换掉待播里{currentSingerShort ? ` ${currentSingerShort} ` : '该歌手'}的歌</span
        >
      </button>
      <button type="button" class="sheet-opt" onclick={() => void handleAction('version')}>
        <span class="sheet-opt-title">只是不喜欢这个版本</span>
        <span class="sheet-opt-sub">同歌其他版本还可以</span>
      </button>
      {#if inPresetTheme}
        <button type="button" class="sheet-opt" onclick={() => void handleAction('theme')}>
          <span class="sheet-opt-title">不想听这类主题</span>
          <span class="sheet-opt-sub">退出当前主题，回到个人电台</span>
        </button>
      {:else}
        <button type="button" class="sheet-opt" onclick={() => void handleAction('style')}>
          <span class="sheet-opt-title">不想听这个曲风</span>
          <span class="sheet-opt-sub">之后少推同风格的歌</span>
        </button>
      {/if}
      <button type="button" class="sheet-opt" onclick={() => void handleAction('singer', { muteDays: 7 })}>
        <span class="sheet-opt-title">7 天内别放这个歌手</span>
        <span class="sheet-opt-sub">到期自动恢复</span>
      </button>
    </div>
    <div class="sheet-reasons">
      <span class="sheet-reasons-label">原因（可选，帮电台学得更准）</span>
      <div class="sheet-reason-chips">
        {#each DISLIKE_REASON_TAGS as tag (tag)}
          <button
            type="button"
            class="reason-chip"
            class:active={dislikeReasonTag === tag}
            onclick={() => (dislikeReasonTag = dislikeReasonTag === tag ? '' : tag)}>{tag}</button
          >
        {/each}
      </div>
    </div>
    <button
      type="button"
      class="taste-link"
      onclick={() => {
        onclose()
        onopentaste()
      }}
    >
      管理我的电台口味 ›
    </button>
  </div>
</div>

<style lang="less">
  .sheet-mask {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    background: rgb(0 0 0 / 42%);
  }
  .dislike-sheet {
    width: 100%;
    max-width: 520px;
    max-height: 82%;
    padding: 14px 16px calc(14px + env(safe-area-inset-bottom, 0px));
    overflow-y: auto;
    background: var(--color-content-background);
    border-radius: 18px 18px 0 0;
    animation: dislike-sheet-up 0.2s ease;
  }
  .sheet-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .sheet-title {
    font-size: 15px;
    font-weight: 600;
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
  .sheet-song {
    margin: 2px 0 10px;
    overflow: hidden;
    font-size: 12px;
    color: var(--color-font-label);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sheet-options {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
  }
  .sheet-opt {
    display: flex;
    flex-flow: column nowrap;
    gap: 1px;
    align-items: flex-start;
    padding: 9px 12px;
    text-align: left;
    cursor: pointer;
    background: var(--color-primary-background);
    border: 1px solid transparent;
    border-radius: 12px;

    &:active {
      border-color: var(--color-primary-alpha-500);
    }
  }
  .sheet-opt-title {
    font-size: 14px;
    color: var(--color-font);
  }
  .sheet-opt-sub {
    font-size: 11px;
    color: var(--color-font-label);
  }
  .sheet-reasons {
    margin-top: 10px;
  }
  .sheet-reasons-label {
    font-size: 11px;
    color: var(--color-font-label);
  }
  .sheet-reason-chips {
    display: flex;
    flex-flow: row wrap;
    gap: 6px;
    margin-top: 6px;
  }
  .reason-chip {
    padding: 4px 12px;
    font-size: 12px;
    color: var(--color-font-label);
    cursor: pointer;
    background: var(--color-primary-background);
    border: 1px solid transparent;
    border-radius: 999px;

    &.active {
      color: var(--color-primary);
      border-color: var(--color-primary);
    }
  }
  .taste-link {
    display: block;
    width: 100%;
    padding: 10px 0 2px;
    margin-top: 8px;
    font-size: 12px;
    color: var(--color-primary);
    text-align: center;
    cursor: pointer;
    background: transparent;
    border: none;
  }
  @keyframes dislike-sheet-up {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
</style>
