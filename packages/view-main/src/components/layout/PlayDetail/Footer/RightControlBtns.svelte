<script lang="ts">
  import TogglePlayModeBtn from '@/components/common/TogglePlayModeBtn.svelte'
  import SleepTimerBtn from '@/components/common/SleepTimerBtn.svelte'
  import VolumeBtn from '@/components/common/VolumeBtn.svelte'
  import PlaylistBtn from '@/components/common/PlaylistBtn/index.svelte'
  import PlayerMusicHeartBtn from '@/components/common/PlayerMusicHeartBtn.svelte'
  import HeartbeatBtn from '@/components/common/HeartbeatBtn.svelte'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
</script>

<div class="container">
  {#if !$playMusicInfo?.musicInfo?.isLocal}
    <PlayerMusicHeartBtn />
  {/if}
  <HeartbeatBtn />
  <PlaylistBtn />
  <VolumeBtn />
  <TogglePlayModeBtn />
  {#if !$playMusicInfo?.musicInfo?.isLocal}
    <SleepTimerBtn />
  {/if}
</div>

<style lang="less">
  .container {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 15px;
  }
</style>
