// 电台选歌质量过滤（前后端共用）：
// 1) 翻唱/现场/伴奏/变速等非原版劣质版本一律剔除（「公认好翻唱」本身是正式发行、歌名不带这些标签，不受影响）
// 2) 按歌手名搜索时校验结果歌手是否真为该歌手，拦掉「歌名擦边+路人翻唱」的结果

export const RADIO_COVER_JUNK_RXP =
  /[（(\[【][^）)\]】]*(?:cover|翻唱|原唱|翻自|现场|live|演唱会|清唱|改编|伴奏|纯音乐)[^）)\]】]*[)）\]】]|翻唱|翻自|原唱|现场版|演唱会|live版|nightcore|slowed|sped\s*up|加速版|降速版|升调版|降调版|变调版|慢摇|电音版|女声版|男声版|女生版|男生版|清唱|改编版|\s+live$/i

export const isRadioCoverJunk = (name?: string | null, singer?: string | null): boolean => {
  return RADIO_COVER_JUNK_RXP.test(name ?? '') || RADIO_COVER_JUNK_RXP.test(singer ?? '')
}

const splitRadioArtists = (singer: string): string[] =>
  singer
    .split(/[、,，&/／;；+]+/)
    .map((s) => s.trim())
    .filter(Boolean)

const normalizeRadioArtist = (value?: string | null): string =>
  (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[（(【\[][^）)】\]]*[）)】\]]/g, '')
    .replace(/(?:\s|\b)(?:feat\.?|ft\.?|featuring)\b.*$/i, '')
    .replace(/[\s·•\-_.'’"]/g, '')

export const radioSingerMatchesArtist = (singer?: string | null, artist?: string | null): boolean => {
  const target = normalizeRadioArtist(artist)
  if (!target) return true
  for (const part of splitRadioArtists(singer ?? '')) {
    const p = normalizeRadioArtist(part)
    if (!p) continue
    if (p === target || p.includes(target) || (p.length >= 2 && target.includes(p))) return true
  }
  return false
}
