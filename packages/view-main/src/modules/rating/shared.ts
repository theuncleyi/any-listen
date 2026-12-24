export const RATING_LEVELS = ['5', '4.5', '4', '3.5', '3', '2.5', '2', '1.5', '1', '0.5'] as const
export const UNRATED_KEY = 'unrated'
export const ALL_RATING_KEYS = [...RATING_LEVELS, UNRATED_KEY] as const
export type RatingKey = (typeof ALL_RATING_KEYS)[number]
