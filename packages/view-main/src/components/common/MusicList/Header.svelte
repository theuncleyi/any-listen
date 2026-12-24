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
    saveable,
    onplay,
    onplayrandom,
    onbatchrate,
    onsave,
    onsaveasgeneral,
    onpicclick,
  }: {
    source: AnyListen.Player.SourceType
    disabled: boolean
    listinfo: ListInfo
    musiccount: number
    saveable?: boolean
    onplay: () => void
    onplayrandom: () => void
    onbatchrate: () => void
    onsave: () => void
    onsaveasgeneral: () => void
    onpicclick?: () => void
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
        <Btn disabled={!musiccount || disabled} icontext onclick={onbatchrate}>
          <SvgIcon name="star" />
          批量打分
        </Btn>
        {#if listinfo.id === LIST_IDS.LOVE}
          <Btn disabled={!musiccount || disabled} icontext onclick={() => void downloadAndRemoveLoveMusic()}>
            <SvgIcon name="download-tray" />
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
      flex-flow: row nowrap;
      gap: 6px;
      margin-top: 0;

      .btns {
        flex: 1 1 auto;
        flex-flow: row nowrap;
        gap: 6px;
        min-width: 0;
        overflow-x: auto;
        scrollbar-width: none;
        &::-webkit-scrollbar {
          display: none;
        }
      }

      :global(.btn) {
        flex: 1 1 auto;
        min-width: 0;
        padding: 7px 5px;
        font-size: 12px;
        white-space: nowrap;
        &:not(.icon) {
          gap: 3px;
        }
      }
      :global(.btn > .svg-icon) {
        flex: none;
        width: 1.05em;
        height: 1.05em;
      }
      :global(.btn.icon) {
        --size: 30px;
      }
    }
  }
</style>
