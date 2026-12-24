<script lang="ts">
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { t } from '@/plugins/i18n'
  import { getPlayStatistics } from '@/shared/ipc/list'
  import { onMount } from 'svelte'

  let stats = $state<AnyListen.IPCList.PlayStatistics | null>(null)
  let loading = $state(true)
  let error = $state('')

  const load = async () => {
    loading = true
    error = ''
    try {
      stats = await getPlayStatistics()
    } catch (err) {
      error = (err as Error).message
    } finally {
      loading = false
    }
  }

  onMount(() => {
    void load()
  })

  const formatDuration = (seconds: number) => {
    const total = Math.max(0, Math.round(seconds))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    if (h > 0) return $t('stats__duration_hm', { h, m })
    if (m > 0) return $t('stats__duration_m', { m })
    return $t('stats__duration_s', { s })
  }

  const topSongs = $derived(stats?.songs.slice(0, 10) ?? [])
  const topSingers = $derived(stats?.singers.slice(0, 10) ?? [])
  const maxHourCount = $derived(stats ? Math.max(1, ...stats.hours) : 1)
  const peakHour = $derived.by(() => {
    if (!stats) return -1
    let idx = -1
    let max = 0
    stats.hours.forEach((count, hour) => {
      if (count > max) {
        max = count
        idx = hour
      }
    })
    return idx
  })
  const isEmpty = $derived(!loading && !error && stats && stats.totalCount === 0)
</script>

<div class="view-container container">
  <header class="toolbar">
    <span class="title">{$t('stats__title')}</span>
    <button type="button" class="refresh-btn" aria-label={$t('stats__refresh')} onclick={() => void load()}>
      <SvgIcon name="refresh" />
    </button>
  </header>

  <div class="scroll">
    {#if loading && !stats}
      <div class="tip">Loading...</div>
    {:else if error}
      <div class="tip error">{$t('stats__load_failed', { message: error })}</div>
    {:else if isEmpty}
      <div class="tip">{$t('stats__empty')}</div>
    {:else if stats}
      <div class="summary">
        <div class="stat-card">
          <div class="stat-value">{stats.totalCount}</div>
          <div class="stat-label">{$t('stats__total_count')}</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">{formatDuration(stats.totalTime)}</div>
          <div class="stat-label">{$t('stats__total_time')}</div>
        </div>
      </div>

      {#if topSongs.length}
        <section class="section">
          <h3 class="section-title">{$t('stats__top_songs')}</h3>
          <div class="rank-list">
            {#each topSongs as song, i (`${song.name}::${song.singer}`)}
              <div class="rank-item">
                <span class="rank" class:top3={i < 3}>{i + 1}</span>
                <div class="rank-main">
                  <p class="rank-name">{song.name}</p>
                  <p class="rank-sub">{song.singer}</p>
                </div>
                <span class="rank-count">{$t('stats__plays', { count: song.count })}</span>
              </div>
            {/each}
          </div>
        </section>
      {/if}

      {#if topSingers.length}
        <section class="section">
          <h3 class="section-title">{$t('stats__top_singers')}</h3>
          <div class="rank-list">
            {#each topSingers as singer, i (singer.name || `unknown_${i}`)}
              <div class="rank-item">
                <span class="rank" class:top3={i < 3}>{i + 1}</span>
                <div class="rank-main">
                  <p class="rank-name">{singer.name || '—'}</p>
                </div>
                <span class="rank-count">{$t('stats__plays', { count: singer.count })}</span>
              </div>
            {/each}
          </div>
        </section>
      {/if}

      <section class="section">
        <h3 class="section-title">
          {$t('stats__hours')}
          {#if peakHour >= 0}
            <span class="section-sub">{$t('stats__peak_hour', { hour: peakHour })}</span>
          {/if}
        </h3>
        <div class="hours-chart">
          {#each stats.hours as count, hour (hour)}
            <div class="hour-col" title={`${hour}:00 · ${$t('stats__plays', { count })}`}>
              <div class="hour-bar-wrap">
                <div
                  class="hour-bar"
                  class:peak={peakHour === hour}
                  style={`height:${count ? Math.max(4, (count / maxHourCount) * 100) : 0}%`}
                ></div>
              </div>
              <span class="hour-label">{hour % 3 === 0 ? hour : ''}</span>
            </div>
          {/each}
        </div>
      </section>
    {/if}
  </div>
</div>

<style lang="less">
  .container {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-height: 0;
  }

  .toolbar {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
  }
  .title {
    font-size: 16px;
    font-weight: 500;
  }
  .refresh-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    font-size: 16px;
    color: var(--color-font-label);
    cursor: pointer;
    background: transparent;
    border: none;
    border-radius: 50%;
    &:hover {
      color: var(--color-font);
      background-color: var(--color-primary-background-hover);
    }
  }

  .scroll {
    flex: auto;
    min-height: 0;
    padding: 0 16px 24px;
    overflow-y: auto;
  }

  .tip {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 40px 16px;
    font-size: 14px;
    color: var(--color-400);
    text-align: center;
    &.error {
      color: var(--color-font-error);
    }
  }

  .summary {
    display: flex;
    flex-flow: row nowrap;
    gap: 10px;
  }
  .stat-card {
    flex: 1;
    min-width: 0;
    padding: 14px 16px;
    background-color: var(--color-primary-background);
    border-radius: @radius-border;
  }
  .stat-value {
    font-size: 20px;
    font-weight: 600;
    line-height: 1.2;
    .mixin-ellipsis-1();
  }
  .stat-label {
    margin-top: 4px;
    font-size: 12px;
    color: var(--color-font-label);
  }

  .section {
    margin-top: 20px;
  }
  .section-title {
    display: flex;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: baseline;
    margin: 0 0 8px;
    font-size: 14px;
    font-weight: 600;
  }
  .section-sub {
    font-size: 12px;
    font-weight: 400;
    color: var(--color-font-label);
  }

  .rank-list {
    display: flex;
    flex-flow: column nowrap;
  }
  .rank-item {
    display: flex;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    padding: 7px 0;
    border-bottom: 1px solid var(--color-primary-light-300-alpha-700);
    &:last-child {
      border-bottom: none;
    }
  }
  .rank {
    flex: none;
    width: 20px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-font-label);
    text-align: center;
    &.top3 {
      color: var(--color-primary);
    }
  }
  .rank-main {
    flex: auto;
    min-width: 0;
  }
  .rank-name {
    font-size: 14px;
    .mixin-ellipsis-1();
  }
  .rank-sub {
    margin-top: 2px;
    font-size: 12px;
    color: var(--color-font-label);
    .mixin-ellipsis-1();
  }
  .rank-count {
    flex: none;
    font-size: 12px;
    color: var(--color-font-label);
  }

  .hours-chart {
    display: flex;
    flex-flow: row nowrap;
    gap: 2px;
    align-items: flex-end;
    height: 140px;
    padding-top: 8px;
  }
  .hour-col {
    display: flex;
    flex: 1;
    flex-flow: column nowrap;
    align-items: center;
    min-width: 0;
    height: 100%;
  }
  .hour-bar-wrap {
    display: flex;
    flex: auto;
    align-items: flex-end;
    width: 100%;
    min-height: 0;
  }
  .hour-bar {
    width: 100%;
    min-height: 0;
    background-color: var(--color-primary-light-500-alpha-400);
    border-radius: 2px 2px 0 0;
    transition: height 0.25s ease;
    &.peak {
      background-color: var(--color-primary);
    }
  }
  .hour-label {
    flex: none;
    height: 16px;
    font-size: 10px;
    line-height: 16px;
    color: var(--color-font-label);
  }
</style>
