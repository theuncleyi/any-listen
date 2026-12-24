import { dbPrepare } from '../../db'

/**
 * 获取歌手头像映射（歌手名 -> 本地图片 URL）
 */
export const getArtistImages = (): Record<string, string> => {
  const result = dbPrepare<[], { field_value: string }>(`
    SELECT "field_value"
    FROM "main"."metadata"
    WHERE "field_name"='artist_images'
  `).get()
  if (result?.field_value) {
    try {
      return JSON.parse(result.field_value) as Record<string, string>
    } catch {}
  }
  return {}
}

/**
 * 保存歌手头像映射
 */
export const saveArtistImages = (map: Record<string, string>) => {
  dbPrepare<string>(
    `
    INSERT INTO "main"."metadata" ("field_name", "field_value")
    VALUES ('artist_images', ?)
  `
  ).run(JSON.stringify(map))
}
