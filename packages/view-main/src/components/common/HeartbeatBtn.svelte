<script lang="ts">
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import { setShowPlayDetail } from '@/modules/playDetail/store/action'
  import { startHeartbeatRadio } from '@/modules/radio/actions'
  import { t } from '@/plugins/i18n'

  const heartbeat = () => {
    const info = $playMusicInfo?.musicInfo
    if (!info) return
    // 如果是从播放详情页点进来的，收起详情页，明确切到心动电台播放页
    setShowPlayDetail(false)
    void startHeartbeatRadio(info)
  }
</script>

<div class="icon">
  <button
    type="button"
    class="btn"
    aria-label={$t('radio__heartbeat_mode')}
    title={$t('radio__heartbeat_mode')}
    onclick={heartbeat}
  >
    <SvgIcon name="headphones" />
  </button>
</div>

<style lang="less">
  .icon :global {
    .btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      padding: 0;
      font-size: 20px;
      color: var(--color-button-font);
      cursor: pointer;
      background-color: transparent;
      border: none;
      opacity: 1;
      transition: @transition-fast;
      transition-property: color, opacity;

      &:hover {
        opacity: 0.8;
      }
      &:active {
        opacity: 0.6;
      }
    }
  }
</style>
