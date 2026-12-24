<script lang="ts">
  import ListItem from './ListItem.svelte'
  import Header from './Header.svelte'
  import Menu from './Menu.svelte'
  import { useListItemHeight } from '@/modules/app/reactive.svelte'
  import type { Position } from '@/components/base/Menu.svelte'
  import { getAllList } from '@/modules/musicLibrary/store/actions'
  import { scrollPointerEvents } from '@/shared/compositions/scrollPointerEvents.svelte'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { defaultLists, useUserList } from '@/modules/musicLibrary/reactive.svelte'
  import type { ComponentExports } from 'svelte'
  import { sortable } from '@/shared/compositions/sortable.svelte'
  import { updateUserListPosition } from './action'
  import { LIST_IDS } from '@any-listen/common/constants'
  // console.log(params)
  const listItemHeight = useListItemHeight(3.2)
  const picStyle = $derived(`height:${listItemHeight.val * 0.64}px; width:${listItemHeight.val * 0.64}px;`)

  let menu: ComponentExports<typeof Menu>

  const userLists = useUserList(null)
  // 分类：按歌手 / 按评分（从默认列表拎出来单独成组）
  const classifyLists = $derived(
    $defaultLists.filter((item) => item.id === LIST_IDS.ARTIST || item.id === LIST_IDS.RATING)
  )
  // 其余用户/本地文件夹列表（可拖拽排序）
  const lists = $derived(userLists.val)
  let activeKey = $state('')

  const showMenu = (item: AnyListen.List.MyListInfo | null, position: Position) => {
    menu.show(item, position)
  }
</script>

<div class="list">
  {#await getAllList()}
    <div class="list-container tip">Loading...</div>
  {:then _}
    <div
      class="list-container my-list-container"
      role="list"
      tabindex="-1"
      {@attach scrollPointerEvents}
      {@attach verticalScrollbar({ offset: '0', scrollbarWidth: '0.375rem' })}
      oncontextmenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        activeKey = ''
        showMenu(null, { x: event.pageX, y: event.pageY })
      }}
    >
      <div class="section-title">分类</div>
      <ul class="list-group">
        {#each classifyLists as item, index (item.id)}
          <li class="list-item default-list" data-id={item.id}>
            <ListItem
              listInfo={item}
              active={activeKey === `classify:${index}`}
              {index}
              {picStyle}
              oncontextmenu={(event) => {
                event.preventDefault()
                event.stopPropagation()
                activeKey = `classify:${index}`
                showMenu(item, { x: event.pageX, y: event.pageY })
              }}
            />
          </li>
        {/each}
      </ul>
      <Header />
      <ul
        class="list-group"
        {@attach sortable({
          onupdate: (parentId, id, toTargetId, position) => {
            void updateUserListPosition(id, position)
          },
          filter: 'default-list',
          activeElement: 'my-list-container',
        })}
      >
        {#each lists as item, index (item.id)}
          <li class="list-item draggable-item" data-id={item.id}>
            <ListItem
              listInfo={item}
              active={activeKey === `user:${index}`}
              {index}
              {picStyle}
              oncontextmenu={(event) => {
                event.preventDefault()
                event.stopPropagation()
                activeKey = `user:${index}`
                showMenu(item, { x: event.pageX, y: event.pageY })
              }}
            />
          </li>
        {/each}
      </ul>
    </div>
  {:catch error}
    <div class="list-container tip">Load failed: {error.message}</div>
  {/await}
</div>
<Menu
  bind:this={menu}
  onhide={() => {
    activeKey = ''
  }}
/>

<style lang="less">
  .list {
    position: relative;
    height: 100%;
  }
  .list-container {
    position: relative;
    display: block;
    // outline: none;
    height: 100%;
    contain: strict;
  }
  .section-title {
    padding: 6px 12px 2px;
    font-size: 12px;
    color: var(--color-primary-light-300);
  }
  .list-group {
    position: relative;
  }
  .list-item {
    padding: 0 6px;
    -webkit-user-drag: revert-layer;
  }
  .tip {
    align-items: center;
    justify-content: center;
  }
</style>
