<script lang="ts">
  import ListItem from './ListItem.svelte'
  import Menu from './Menu.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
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
  const openItemMenu = (item: AnyListen.List.MyListInfo, index: number, event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    activeKey = `user:${index}`
    showMenu(item, { x: rect.right + window.scrollX, y: rect.bottom + window.scrollY + 4 })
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
      <div class="section-title">我的分类</div>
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
      <div class="section-title">我的列表</div>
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
          <li class="list-item draggable-item user-list-item" data-id={item.id}>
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
            <button
              type="button"
              class="item-more"
              aria-label="更多"
              data-ignore-tip
              onclick={(event) => openItemMenu(item, index, event)}
            >
              <SvgIcon name="more" />
            </button>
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
  .user-list-item {
    position: relative;
    padding-right: 26px;
  }
  .item-more {
    position: absolute;
    top: 50%;
    right: 2px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 30px;
    padding: 0;
    font-size: 14px;
    color: var(--color-font-label);
    cursor: pointer;
    background: none;
    border: none;
    border-radius: @radius-border;
    opacity: 0.55;
    transform: translateY(-50%);
    &:active {
      opacity: 1;
      background-color: var(--color-primary-background-hover);
    }
  }
  .tip {
    align-items: center;
    justify-content: center;
  }
</style>
