<script lang="ts">
  import Checkbox from '@/components/base/Checkbox.svelte'
  import { t } from '@/plugins/i18n'
  let {
    multimode,
    picwidth,
    favoriteColumn,
    selectall,
    onselectall,
    disabledselect,
  }: {
    multimode: boolean
    selectall: boolean
    picwidth: number
    favoriteColumn?: boolean
    disabledselect?: boolean
    onselectall: (all: boolean) => void
  } = $props()
  // console.log(params)
</script>

<div class="header">
  <div class="num" style={`width:${picwidth}px;`}>
    {#if multimode}
      <Checkbox
        arialabel={$t('select_all')}
        checked={selectall}
        id="music_list_select_all_checkbox"
        disabled={disabledselect}
        onchange={() => {
          onselectall(!selectall)
        }}
      />
    {:else}
      #
    {/if}
  </div>
  <span style="flex: auto;">{$t('music_name')}</span>
  <span class="col-singer" style="width: 22%;">{$t('music_singer')}</span>
  <span class="col-album" style="width: 22%;">{$t('music_album')}</span>
  <span class="col-rating" style="width: 10%;">{favoriteColumn ? $t('music_love') : $t('music_rating')}</span>
  <span class="col-time" style="width: 9%;">{$t('music_time')}</span>
</div>

<style lang="less">
  .header {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    height: 36px;
    padding: 0 12px;
    // border-bottom: 1px solid var(--color-border);
    font-size: 12px;
    color: var(--color-font-label);

    :global(.checkbox) {
      font-size: 14px;
    }
  }
  .num {
    .nobreak();
    .center();

    display: flex;
    align-items: center;
    justify-content: center;
    // color: var(--color-font-label);
  }

  @media (max-width: 900px) {
    .header {
      gap: 6px;
      padding: 0 8px;
    }
    .col-singer,
    .col-album {
      display: none;
    }
    .col-rating {
      width: 108px !important;
    }
    .col-time {
      width: 44px !important;
      text-align: right;
    }
  }
</style>
