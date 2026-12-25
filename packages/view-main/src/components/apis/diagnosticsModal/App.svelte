<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { showNotify } from '@/components/apis/notify'
  import { diagErrors } from '@/modules/diagnostics/errors'
  import {
    getAudioContext,
    getCurrentTime,
    getEffectiveVolume,
    getMute,
    getReadyState,
    getSrc,
    isAudioPaused,
    isGaplessEnabled,
    isWebAudioRouted,
  } from '@/plugins/player'
  import { getExtensionConfigValues } from '@/shared/ipc/extension'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let loading = $state(false)
  let data = $state.raw<Record<string, unknown>>({})
  let resolveClose: (() => void) | null = null

  const collect = async (): Promise<Record<string, unknown>> => {
    const info: Record<string, unknown> = {}
    info.time = new Date().toISOString()
    info.online = navigator.onLine
    info.visibility = document.visibilityState
    info.ua = navigator.userAgent
    const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null
    info.serviceWorker = { supported: !!sw, controller: sw?.controller?.scriptURL ?? null }
    const ctx = getAudioContext()
    info.audio = {
      paused: isAudioPaused(),
      readyState: getReadyState(),
      currentTime: Math.round(getCurrentTime() * 100) / 100,
      effectiveVolume: Math.round(getEffectiveVolume() * 1000) / 1000,
      muted: getMute(),
      gapless: isGaplessEnabled(),
      srcTail: (getSrc() ?? '').slice(-28),
    }
    info.audioContext = { state: ctx?.state ?? 'none', routed: isWebAudioRouted() }
    const audioSession = (navigator as Navigator & { audioSession?: { type?: string } }).audioSession
    info.audioSession = { supported: !!audioSession, type: audioSession?.type ?? 'none' }
    try {
      const now = Date.now()
      const preflight = JSON.parse(localStorage.getItem('radioPreflightCache2') ?? '{}') as Record<
        string,
        { ok: boolean; at: number }
      >
      const entries = Object.values(preflight)
      const fresh = entries.filter((entry) => now - entry.at < 30 * 60 * 1000)
      info.preflightCache = { total: entries.length, fresh: fresh.length, ok: fresh.filter((entry) => entry.ok).length }
      const pool = JSON.parse(localStorage.getItem('radioCandidatePool') ?? '{}') as { at?: number; songs?: unknown[] }
      info.candidatePool = {
        count: Array.isArray(pool.songs) ? pool.songs.length : 0,
        ageMin: typeof pool.at === 'number' ? Math.round((now - pool.at) / 60000) : null,
      }
      const probe = JSON.parse(localStorage.getItem('radioSourceProbe') ?? 'null') as {
        at: number
        results: Record<string, { searchOk: boolean; mediaOk: boolean; mediaMs?: number }>
      } | null
      if (probe) {
        info.probe = {
          ageMin: Math.round((now - probe.at) / 60000),
          results: Object.fromEntries(
            Object.entries(probe.results).map(([name, r]) => [
              name,
              r.searchOk && r.mediaOk ? `ok ${r.mediaMs ?? ''}` : r.searchOk ? `media✗ ${r.mediaMs ?? ''}` : 'search✗',
            ])
          ),
        }
      }
    } catch {}
    try {
      const cfg = (await getExtensionConfigValues('musicfree-source-loader', [
        'enabledSubscriptionSources',
        'subscribedSources',
      ])) as {
        enabledSubscriptionSources?: string[]
        subscribedSources?: Array<{
          id?: string
          platform?: string
          health?: { searchOk?: boolean; mediaOk?: boolean; mediaMs?: number }
        }>
      }
      const enabled = new Set(cfg.enabledSubscriptionSources ?? [])
      info.enabledSources = (cfg.subscribedSources ?? [])
        .filter((s) => s.id && enabled.has(s.id))
        .map((s) => ({
          platform: s.platform ?? s.id,
          searchOk: s.health?.searchOk,
          mediaOk: s.health?.mediaOk,
          mediaMs: s.health?.mediaMs,
        }))
    } catch {}
    info.errors = diagErrors.slice(-20)
    return info
  }

  const refresh = async () => {
    if (loading) return
    loading = true
    try {
      data = await collect()
    } finally {
      loading = false
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2))
      showNotify('诊断信息已复制到剪贴板', 2)
    } catch {
      showNotify('复制失败，请手动选择文本', 3)
    }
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

  $effect(() => {
    if (!visible) return
    const timer = window.setInterval(() => void refresh(), 3000)
    return () => window.clearInterval(timer)
  })
</script>

<Modal
  bind:visible
  teleport="#root"
  width="620px"
  maxwidth="95vw"
  maxheight="86%"
  bgclose
  closebtn={true}
  title="诊断面板"
  onafterleave={onafterleave}
  onclose={handleClose}
>
  <div class="main">
    <div class="toolbar">
      <span class="hint">每 3 秒自动刷新，可直接复制发给排查者</span>
      <div class="toolbar-btns">
        <Btn min onclick={() => void refresh()}>刷新</Btn>
        <Btn min onclick={() => void copy()}>复制全部</Btn>
        <Btn min onclick={handleClose}>关闭</Btn>
      </div>
    </div>
    <pre class="json">{JSON.stringify(data, null, 2)}</pre>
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
  }
  .toolbar {
    display: flex;
    flex: none;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }
  .hint {
    font-size: 12px;
    color: var(--color-font-label);
  }
  .toolbar-btns {
    display: flex;
    flex: none;
    gap: 6px;
  }
  .json {
    flex: auto;
    min-height: 0;
    padding: 10px;
    margin: 0;
    overflow: auto;
    font-family: Menlo, Consolas, monospace;
    font-size: 11px;
    line-height: 1.5;
    color: var(--color-font);
    white-space: pre-wrap;
    word-break: break-all;
    background: var(--color-primary-background);
    border: 1px solid var(--color-border);
    border-radius: 8px;
  }
</style>
