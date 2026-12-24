export interface Position {
  x: number
  y: number
}

/** 手机/触屏端不显示工具提示（触屏点击会合成 mousemove 导致误弹） */
export const isTooltipDisabled = () => {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(max-width: 900px)').matches || window.matchMedia('(pointer: coarse)').matches
}
