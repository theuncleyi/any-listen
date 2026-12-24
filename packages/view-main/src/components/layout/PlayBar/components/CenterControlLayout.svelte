<script lang="ts">
  import Container from './Container.svelte'
  import PlayBtns from './PlayBtns.svelte'
  import type { Snippet } from 'svelte'
  let {
    left,
    right,
    center,
    children,
  }: {
    left: Snippet
    right: Snippet
    center?: Snippet
    children?: Snippet
  } = $props()
</script>

<Container>
  {@render children?.()}
  <div class="side">
    {@render left()}
  </div>
  {#if center}
    {@render center()}
  {:else}
    <PlayBtns />
  {/if}
  <div class="side right">
    {@render right()}
    <div class="space"></div>
  </div>
</Container>

<style lang="less">
  .side {
    position: relative;
    display: flex;
    flex: 1;
    flex-flow: row nowrap;
    align-items: center;
    min-width: 0;
    height: 100%;
  }

  .right {
    justify-content: flex-end;
  }
  .space {
    padding-right: 10px;
  }

  @media (max-width: 900px) {
    .right {
      justify-content: center;
      padding-right: 12px;
    }
    .space {
      padding-right: 0;
    }
  }
</style>
