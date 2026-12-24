const STORAGE_KEY = 'asideDrawerWidth'
const MIN_WIDTH = 120
const MAX_WIDTH = 300
const DEFAULT_WIDTH = 168

const loadWidth = () => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const value = raw ? parseInt(raw, 10) : NaN
    if (!Number.isNaN(value)) return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value))
  } catch {}
  return DEFAULT_WIDTH
}

export const asideDrawer = $state({
  open: false,
  width: loadWidth(),
})

export const setAsideDrawerWidth = (width: number) => {
  asideDrawer.width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)))
}

export const saveAsideDrawerWidth = () => {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(asideDrawer.width))
  } catch {}
}
