/**
 * H5 入口薄壳（好运合合乐 · 新设计版）
 * ---------------------------------------------------------------------------
 * 全部界面与业务逻辑在 /wechatnew/b2/index.html（新设计单页应用）里完成，
 * 它自己通过 localStorage 里的 token 调后端 API。
 * 本组件只做一件事：微信网页授权 code 回调落在 /hpe?code=xxx，
 * 这里把 code 透传给新设计页（由 b2.js 调 /api/h5/wechat/exchange 绑定 openid）。
 * 原 React 版界面见 H5App.react-original.tsx.bak，可回退。
 */
import { useEffect, useState } from 'react'
import './h5.css'

const DESIGN_URL = '/wechatnew/b2/index.html'

export default function H5App() {
  const [iframeSrc, setIframeSrc] = useState('')

  useEffect(() => {
    const search = window.location.search || ''
    // 版本号防止手机浏览器缓存旧版 index.html / b2.js
    const version = '?v=20261216b'
    const rest = search ? (search.charAt(0) === '?' ? '&' + search.slice(1) : search) : ''
    setIframeSrc(DESIGN_URL + version + rest)

    // 新设计页处理完 code 后会 history.replaceState 掉自己地址栏的 code；
    // 外层 /hpe 的 code 也一并清掉，避免刷新后重复绑定。
    const params = new URLSearchParams(search)
    if (params.has('code')) {
      const timer = window.setTimeout(() => {
        try {
          window.history.replaceState({}, '', '/hpe' + (window.location.hash || ''))
        } catch { /* ignore */ }
      }, 1500)
      return () => window.clearTimeout(timer)
    }
  }, [])

  // 游戏内嵌层通过 postMessage 请求返回 /hpe 顶层首页时，同步地址栏 hash
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return
      const d = e.data as { type?: string } | null
      if (d?.type === 'hpe2027:home') {
        try { window.history.replaceState({}, '', '/hpe') } catch { /* ignore */ }
      }
      if (d?.type === 'hpe2027:wxauth') {
        const url = (d as { payload?: { url?: string } }).payload?.url
        if (url) window.location.href = url
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])

  return (
    <div className="design-game-frame">
      <iframe
        className="design-game-iframe"
        src={iframeSrc}
        title="好运合合乐"
        allow="autoplay"
      />
    </div>
  )
}
