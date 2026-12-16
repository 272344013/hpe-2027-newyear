import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'

import H5App from './h5/H5App'

// 后台按需加载：它的 css / 组件不会进 H5 的产物包，两边彻底隔离（health2026 同款做法）
const AdminApp = lazy(() => import('./admin/AdminApp'))

export default function App() {
  return (
    <Suspense fallback={<div style={{ padding: 40, fontFamily: 'system-ui, sans-serif' }}>加载中…</div>}>
      <Routes>
        {/* 手机端 H5：活动入口页 */}
        <Route path="/hpe/*" element={<H5App />} />
        {/* 后台管理 */}
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="*" element={<Navigate to="/hpe" replace />} />
      </Routes>
    </Suspense>
  )
}
