/**
 * H5 入口壳（好运合合乐）
 * ---------------------------------------------------------------------------
 * 各功能页面是 /wechatnew/ 下的独立静态页（加载 / 登录 / 首页 / 游戏 / 排行榜 /
 * 成绩 / 分享 / 收货地址 / 红包 / 规则），直接整页跳转，不再用 iframe 套壳：
 *  - 每一页都是顶层地址，iOS 微信底部的 < > 前进/后退按钮能按真实历史记录工作；
 *  - 微信授权 code 回调仍落在 /hpe?code=xxx，这里原样带到 /wechatnew/index.html 处理；
 *  - 微信桥（WeixinJSBridge）顶层页面可直接使用，无需再经父页面转发。
 */
import { useEffect } from 'react'

const DESIGN_URL = '/wechatnew/index.html'
const VERSION = '20261223j'

export default function H5App() {
  useEffect(() => {
    const search = window.location.search || ''
    const rest = search ? (search.charAt(0) === '?' ? '&' + search.slice(1) : search) : ''
    window.location.replace(DESIGN_URL + '?v=' + VERSION + rest)
  }, [])

  return null
}
