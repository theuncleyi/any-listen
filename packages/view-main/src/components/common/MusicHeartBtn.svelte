<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { addListMusics, removeListMusics } from '@/modules/musicLibrary/actions'
  import { musicLibraryEvent } from '@/modules/musicLibrary/store/event'
  import { recordLoveSignal } from '@/modules/radio/feedback'
  import { checkCollectMusic } from '@/modules/player/store/actions'
  import { t } from '@/plugins/i18n'
  import { LIST_IDS } from '@any-listen/common/constants'
  import { onMount } from 'svelte'

  let {
    musicinfo,
    min = false,
    link = false,
  }: {
    musicinfo?: AnyListen.Music.MusicInfo | null
    min?: boolean
    link?: boolean
  } = $props()

  let loved = $state(false)
  let checkSeq = 0
  let toggling = false
  const handleLoveListChange = async (id?: string) => {
    const seq = ++checkSeq
    const result = await checkCollectMusic(id).catch(() => false)
    if (seq !== checkSeq) return
    loved = result
  }

  const handleToggle = async (evt: MouseEvent) => {
    evt.stopPropagation()
    if (!musicinfo || toggling) return
    toggling = true
    checkSeq++
    const nextLoved = !loved
    // 先按目标状态更新图标，避免等待请求期间或事件回推时状态被来回翻转
    loved = nextLoved
    try {
      if (nextLoved) await addListMusics(LIST_IDS.LOVE, [musicinfo])
      else await removeListMusics(LIST_IDS.LOVE, [musicinfo.id])
      // 红心/收藏显式反馈：喜欢→小幅加权，取消喜欢→小幅降权（进电台反馈闭环）
      recordLoveSignal(musicinfo, nextLoved)
    } catch {
      loved = !nextLoved
    } finally {
      toggling = false
      // 点击后主动失焦，避免浏览器 focus 方框残留
      ;(evt.currentTarget as HTMLElement | null)?.blur?.()
    }
  }

  $effect(() => {
    void handleLoveListChange(musicinfo?.id)
  })

  onMount(() => {
    return musicLibraryEvent.on('listMusicChanged', (ids) => {
      if (!ids.includes(LIST_IDS.LOVE)) return
      void handleLoveListChange(musicinfo?.id)
    })
  })
</script>

<div class="music-heart-btn" class:unloved={!loved}>
  <Btn
    onclick={handleToggle}
    {min}
    {link}
    icon
    outline
    aria-label={loved ? $t('music_unlove') : $t('music_love')}
  >
    <SvgIcon name="love" />
  </Btn>
</div>

<style lang="less">
  .music-heart-btn {
    :global {
      .btn {
        outline: none !important;
        box-shadow: none;

        svg {
          transition: 0.3s ease;
          transition-property: opacity, filter, color;
        }
        &:focus,
        &:focus-visible,
        &:active {
          outline: none !important;
          box-shadow: none;
        }
      }
    }

    // 已收藏：红心
    &:not(.unloved) {
      :global {
        .btn {
          color: #ff3b5c;
          svg {
            filter: none;
            opacity: 1;
          }
        }
      }
    }

    &.unloved {
      :global {
        .btn {
          color: var(--color-primary-dark-100-alpha-600);
          svg {
            opacity: 0.5;
            filter: grayscale(1);
          }
        }
      }
    }
  }
</style>
