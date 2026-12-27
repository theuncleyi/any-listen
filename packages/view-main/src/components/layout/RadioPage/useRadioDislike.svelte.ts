// 不喜欢：单击快速不喜欢当前歌；长按 / 右键展开精细面板 + 撤销条状态
import { fromStore } from 'svelte/store'

import { showNotify } from '@/components/apis/notify'
import { dislikeRadioMusic, undoDislike } from '@/modules/radio/actions'
import { type RadioLastDislike } from '@/modules/radio/state.svelte'
import { t as tStore } from '@/plugins/i18n'

export const useRadioDislike = () => {
  const t = fromStore(tStore)
  let dislikeSheetVisible = $state(false)

  let dislikeLongPressTimer: ReturnType<typeof setTimeout> | null = null
  let dislikeLongPressed = false
  let dislikeTouchStart = { x: 0, y: 0 }
  const clearDislikeLongPress = () => {
    if (dislikeLongPressTimer) {
      clearTimeout(dislikeLongPressTimer)
      dislikeLongPressTimer = null
    }
  }
  const handleDislikeTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return
    dislikeLongPressed = false
    dislikeTouchStart = { x: touch.clientX, y: touch.clientY }
    clearDislikeLongPress()
    dislikeLongPressTimer = setTimeout(() => {
      dislikeLongPressTimer = null
      dislikeLongPressed = true
      dislikeSheetVisible = true
    }, 480)
  }
  const handleDislikeTouchMove = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return
    if (Math.abs(touch.clientX - dislikeTouchStart.x) > 8 || Math.abs(touch.clientY - dislikeTouchStart.y) > 8) {
      clearDislikeLongPress()
    }
  }
  const handleDislikeTouchEnd = () => {
    clearDislikeLongPress()
  }
  const handleDislikeContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    clearDislikeLongPress()
    dislikeLongPressed = false
    dislikeSheetVisible = true
  }
  let undoInfo = $state<RadioLastDislike | null>(null)
  let undoTimer: ReturnType<typeof setTimeout> | null = null
  const setUndoInfo = (entry: RadioLastDislike) => {
    undoInfo = entry
    if (undoTimer) clearTimeout(undoTimer)
    undoTimer = setTimeout(() => {
      undoInfo = null
      undoTimer = null
    }, 8000)
  }
  const undoText = $derived.by(() => {
    if (!undoInfo) return ''
    const removed = undoInfo.removedItems?.length ?? 0
    const removedText = removed > 0 ? `，已从待播移除 ${removed} 首` : ''
    switch (undoInfo.kind) {
      case 'singer':
        return undoInfo.mutedUntil
          ? `已记录：${undoInfo.singer} 7 天内不再播放${removedText}`
          : `已记录：少推 ${undoInfo.singer} 的歌${removedText}`
      case 'version':
        return `已记录：少推《${undoInfo.name}》这个版本${removedText}`
      case 'style':
        return `已记录：少听这类曲风${removedText}`
      case 'theme':
        return `已退出「${undoInfo.themeLabel ?? '主题'}」主题`
      default:
        return `已记录：少推《${undoInfo.name}》${removedText}`
    }
  })
  const handleQuickDislike = async () => {
    const res = await dislikeRadioMusic('song')
    if (res) setUndoInfo(res)
  }
  const handleDislikeClick = () => {
    if (dislikeLongPressed) {
      dislikeLongPressed = false
      return
    }
    void handleQuickDislike()
  }
  const handleUndo = async () => {
    const ok = await undoDislike()
    if (!ok) return
    undoInfo = null
    if (undoTimer) {
      clearTimeout(undoTimer)
      undoTimer = null
    }
    showNotify(t.current('radio__undo_done'), 3)
  }
  const cleanup = () => {
    clearDislikeLongPress()
    if (undoTimer) clearTimeout(undoTimer)
  }
  return {
    get dislikeSheetVisible() {
      return dislikeSheetVisible
    },
    set dislikeSheetVisible(v: boolean) {
      dislikeSheetVisible = v
    },
    get undoInfo() {
      return undoInfo
    },
    get undoText() {
      return undoText
    },
    handleDislikeTouchStart,
    handleDislikeTouchMove,
    handleDislikeTouchEnd,
    handleDislikeContextMenu,
    handleDislikeClick,
    setUndoInfo,
    handleUndo,
    cleanup,
  }
}
