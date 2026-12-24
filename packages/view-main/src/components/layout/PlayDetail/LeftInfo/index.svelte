<script lang="ts">
  import Cover from './Cover.svelte'
  import Info from './Info.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import PlayerMusicHeartBtn from '@/components/common/PlayerMusicHeartBtn.svelte'
  import HeartbeatBtn from '@/components/common/HeartbeatBtn.svelte'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import { setShowPlayDetail } from '@/modules/playDetail/store/action'
  import { startHeartbeatRadio } from '@/modules/radio/actions'
  import { t } from '@/plugins/i18n'
  // let { introend }: { introend: boolean } = $props()

  const startLocalHeartbeat = () => {
    const info = $playMusicInfo?.musicInfo
    if (!info) return
    // 收起本地播放器，明显切换到心动电台播放页（RadioPage 从右侧滑入）
    setShowPlayDetail(false)
    void startHeartbeatRadio(info)
  }
</script>

<div class="left-info">
  <Cover />
  <Info />
  {#if $playMusicInfo?.musicInfo?.isLocal}
    <div class="mobile-heart">
      <button
        type="button"
        class="local-heartbeat-btn"
        aria-label={$t('radio__heartbeat_mode')}
        title={$t('radio__heartbeat_mode')}
        onclick={startLocalHeartbeat}
      >
        <SvgIcon name="love" />
        <span>{$t('radio__heartbeat_mode')}</span>
      </button>
    </div>
  {:else}
    <div class="mobile-heart">
      <PlayerMusicHeartBtn />
      <HeartbeatBtn />
    </div>
  {/if}
</div>

<style lang="less">
  .left-info {
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    align-items: center;
    width: 50%;
    padding: 14px 15px 14px 20px;
    contain: strict;
    // transition: flex-basis @transition-normal;

    --content-width: 72%;
  }

  .mobile-heart {
    display: none;
  }

  @media (max-width: 900px) {
    .left-info {
      flex-flow: row nowrap;
      gap: 12px;
      align-items: center;
      width: 100%;
      padding: 8px 16px;
      contain: none;

      --content-width: 56px;
    }

    .mobile-heart {
      display: flex;
      flex: none;
      gap: 4px;
      align-items: center;
      padding-left: 4px;

      :global(.icon .btn) {
        width: 40px;
        height: 40px;
        padding: 0;
      }
    }
    .local-heartbeat-btn {
      display: inline-flex;
      flex: none;
      gap: 5px;
      align-items: center;
      padding: 8px 12px;
      font-size: 12px;
      font-weight: 600;
      color: #ff7aa0;
      white-space: nowrap;
      cursor: pointer;
      background: rgb(255 92 138 / 12%);
      border: 1px solid rgb(255 92 138 / 32%);
      border-radius: 999px;
      box-shadow: 0 6px 18px -8px rgb(255 92 138 / 45%);
      transition:
        transform 0.16s ease,
        background-color 0.2s ease;

      :global(.svg-icon) {
        font-size: 14px;
      }
      &:active {
        background: rgb(255 92 138 / 22%);
        transform: scale(0.94);
      }
    }
  }
</style>
