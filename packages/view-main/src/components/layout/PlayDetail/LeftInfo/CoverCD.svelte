<script lang="ts">
  import Image from '@/components/base/Image.svelte'
  import { musicInfo, playerPlaying } from '@/modules/player/reactive.svelte'
  import { onVisibilityChange } from '@any-listen/web'
  import { onMount } from 'svelte'

  // let { introend }: { introend: boolean } = $props()

  let pic = $derived($musicInfo.pic)
  let visible = $state(true)

  onMount(() => {
    return onVisibilityChange((hidden) => {
      visible = !hidden
    })
  })
</script>

<div class="cover">
  <span class="top-dot"></span>
  <span class="bottom-dot"></span>

  <div class="disc" class:playing={$playerPlaying && visible}>
    <Image src={pic} />
    <span class="disc-sheen" aria-hidden="true"></span>
    <span class="disc-hole" aria-hidden="true"></span>
  </div>
</div>

<style lang="less">
  .cover {
    position: relative;
    box-sizing: border-box;
    flex: none;
    width: var(--content-width);
    aspect-ratio: 1 / 1;
    // padding: 5%;
    contain: layout paint;
    background-color: var(--color-primary-light-300-alpha-800);
    border-radius: 6px;
    box-shadow: 0 0 6px var(--color-primary-alpha-500);
    opacity: 0.8;

    .mixin-dot(@color: var(--color-primary-light-300-alpha-800)) {
      .mixin-after();

      width: 7%;
      aspect-ratio: 1 / 1;
      background-color: @color;
      border-radius: 50%;
      box-shadow: inset 0 0 4px var(--color-primary-dark-300-alpha-800);
    }

    .top-dot {
      &::before {
        top: 5%;
        left: 5%;
        .mixin-dot();
      }
      &::after {
        top: 5%;
        right: 5%;
        .mixin-dot();
      }
    }
    .bottom-dot {
      &::before {
        bottom: 5%;
        left: 5%;
        .mixin-dot();
      }
      &::after {
        right: 5%;
        bottom: 5%;
        .mixin-dot();
      }
    }
  }
  .disc {
    position: absolute;
    inset: 5%;
    box-sizing: border-box;
    aspect-ratio: 1 / 1;
    overflow: hidden;
    border-radius: 50%;
    box-shadow: 0 0 4px var(--color-primary-alpha-400);
    animation: spin 18s linear infinite;
    animation-play-state: paused;

    &.playing {
      animation-play-state: running;
    }

    :global(.pic) {
      width: 100% !important;
      height: 100% !important;
      border-radius: 50%;
      box-shadow: none;
    }
  }
  .disc-sheen {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: conic-gradient(
      from 24deg,
      transparent 0%,
      rgb(255 255 255 / 32%) 10%,
      transparent 22%,
      transparent 52%,
      rgb(255 255 255 / 18%) 64%,
      transparent 76%
    );
    border-radius: 50%;
    mix-blend-mode: screen;
  }
  .disc-hole {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 22%;
    height: 22%;
    pointer-events: none;
    background: radial-gradient(circle, #0d0d0d 0 36%, rgb(0 0 0 / 55%) 38% 46%, transparent 48%);
    border-radius: 50%;
    transform: translate(-50%, -50%);
  }

  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
</style>
