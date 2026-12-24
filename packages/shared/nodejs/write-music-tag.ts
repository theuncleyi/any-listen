import NodeID3 from 'node-id3'

/**
 * 写回 mp3 文件的 ID3v2 标签（仅标题/艺术家，合并现有标签，不清空其它字段）
 * @returns 成功返回 true，非 mp3 或写失败返回 false
 */
export const writeMusicTag = async (filePath: string, name: string, singer: string): Promise<boolean> => {
  if (!filePath.toLowerCase().endsWith('.mp3')) return false
  try {
    await NodeID3.Promise.update({ title: name, artist: singer }, filePath)
    return true
  } catch (err) {
    console.error(`[writeMusicTag] failed (${filePath}):`, err)
    return false
  }
}

/**
 * 写回 mp3 文件的内嵌封面（APIC 帧，front cover）
 * @returns 成功返回 true，非 mp3 或写失败返回 false
 */
export const writeMusicCover = async (filePath: string, imageBuffer: Uint8Array, mime = 'image/jpeg'): Promise<boolean> => {
  if (!filePath.toLowerCase().endsWith('.mp3')) return false
  try {
    await NodeID3.Promise.update(
      {
        image: {
          mime,
          type: { id: 3 },
          description: '',
          imageBuffer: Buffer.from(imageBuffer),
        },
      },
      filePath
    )
    return true
  } catch (err) {
    console.error(`[writeMusicCover] failed (${filePath}):`, err)
    return false
  }
}
