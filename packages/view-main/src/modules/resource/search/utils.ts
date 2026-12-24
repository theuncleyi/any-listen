export const SEARCH_TIMEOUT = 25_000

export const withTimeout = <T>(promise: Promise<T>, timeout = SEARCH_TIMEOUT): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('搜索超时，音源可能被限流，请稍后重试'))
    }, timeout)
  })
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}
