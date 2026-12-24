<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { showNotify } from '@/components/apis/notify'
  import { getTasteSnapshot, type TasteSnapshot } from '@/modules/radio/actions'
  import {
    getAllStyleBias,
    getExplorationRate,
    getExplorationRateOverride,
    setExplorationRateOverride,
    setStyleBias,
  } from '@/modules/radio/feedback'

  const STYLE_LABELS: Record<string, string> = {
    pop: '华语流行',
    cantonese: '粤语',
    guofeng: '国风',
    western: '英文/欧美',
    rap: '说唱',
    country: '乡村',
  }
  const BIAS_OPTIONS = [
    { value: 0.5, label: '少听' },
    { value: 1, label: '正常' },
    { value: 2, label: '多听' },
  ]

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let loading = $state(false)
  let snapshot = $state.raw<TasteSnapshot>({ styles: [], topSingers: [] })
  let bias = $state<Record<string, number>>({})
  let explore = $state<number | null>(null)
  let autoRate = $state(0.12)
  let resolveClose: (() => void) | null = null

  const refresh = async () => {
    if (loading) return
    loading = true
    try {
      snapshot = await getTasteSnapshot()
      bias = getAllStyleBias()
      explore = getExplorationRateOverride()
      autoRate = getExplorationRate()
    } finally {
      loading = false
    }
  }

  const shareOf = (key: string) => snapshot.styles.find((item) => item.key === key)?.share ?? 0
  const styleKeys = $derived(
    Array.from(new Set([...Object.keys(STYLE_LABELS), ...snapshot.styles.map((item) => item.key)]))
  )

  const handleBias = (key: string, value: number) => {
    setStyleBias(key, value)
    bias = getAllStyleBias()
  }
  const handleExplore = (value: number | null) => {
    setExplorationRateOverride(value)
    explore = getExplorationRateOverride()
    autoRate = getExplorationRate()
  }

  export const show = () => {
    visible = true
    void refresh()
    return new Promise<void>((resolve) => {
      resolveClose = resolve
    })
  }
  const handleClose = () => {
    visible = false
    resolveClose?.()
    resolveClose = null
  }
</script>

<Modal
  bind:visible
  teleport="#root"
  width="520px"
  maxwidth="94vw"
  maxheight="84%"
  bgclose
  title="我的口味画像"
  onafterleave={onafterleave}
  onclose={handleClose}
>
  <div class="main">
    <p class="desc">口味来自你的收藏、评分、听歌次数与本地文件夹曲风；可手动微调，立即生效于下一次选歌。</p>
    <div class="section-title">曲风偏好（可手动加减）</div>
    {#each styleKeys as key (key)}
      <div class="style-row">
        <span class="style-name">{STYLE_LABELS[key] ?? key}</span>
        <div class="style-bar">
          <div class="style-bar-fill" style={`width:${Math.min(100, shareOf(key))}%`}></div>
        </div>
        <span class="style-share">{shareOf(key)}%</span>
        <span class="bias-btns">
          {#each BIAS_OPTIONS as opt (opt.value)}
            <button
              type="button"
              class="bias-btn"
              class:active={Math.abs((bias[key] ?? 1) - opt.value) < 0.01}
              onclick={() => handleBias(key, opt.value)}>{opt.label}</button
            >
          {/each}
        </span>
      </div>
    {/each}
    <div class="section-title">探索新歌比例</div>
    <div class="explore-row">
      {#each [null, 0.08, 0.15, 0.25, 0.35] as opt (String(opt))}
        <button
          type="button"
          class="bias-btn"
          class:active={opt == null ? explore == null : explore != null && Math.abs(explore - opt) < 0.01}
          onclick={() => handleExplore(opt)}
        >
          {opt == null ? '自动' : `${Math.round(opt * 100)}%`}
        </button>
      {/each}
      <span class="explore-tip">当前生效：{Math.round(autoRate * 100)}%（越高越爱推新歌手）</span>
    </div>
    {#if snapshot.topSingers.length}
      <div class="section-title">常听歌手</div>
      <div class="singers">
        {#each snapshot.topSingers as singer (singer.name)}
          <span class="singer-chip">{singer.name} ×{singer.count}</span>
        {/each}
      </div>
    {/if}
    <div class="footer">
      <Btn min onclick={handleClose}>完成</Btn>
    </div>
  </div>
</Modal>

<style lang="less">
  .main {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    gap: 8px;
    min-height: 0;
    padding: 12px 15px 15px;
    overflow-y: auto;
  }
  .desc {
    font-size: 12px;
    line-height: 1.5;
    color: var(--color-font-label);
  }
  .section-title {
    margin-top: 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-font);
  }
  .style-row {
    display: flex;
    gap: 8px;
    align-items: center;
    font-size: 12px;
  }
  .style-name {
    flex: none;
    width: 64px;
    color: var(--color-font);
  }
  .style-bar {
    flex: auto;
    height: 6px;
    overflow: hidden;
    background: var(--color-primary-background);
    border-radius: 3px;
  }
  .style-bar-fill {
    height: 100%;
    background: var(--color-primary);
    border-radius: 3px;
    transition: width 0.3s ease;
  }
  .style-share {
    flex: none;
    width: 34px;
    text-align: right;
    color: var(--color-font-label);
  }
  .bias-btns {
    display: flex;
    flex: none;
    gap: 4px;
  }
  .bias-btn {
    padding: 3px 8px;
    font-size: 11px;
    color: var(--color-font-label);
    cursor: pointer;
    background: var(--color-primary-background);
    border: 1px solid transparent;
    border-radius: 999px;
    &.active {
      font-weight: 600;
      color: var(--color-primary);
      border-color: var(--color-primary-alpha-700);
    }
  }
  .explore-row {
    display: flex;
    flex-flow: row wrap;
    gap: 6px;
    align-items: center;
  }
  .explore-tip {
    font-size: 11px;
    color: var(--color-font-label);
  }
  .singers {
    display: flex;
    flex-flow: row wrap;
    gap: 6px;
  }
  .singer-chip {
    padding: 3px 9px;
    font-size: 11px;
    color: var(--color-font);
    background: var(--color-primary-background);
    border-radius: 999px;
  }
  .footer {
    display: flex;
    justify-content: flex-end;
    margin-top: 6px;
  }
</style>
