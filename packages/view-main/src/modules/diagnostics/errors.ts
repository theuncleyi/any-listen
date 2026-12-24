export interface DiagErrorEntry {
  time: number
  type: 'error' | 'rejection'
  message: string
}

const MAX_ERRORS = 30
export const diagErrors: DiagErrorEntry[] = []
let installed = false

const push = (type: DiagErrorEntry['type'], message: unknown) => {
  const text = message instanceof Error ? message.message : String(message ?? 'unknown')
  diagErrors.push({ time: Date.now(), type, message: text.slice(0, 400) })
  if (diagErrors.length > MAX_ERRORS) diagErrors.splice(0, diagErrors.length - MAX_ERRORS)
}

export const installErrorCollectors = () => {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', (event) => {
    push('error', event.message || event.error || 'unknown error')
  })
  window.addEventListener('unhandledrejection', (event) => {
    push('rejection', event.reason ?? 'unknown rejection')
  })
}
