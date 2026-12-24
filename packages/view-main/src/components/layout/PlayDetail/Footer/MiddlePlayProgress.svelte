<script lang="ts">
  import PlayerProgressBar from '@/components/common/PlayerProgressBar.svelte'
  import { duration, progress } from '@/modules/player/reactive.svelte'

  const waveBars = Array.from({ length: 56 }, (_, i) =>
    18 + Math.round(Math.abs(Math.sin(i * 0.71) * Math.cos(i * 0.33 + 0.6)) * 82)
  )
</script>

<div class="middle-play-progress">
  <span>{$progress.nowPlayTimeStr}</span>
  <div class="progress">
    <div class="waveform" aria-hidden="true">
      {#each waveBars as h, i (i)}<span style={`height:${h}%`}></span>{/each}
    </div>
    <PlayerProgressBar />
  </div>
  <!-- <span style="margin: 0 1px;">/</span> -->
  <span>{$duration.label}</span>
</div>

<style lang="less">
  .middle-play-progress {
    // padding-left: 10px;
    display: flex;
    // position: relative;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    width: 30%;
    font-size: 13px;
    color: var(--color-550);
  }
  .progress {
    // width: 160px;
    position: relative;
    // position: absolute;
    // top: 0;
    // left: 0;
    // width: 100%;
    flex: auto;
    padding: 8px 0;
    // padding-bottom: 6px;
    margin: 0 8px;

    > :global(.progress) {
      position: relative;
      z-index: 1;
    }
    /* 拖动/点击热区：跟随进度条外层（含上下 padding），覆盖整个进度区域 */
    > :global(.progress-mask) {
      position: absolute;
      inset: 0;
      z-index: 2;
      width: auto;
      height: auto;
    }
  }
  .waveform {
    position: absolute;
    top: 50%;
    right: 2px;
    left: 2px;
    display: none;
    gap: 2px;
    align-items: center;
    height: 26px;
    pointer-events: none;
    opacity: 0.4;
    transform: translateY(-50%);

    span {
      flex: 1;
      min-width: 1px;
      background: linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-primary) 80%, #fff),
        color-mix(in srgb, var(--color-primary) 60%, #000)
      );
      border-radius: 2px;
    }
  }
  :global(.play-detail.local-mode) .waveform {
    display: flex;
  }

  @media (max-width: 900px) {
    .middle-play-progress {
      padding: 0 4px;
    }
    .progress {
      padding: 16px 0;
      margin: 0 10px;
    }
  }
</style>
