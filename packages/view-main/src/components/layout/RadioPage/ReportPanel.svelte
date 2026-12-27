<script lang="ts">
  import { showNotify } from '@/components/apis/notify'
  import { getWeeklyReport, type WeeklyReport } from '@/modules/radio/feedback'
  import { clipboardWriteText } from '@/shared/ipc/app'
  import { t } from '@/plugins/i18n'

  let { onclose }: { onclose: () => void } = $props()

  const report: WeeklyReport = getWeeklyReport()
  const STYLE_LABELS: Record<string, string> = {
    pop: '华语流行',
    cantonese: '粤语',
    guofeng: '国风',
    western: '英文',
    rap: '说唱',
    country: '乡村',
    other: '其他',
    taste: '偏好',
    heartbeat: '心动',
    random: '随机',
  }
  const reportText = (r: WeeklyReport) => {
    const lines = [
      $t('radio__report_title'),
      $t('radio__report_summary', { songs: r.songs, minutes: r.minutes, finished: r.finished, skipped: r.skipped }),
    ]
    if (r.topSingers.length) {
      lines.push($t('radio__report_top_singers', { list: r.topSingers.map((item) => `${item.name}×${item.count}`).join('、') }))
    }
    if (r.styles.length) {
      lines.push(
        $t('radio__report_styles', {
          list: r.styles.map((item) => `${STYLE_LABELS[item.style] ?? item.style}×${item.count}`).join('、'),
        })
      )
    }
    if (r.weeklyTrend.some((n) => n > 0)) {
      lines.push($t('radio__report_trend', { list: r.weeklyTrend.join(' → ') }))
    }
    if (r.peakHour != null) {
      lines.push($t('radio__report_hours', { from: r.peakHour, to: (r.peakHour + 1) % 24 }))
    }
    if (r.finished + r.skipped > 0) {
      lines.push($t('radio__report_completion', { rate: Math.round(r.completionRate * 100) }))
    }
    return lines.join('\n')
  }
  const exportReport = async () => {
    try {
      await clipboardWriteText(reportText(report))
      showNotify($t('radio__report_copied'), 2)
    } catch {
      showNotify($t('radio__report_copy_failed'), 2)
    }
  }
</script>

<div class="overlay-panel report-panel">
  <div class="panel-header">
    <span>{$t('radio__report_title')}</span>
    <div class="panel-header-actions">
      <button type="button" class="panel-action" onclick={() => void exportReport()}>
        {$t('radio__report_export')}
      </button>
      <button type="button" class="panel-close" onclick={onclose}>×</button>
    </div>
  </div>
  <div class="panel-body">
    <p class="report-line">
      {$t('radio__report_summary', {
        songs: report.songs,
        minutes: report.minutes,
        finished: report.finished,
        skipped: report.skipped,
      })}
    </p>
    {#if report.topSingers.length}
      <p class="report-line">
        {$t('radio__report_top_singers', {
          list: report.topSingers.map((item) => `${item.name}×${item.count}`).join('、'),
        })}
      </p>
    {/if}
    {#if report.styles.length}
      <p class="report-line">
        {$t('radio__report_styles', {
          list: report.styles.map((item) => `${STYLE_LABELS[item.style] ?? item.style}×${item.count}`).join('、'),
        })}
      </p>
    {/if}
    {#if report.weeklyTrend.some((n) => n > 0)}
      <p class="report-line">
        {$t('radio__report_trend', { list: report.weeklyTrend.join(' → ') })}
      </p>
    {/if}
    {#if report.peakHour != null}
      <p class="report-line">
        {$t('radio__report_hours', { from: report.peakHour, to: (report.peakHour + 1) % 24 })}
      </p>
    {/if}
    {#if report.finished + report.skipped > 0}
      <p class="report-line">
        {$t('radio__report_completion', { rate: Math.round(report.completionRate * 100) })}
      </p>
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
  .report-line {
    margin: 10px 0;
    font-size: 13px;
    line-height: 1.6;
  }
</style>
