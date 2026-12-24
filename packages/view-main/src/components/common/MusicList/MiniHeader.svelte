<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import BtnMerge from '@/components/base/BtnMerge.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import Dropdown from '@/components/material/Dropdown.svelte'
  import { t } from '@/plugins/i18n'
  let {
    source,
    disabled,
    musiccount,
    saveable,
    onplay,
    onplayrandom,
    onbatchrate,
    onsave,
    onsaveasgeneral,
  }: {
    source: AnyListen.Player.SourceType
    disabled: boolean
    musiccount: number
    saveable?: boolean
    onplay: () => void
    onplayrandom: () => void
    onbatchrate: () => void
    onsave: () => void
    onsaveasgeneral: () => void
  } = $props()
</script>

<div class="header">
  <!-- <div class="info">
    <h3 class="title">{listinfo.name}</h3>
  </div>
  <div class="control-btns"> -->
  <div class="btns">
    <Btn min disabled={!musiccount || disabled} icontext onclick={onplay}>
      <SvgIcon name="play" />
      {$t('play_all')}
    </Btn>
    <Btn min disabled={!musiccount || disabled} icontext onclick={onplayrandom}>
      <SvgIcon name="list-random" />
      {$t('play_random')}
    </Btn>
    <Btn min disabled={!musiccount || disabled} icontext onclick={onbatchrate}>
      <SvgIcon name="star" />
      批量打分
    </Btn>
    {#if source !== 'local' && saveable}
      <BtnMerge>
        <Btn min {disabled} icontext onclick={onsave}>
          <SvgIcon name="favorite_folder" />
          {$t('save_list')}
        </Btn>
        <Dropdown
          aria-label={$t('btn_more')}
          menu={[
            {
              key: 'save_as_local',
              disabled,
              label: $t('save_as_local_list'),
              icon: 'favorite_folder',
              onclick: onsaveasgeneral,
            },
          ]}
        >
          {#snippet trigger()}
            <SvgIcon name="more" />
          {/snippet}
        </Dropdown>
      </BtnMerge>
    {/if}
  </div>
  <!-- </div> -->
</div>

<style lang="less">
  .header {
    // height: 46px;
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    justify-content: space-between;
    // align-items: center;
    padding: 0 15px 0 10px;
  }

  // .title {
  //   font-size: 24px;
  // }

  // .control-btns {
  //   display: flex;
  //   // gap: 10px;
  //   flex-flow: row wrap;
  //   display: flex;
  //   flex-direction: row;
  //   justify-content: space-between;
  //   align-items: center;
  //   gap: 10px;
  //   // :global(.btn) {
  //   //   margin-right: 10px;
  //   // }
  // }
  .btns {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 10px;
  }
</style>
