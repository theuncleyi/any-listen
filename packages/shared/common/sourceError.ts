// 音源/网络错误文案归一化：把底层报错（source not found、timeout 等）转成用户看得懂的中文提示
export const getFriendlySourceError = (message?: string | null): string => {
  const msg = (message ?? '').trim()
  if (!msg) return '未知错误'
  if (/已存在相同歌曲|正在下载中/.test(msg)) return msg
  if (/source not found|no source|Get url failed/i.test(msg)) return '暂时找不到可用音源，请稍后重试'
  if (/timeout|timed out/i.test(msg)) return '音源响应超时，请稍后重试'
  if (/加密格式|encrypted|\.mgg\b|\.mflac\b|\.qmc/i.test(msg)) return '该音源返回加密格式，无法直接下载'
  if (/Connect Timeout|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|disconnected|network/i.test(msg)) {
    return '网络连接异常，请稍后重试'
  }
  if (/invalid folder name|missing file path|invalid target dir|未设置下载目录/.test(msg)) return msg
  return msg.length > 80 ? `${msg.slice(0, 80)}…` : msg
}
