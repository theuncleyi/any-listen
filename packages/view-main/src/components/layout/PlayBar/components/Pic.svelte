<script lang="ts">
  import Image from '@/components/base/Image.svelte'
  import { scrollListTo } from '@/modules/app/store/action'
  import { setShowPlayDetail } from '@/modules/playDetail/store/commit'
  import { musicInfo, playerPlaying } from '@/modules/player/reactive.svelte'
  import { playerState } from '@/modules/player/store/state'
  import { openRadioPage } from '@/modules/radio/actions'
  import { radioState } from '@/modules/radio/state.svelte'
  let pic = $derived($musicInfo.pic)
</script>

<div class="container">
  <button
    type="button"
    class="btn"
    class:playing={$playerPlaying}
    onclick={() => {
      // 电台播放中进入电台页面，普通播放才进入常规播放详情页
      if (radioState.active) openRadioPage()
      else setShowPlayDetail(true)
    }}
    oncontextmenu={() => {
      let mInfo = playerState.playMusicInfo
      if (!mInfo) return
      scrollListTo(mInfo.listId, mInfo.source, mInfo.musicInfo)
    }}
  >
    <Image decoding="auto" loading="eager" src={pic} />
  </button>
</div>

<style lang="less">
  .container {
    flex: none;
    min-width: 0;
    // width: @height-player;
    height: 100%;
    padding: 8px 10px;
  }
  .btn {
    display: block;
    height: 100%;
    aspect-ratio: 1;
    // aspect-ratio: 1;
    padding: 0;
    overflow: hidden;
    cursor: pointer;
    background: none;
    border: none;
    border-radius: 50%;
    animation: bar-cover-spin 18s linear infinite;
    animation-play-state: paused;
    transition: opacity @transition-fast;

    &.playing {
      animation-play-state: running;
    }
    &:hover {
      opacity: 0.6;
    }

    :global(.pic) {
      border-radius: 50% !important;
    }
  }

  @keyframes bar-cover-spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
</style>
