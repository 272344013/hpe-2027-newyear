/** 带鉴权的 fetch 封装（后台与 H5 共用，token 存取 key 由调用方传入）。 */
export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type TokenStore = {
  get: () => string
  clear: () => void
}

export function makeApi(store: TokenStore, onUnauthorized: () => void) {
  return async function api<T = unknown>(
    path: string,
    options: { method?: string; body?: unknown } = {},
  ): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const token = store.get()
    if (token) headers['Authorization'] = `Bearer ${token}`
    const resp = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
    if (resp.status === 401) {
      store.clear()
      onUnauthorized()
      throw new ApiError(401, '登录已过期')
    }
    const data = await resp.json().catch(() => null)
    if (!resp.ok) {
      throw new ApiError(resp.status, (data && data.detail) || `请求失败(${resp.status})`)
    }
    return data as T
  }
}

/** 文件下载（导出/模板）：接口要带 token，不能直接 window.open（health2026 同款做法）。 */
export function makeDownload(store: TokenStore, onUnauthorized: () => void) {
  return async function download(path: string, fallbackName: string) {
    const headers: Record<string, string> = {}
    const token = store.get()
    if (token) headers['Authorization'] = `Bearer ${token}`
    const resp = await fetch(path, { headers })
    if (resp.status === 401) {
      store.clear()
      onUnauthorized()
      throw new ApiError(401, '登录已过期')
    }
    if (!resp.ok) throw new ApiError(resp.status, `下载失败(${resp.status})`)
    const cd = resp.headers.get('Content-Disposition') || ''
    const m = /filename\*=UTF-8''([^;]+)/i.exec(cd)
    const name = m ? decodeURIComponent(m[1]) : fallbackName
    const blob = await resp.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    URL.revokeObjectURL(url)
  }
}
