<script lang="ts">
  import { lyricLine, lyricLines } from '@/modules/lyric/reactive.svelte'
  import { musicInfo, playerPlaying, statusText } from '@/modules/player/reactive.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { setShowPlayDetail } from '@/modules/playDetail/store/commit'
  import { openRadioPage } from '@/modules/radio/actions'
  import { radioState } from '@/modules/radio/state.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { buildMusicName } from '@any-listen/common/tools'
  let nameFormat = useSettingValue('download.fileName')

  let status = $derived($playerPlaying && $lyricLines.length ? $lyricLine.text : $statusText)
  let musicLabel = $derived.by(() => {
    const info = $musicInfo
    if (!info.id) return ''
    return buildMusicName(nameFormat.val, info.name, info.singer)
  })

  const handleOpenDetail = () => {
    // 电台播放中进入电台页面，普通播放才进入常规播放详情页
    if (radioState.active) openRadioPage()
    else setShowPlayDetail(true)
  }
</script>

<div
  class="container"
  role="button"
  tabindex="0"
  onclick={handleOpenDetail}
  onkeydown={(event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      handleOpenDetail()
    }
  }}
>
  <div class="text">
    <p class="name">{musicLabel}</p>
    <p class="status-text">{status}</p>
  </div>
  <span class="expand-hint" aria-hidden="true"><SvgIcon name="right" /></span>
</div>

<style lang="less">
  .container {
    display: flex;
    flex: auto;
    flex-flow: row nowrap;
    align-items: center;
    min-width: 0;
    contain: content;
    cursor: pointer;
  }
  .text {
    flex: auto;
    min-width: 0;
  }
  .expand-hint {
    display: none;
    flex: none;
    font-size: 18px;
    color: var(--color-button-font);
    opacity: 0.6;
    transform: rotate(-90deg);
  }

  @media (max-width: 900px) {
    .expand-hint {
      display: flex;
      align-items: center;
      padding: 6px;
    }
  }
  .name {
    padding: 3px 0;
    font-size: 14px;
    color: var(--color-font-label);
    .mixin-ellipsis-1();
  }

  .status-text {
    box-sizing: content-box;
    height: 18px;
    padding-bottom: 3px;
    font-size: 15px;
    .mixin-ellipsis-1();
  }
</style>
