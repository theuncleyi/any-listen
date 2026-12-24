export type SleepTimerMode = 'off' | 'minutes' | 'song'

export interface SleepTimerState {
  mode: SleepTimerMode
  minutes: number
  endAt: number
}

export const sleepTimerState = $state<SleepTimerState>({
  mode: 'off',
  minutes: 0,
  endAt: 0,
})
