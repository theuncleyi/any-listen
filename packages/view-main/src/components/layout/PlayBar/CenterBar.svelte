<script>
  import PlayInfo from './components/PlayInfo.svelte'
  import Pic from './components/Pic.svelte'
  import ControlBtns from './components/ControlBtns.svelte'
  import PlayBtns from './components/PlayBtns.svelte'
  import MiddlePlayProgress from './components/MiddlePlayProgress.svelte'
  import CenterControlLayout from './components/CenterControlLayout.svelte'
  import PlayerProgressBar from '@/components/common/PlayerProgressBar.svelte'
  // export let params = {}

  // console.log(params)
</script>

<CenterControlLayout>
  {#snippet left()}
    <Pic />
    <PlayInfo />
  {/snippet}
  {#snippet center()}
    <div class="progress">
      <MiddlePlayProgress />
    </div>
  {/snippet}
  {#snippet right()}
    <PlayBtns small />
    <ControlBtns />
  {/snippet}
  <div class="mobile-progress">
    <PlayerProgressBar />
  </div>
</CenterControlLayout>

<style lang="less">
  .progress {
    display: flex;
    flex: 2;
    flex-flow: row nowrap;
    align-items: center;
    min-width: 0;
    margin: 0 4px 0 12px;
    contain: layout;

    :global(> .middle-play-progress) {
      width: 100%;
    }
  }

  .mobile-progress {
    display: none;
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    z-index: 3;
    height: 22px;

    :global {
      .progress {
        height: 3px;
        background-color: var(--color-primary-light-100-alpha-800);
        border-radius: 0;
      }
      .progress-bar2 {
        background-color: var(--color-primary);
      }
      .progress-bar3 {
        background-color: var(--color-primary-alpha-500);
      }
      .progress-mask {
        height: 22px;
      }
    }
  }

  @media (max-width: 900px) {
    .progress {
      display: none;
    }
    .mobile-progress {
      display: block;
    }
    :global(.playbar-control-btns) {
      display: none;
    }
  }
</style>
