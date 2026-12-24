<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { t } from '@/plugins/i18n'
  import type { ListInfo } from './type'
  import Image from '@/components/base/Image.svelte'
  import Dropdown from '@/components/material/Dropdown.svelte'
  import BtnMerge from '@/components/base/BtnMerge.svelte'
  import { downloadAndRemoveLoveMusic } from '@/modules/loveDownload'
  import { LIST_IDS } from '@any-listen/common/constants'
  let {
    source,
    disabled,
    listinfo,
    musiccount,
    multimode,
    finding,
    saveable,
    onplay,
    onplayrandom,
    onsave,
    onsaveasgeneral,
    onmulti,
    onfind,
    onduplicate,
    onsort,
    onpicclick,
    onrefresh,
    ontools,
  }: {
    source: AnyListen.Player.SourceType
    disabled: boolean
    listinfo: ListInfo
    musiccount: number
    multimode: boolean
    finding: boolean
    saveable?: boolean
    onplay: () => void
    onplayrandom: () => void
    onsave: () => void
    onsaveasgeneral: () => void
    onmulti: () => void
    onfind: () => void
    onduplicate: () => void
    onsort: () => void
    onpicclick?: () => void
    onrefresh?: () => void
    ontools?: () => void
  } = $props()
</script>

<div class="header">
  {#if onpicclick}
    <button class="left" aria-label={$t('artist_image__change')} onclick={onpicclick}>
      <Image src={listinfo.pic} icon={listinfo.picIcon} />
      <div class="pic-edit"><SvgIcon name="edit" /></div>
    </button>
  {:else}
    <div class="left">
      <Image src={listinfo.pic} icon={listinfo.picIcon} />
    </div>
  {/if}
  <div class="right">
    <div class="info">
      <h3 class="title">{listinfo.name}</h3>
      <div class="info-item">
        <span><SvgIcon name="music" />{musiccount}</span>
        {#if listinfo.playCount}
          <span><SvgIcon name="headphones" />{listinfo.playCount}</span>
        {/if}
      </div>
      {#if listinfo.createTime}
        <div class="info-item">
          <span><SvgIcon name="clock" />{listinfo.createTime}</span>
        </div>
      {/if}
    </div>
    <div class="control-btns">
      <div class="btns">
        <Btn disabled={!musiccount || disabled} icontext onclick={onplay}>
          <SvgIcon name="play" />
          {$t('play_all')}
        </Btn>
        <Btn disabled={!musiccount || disabled} icontext onclick={onplayrandom}>
          <SvgIcon name="list-random" />
          {$t('play_random')}
        </Btn>
        {#if listinfo.id === LIST_IDS.LOVE}
          <Btn disabled={!musiccount || disabled} icontext onclick={() => void downloadAndRemoveLoveMusic()}>
            <SvgIcon name="download-2" />
            {$t('love_download__button')}
          </Btn>
        {/if}
        {#if source !== 'local' && saveable}
          <BtnMerge>
            <Btn {disabled} icontext onclick={onsave}>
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
      <div class="btns">
        <Btn outline={!multimode} icon onclick={onmulti} aria-label={multimode ? $t('batch_select_exit') : $t('batch_select')}>
          <SvgIcon name="multiple" />
        </Btn>
        <Btn outline={!finding} icon onclick={onfind} aria-label={finding ? $t('find_music_exit') : $t('find_music')}>
          <SvgIcon name="search" />
        </Btn>
        {#if source === 'local'}
          {#if ontools}
            <Btn outline icontext aria-label="本地曲库工具" onclick={ontools}><SvgIcon name="gears" />工具</Btn>
          {/if}
          {#if onrefresh}
            <Btn outline icon aria-label="刷新曲库" onclick={onrefresh}><span class="refresh-icon">↻</span></Btn>
          {/if}
          <Btn disabled={!musiccount} outline icon onclick={onduplicate} aria-label={$t('duplicate_music')}>
            <SvgIcon name="duplicate" />
          </Btn>
          <Btn disabled={!musiccount} outline icon onclick={onsort} aria-label={$t('sort_music')}>
            <SvgIcon name="sort" />
          </Btn>
        {/if}
      </div>
    </div>
  </div>
</div>

<style lang="less">
  .header {
    // height: 46px;
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    // align-items: center;
    padding: 10px 15px 10px 12px;
  }

  .left {
    position: relative;
    width: 140px;
    height: 140px;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;

    .pic-edit {
      position: absolute;
      right: 6px;
      bottom: 6px;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      border-radius: 50%;
      background-color: var(--color-primary-dark-800-alpha-200);
      color: var(--color-000);
      opacity: 0;
      transition: opacity @transition-normal;
      pointer-events: none;
    }

    &:hover .pic-edit {
      opacity: 1;
    }
  }

  .right {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    justify-content: space-between;
    padding-top: 2px;
    padding-bottom: 5px;
    padding-left: 15px;
  }

  .title {
    font-size: 24px;
  }

  // .info {
  // }

  .info-item {
    display: flex;
    flex-flow: row wrap;
    gap: 10px;
    padding-top: 5px;
    font-size: 13px;
    color: var(--color-font-label);

    + .info-item {
      padding-top: 0;
    }

    :global(svg) {
      margin-right: 5px;
    }
  }

  .control-btns {
    display: flex;
    // gap: 10px;
    flex-flow: row wrap;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    margin-top: 15px;

    .refresh-icon {
      font-size: 18px;
      line-height: 1;
    }

    .btns {
      display: flex;
      flex: none;
      flex-flow: row nowrap;
      gap: 10px;
    }
    // :global(.btn) {
    //   margin-right: 10px;
    // }
  }

  @media (max-width: 900px) {
    .header {
      display: grid;
      grid-template-columns: 84px minmax(0, 1fr);
      gap: 8px 12px;
      align-items: start;
      padding: 10px 12px 8px;
    }

    .left {
      flex: none;
      width: 84px;
      height: 84px;
    }

    .right {
      display: contents;
    }

    .info {
      min-width: 0;
    }

    .title {
      display: -webkit-box;
      overflow: hidden;
      font-size: 17px;
      line-height: 1.3;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }

    .info-item {
      gap: 8px;
      padding-top: 3px;
      font-size: 12px;
    }

    .control-btns {
      grid-column: 1 / -1;
      flex-flow: row wrap;
      gap: 8px;
      margin-top: 0;

      .btns {
        flex-flow: row wrap;
        gap: 6px;
      }

      :global(.btn) {
        padding: 7px 10px;
        font-size: 13px;
      }
      :global(.btn.icon) {
        --size: 30px;
      }
    }
  }
</style>
