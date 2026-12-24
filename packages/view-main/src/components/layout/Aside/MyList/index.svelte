<script>
  import List from './List.svelte'
  // console.log(params)
</script>

<div class="container">
  <List />
</div>

<style lang="less">
  .container {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    margin-top: 10px;
    overflow: hidden;
  }
</style>
