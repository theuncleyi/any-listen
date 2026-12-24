export interface RatingStoreState {
  ratings: Record<string, number>
  loaded: boolean
  selected: string[]
}

export const ratingState = $state<RatingStoreState>({
  ratings: {},
  loaded: false,
  selected: [],
})
