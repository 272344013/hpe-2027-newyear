import { useCallback, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { makeApi, makeDownload } from '../shared/api'
import './admin.css'

const TOKEN_KEY = 'hpe2027_admin_token'

const adminStore = {
  get: () => localStorage.getItem(TOKEN_KEY) ?? '',
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

const api = makeApi(adminStore, () => setLoggedOut())
const download = makeDownload(adminStore, () => setLoggedOut())

function setLoggedOut() {
  adminStore.clear()
  window.dispatchEvent(new Event('hpe2027-logout'))
}

type H5UserRow = {
  id: number; eid: string; email: string; nickname: string
  roster_name: string; roster_region: string
  name: string; phone: string
  province: string; city: string; district: string; address: string
  openid: string; is_active: boolean; last_login_at: string; created_at: string
}

type StatsOverview = {
  server_time: string; total_users: number; total_login: number; today_login: number
  valid_players: number; challenges: number
  regions: { region: string; players: number }[]; award_quota: number
}

type ScoreRow = {
  id: number; eid: string; email: string; roster_name: string; roster_region: string
  nickname: string; name: string; score: number; duration_sec?: number; drops?: number; suspect?: string; created_at: string
}

type RedpackRow = {
  id: number; eid: string; email: string; roster_name: string; roster_region: string
  nickname: string; name: string; amount_fen: number; actual_amount_fen: number
  status: string; status_cn: string; allocate_cn: string; receive_cn: string
  mch_billno: string; err_msg: string
  unbound: boolean; created_at: string
}

type LbRow = { rank: number; user_id: number; eid: string; email: string; roster_name: string; roster_region: string; name: string; best: number; duration_sec?: number; drops?: number; suspect?: string }

type RejectRow = {
  id: number; eid: string; roster_name: string; nickname: string; name: string; phone: string
  score: number; duration_sec?: number; drops?: number; reason: string; created_at: string
}

/* 对局时长展示：秒 → 「X分Y秒」；0/空显示 — */
function fmtDur(sec?: number): string {
  const n = Math.max(0, Math.round(sec || 0))
  if (!n) return '—'
  const m = Math.floor(n / 60)
  const r = n % 60
  return m ? `${m}分${r}秒` : `${r}秒`
}

/* 作弊嫌疑列：有嫌疑显示红色标签（悬浮看原因），否则 — */
function SuspectCell({ reason }: { reason?: string }) {
  return reason
    ? <span className="adm-badge adm-badge--err" title={reason}>有作弊嫌疑</span>
    : <>—</>
}

type LoginLogRow = {
  id: number; created_at: string; eid: string; email: string
  roster_name: string; roster_region: string; nickname: string; name: string
  phone: string; province: string; city: string; district: string; address: string
  is_first: boolean
}

type WxLogRow = {
  id: number; api: string; eid: string; email: string; roster_name: string; roster_region: string; name: string
  mch_billno: string; ok: boolean; request: string; response: string
  err_msg: string; created_at: string
}

// 左树形菜单定义（照 health2026 左右结构；每项对应 /admin 下一层路由，刷新不丢页面）
const NAV: { to: string; label: string; icon: string; group: string; title: string; desc: string }[] = [
  { to: '', label: '统计和日报', icon: '🏠', group: '概览', title: '统计和日报', desc: '活动数据、红包领取统计与一键日报' },
  { to: 'users', label: '用户管理', icon: '👥', group: '活动管理', title: '用户管理', desc: '活动用户名单：新增、批量导入、停用启停' },
  { to: 'login-logs', label: '登录记录', icon: '📋', group: '活动管理', title: '登录记录', desc: 'H5 用户登录日志：时间、是否首次访问' },
  { to: 'scores', label: '游戏成绩', icon: '🎮', group: '活动管理', title: '游戏成绩', desc: '好运合合乐得分与排行榜' },
  { to: 'stats', label: '活动数据', icon: '📊', group: '活动管理', title: '活动数据', desc: '登录人数、有效参与员工、挑战次数与各地区参与人数（按员工去重）' },
  { to: 'daily', label: '一键日报', icon: '📰', group: '活动管理', title: '一键日报', desc: '按客户模板自动填入数据，生成文案并一键复制' },
  { to: 'redpackets', label: '红包记录', icon: '🧧', group: '活动管理', title: '红包记录', desc: '现金红包发放明细与状态' },
  { to: 'wxlogs', label: '接口日志', icon: '📡', group: '系统设置', title: '微信接口日志', desc: '微信红包/转账接口每次调用的请求与完整响应' },
  { to: 'activity-config', label: '活动配置', icon: '⏰', group: '系统设置', title: '活动配置', desc: '活动、游戏、红包领取三组时间配置，红包档位配置与数据清理' },
  { to: 'password', label: '修改密码', icon: '🔑', group: '系统设置', title: '修改密码', desc: '修改当前管理员账号密码' },
]

export default function AdminApp() {
  const [username, setUsername] = useState(localStorage.getItem('hpe2027_admin_name') ?? '')
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    const onLogout = () => setUsername('')
    window.addEventListener('hpe2027-logout', onLogout)
    return () => window.removeEventListener('hpe2027-logout', onLogout)
  }, [])

  const onLogin = useCallback((name: string) => {
    localStorage.setItem('hpe2027_admin_name', name)
    setUsername(name)
    navigate('/admin', { replace: true })
  }, [navigate])

  if (!username) return <LoginPage onLogin={onLogin} />

  // 当前路径匹配菜单项（顶栏/页头标题）
  const rel = location.pathname.replace(/^\/admin\/?/, '')
  const current = NAV.find((n) => rel === n.to || rel.startsWith(n.to + '/')) ?? NAV[0]
  const groups = [...new Set(NAV.map((n) => n.group))]

  return (
    <div className="adm-root">
      {/* 左侧树形菜单 */}
      <aside className="adm-side">
        <div className="adm-brand">
          <div className="adm-brand__name">2027 HPE 新年活动</div>
          <div className="adm-brand__sub">后台管理</div>
        </div>
        <nav className="adm-nav">
          {groups.map((g) => (
            <div key={g}>
              <div className="adm-nav__group">{g}</div>
              {NAV.filter((n) => n.group === g).map((n) => (
                <NavLink key={n.to} to={n.to || '/admin'} end={n.to === ''} className={({ isActive }) => (isActive ? 'active' : '')}>
                  <span className="adm-nav__dot">{n.icon}</span>
                  {n.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="adm-side__foot">好运合合乐 · 现金红包</div>
      </aside>

      {/* 右侧内容区 */}
      <div className="adm-main">
        <header className="adm-top">
          <span className="adm-top__title">{current.title}</span>
          <span className="adm-top__spacer" />
          <div className="adm-user">
            <span className="adm-avatar">{username.slice(0, 1).toUpperCase()}</span>
            {username}
          </div>
          <button className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => { setLoggedOut() }}>退出</button>
        </header>
        <div className="adm-body">
          <div className="adm-page-head">
            <h2>{current.title}</h2>
            <p>{current.desc}</p>
          </div>
          <Routes>
            <Route index element={<HomePage />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="login-logs" element={<LoginLogsPage />} />
            <Route path="scores" element={<ScoresPage />} />
            <Route path="stats" element={<StatsPage />} />
            <Route path="daily" element={<DailyPage />} />
            <Route path="redpackets" element={<RedpacketsPage />} />
            <Route path="wxlogs" element={<WxLogsPage />} />
            <Route path="activity-config" element={<ActivityConfigPage />} />
            <Route path="time-config" element={<Navigate to="/admin/activity-config" replace />} />
            <Route path="password" element={<PasswordPage />} />
            <Route path="data-clean" element={<Navigate to="/admin/activity-config" replace />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </div>
      </div>
    </div>
  )
}

/* ---------------- 登录 ---------------- */
function LoginPage({ onLogin }: { onLogin: (name: string) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      const data = await api<{ token: string; username: string }>('/api/admin/login', {
        method: 'POST', body: { username, password },
      })
      localStorage.setItem(TOKEN_KEY, data.token)
      onLogin(data.username)
    } catch (e) {
      setErr(e instanceof Error ? e.message : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="adm-login">
      <form className="adm-login__card" onSubmit={submit}>
        <span className="adm-login__logo">2027 HPE 新年活动</span>
        <div className="adm-login__title">后台管理登录</div>
        <div className="adm-login__desc">用户管理 / 游戏成绩 / 红包发放</div>
        <label className="adm-field">
          <span className="adm-field__label">用户名<i className="adm-req">*</i></span>
          <input className="adm-input" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="adm-field">
          <span className="adm-field__label">密码<i className="adm-req">*</i></span>
          <input className="adm-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {err && <p className="adm-alert adm-alert--err">{err}</p>}
        <button className="adm-btn adm-login__btn" disabled={busy}>{busy ? '登录中…' : '登录'}</button>
      </form>
    </div>
  )
}

/* ---------------- 分页（health2026 同款：首页/上一页/下一页/尾页/跳转） ---------------- */
/* 通用勾选：批量删除 / 一键清空 */
function useSelection() {
  const [selected, setSelected] = useState<number[]>([])
  const toggle = (id: number) => setSelected((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]))
  const togglePage = (ids: number[], checked: boolean) => setSelected((v) =>
    checked ? [...new Set([...v, ...ids])] : v.filter((x) => !ids.includes(x)))
  const clear = () => setSelected([])
  return { selected, toggle, togglePage, clear }
}

function BatchBar({ selected, onDelete, onClear, label }: {
  selected: number[]; onDelete: () => void; onClear: () => void; label: string
}) {
  return (
    <div className="adm-filters">
      <span style={{ fontSize: 13, color: 'var(--adm-ink-2)' }}>已选 {selected.length} 条</span>
      <button className="adm-btn adm-btn--danger adm-btn--sm" disabled={!selected.length} onClick={onDelete}>批量删除</button>
      <button className="adm-btn adm-btn--danger adm-btn--sm" onClick={onClear}>一键清空全部{label}</button>
    </div>
  )
}

async function runBatch(url: string, options: { method: 'POST' | 'DELETE'; body?: object }, confirmText: string): Promise<boolean> {
  if (confirmText && !window.confirm(confirmText)) return false
  try {
    const d = await api<{ deleted: number; skipped?: number }>(url, options)
    alert(`已删除 ${d.deleted} 条记录` + (d.skipped ? `，跳过 ${d.skipped} 条（请先在对应模块清理）` : ''))
    return true
  } catch (e) { alert(e instanceof Error ? e.message : '删除失败'); return false }
}

function confirmClear(label: string): boolean {
  return window.confirm(`⚠️ 将清空全部${label}，此操作不可恢复。确认继续？`) &&
    window.confirm('再次确认：真的要全部清空吗？')
}

function Pagination({ page, size, total, onChange }: {
  page: number; size: number; total: number; onChange: (p: number) => void
}) {
  const pages = Math.max(1, Math.ceil(total / size))
  const [jump, setJump] = useState('')
  if (total === 0) return null
  const goJump = () => {
    const p = parseInt(jump, 10)
    if (!Number.isFinite(p)) return
    onChange(Math.min(pages, Math.max(1, p)))
    setJump('')
  }
  return (
    <div className="adm-pager">
      <span>共 {total} 条 · 第 {page}/{pages} 页</span>
      <div className="adm-pager__btns">
        <button className="adm-btn adm-btn--ghost adm-btn--sm" disabled={page <= 1} onClick={() => onChange(1)}>首页</button>
        <button className="adm-btn adm-btn--ghost adm-btn--sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>上一页</button>
        <button className="adm-btn adm-btn--ghost adm-btn--sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>下一页</button>
        <button className="adm-btn adm-btn--ghost adm-btn--sm" disabled={page >= pages} onClick={() => onChange(pages)}>尾页</button>
        <input className="adm-input adm-pager__jump" type="number" min={1} max={pages} placeholder={`${page}`}
          value={jump} onChange={(e) => setJump(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') goJump() }} aria-label="跳转到指定页" />
        <button className="adm-btn adm-btn--ghost adm-btn--sm" onClick={goJump}>跳转</button>
      </div>
    </div>
  )
}

/* ---------------- 用户管理 ---------------- */
function UsersPage() {
  const [list, setList] = useState<H5UserRow[]>([])
  const [total, setTotal] = useState(0)
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [size] = useState(50)
  const [msg, setMsg] = useState('')
  const [msgOk, setMsgOk] = useState(false)
  const [editing, setEditing] = useState<H5UserRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [formErr, setFormErr] = useState('')
  const emptyForm = {
    eid: '', email: '', nickname: '', roster_name: '', roster_region: '',
    name: '', phone: '', province: '', city: '', district: '', address: '',
  }
  const [form, setForm] = useState(emptyForm)
  const sel = useSelection()

  const closeForm = () => { setFormOpen(false); setEditing(null); setForm(emptyForm); setFormErr('') }

  const load = useCallback(async () => {
    const data = await api<{ total: number; list: H5UserRow[] }>(
      `/api/admin/users?keyword=${encodeURIComponent(keyword)}&page=${page}&size=${size}`)
    setList(data.list)
    setTotal(data.total)
  }, [keyword, page, size])

  useEffect(() => { load() }, [load])

  const save = async () => {
    setMsg('')
    setFormErr('')
    if (!form.eid.trim() || !form.email.trim() || !form.roster_name.trim() || !form.roster_region.trim()) {
      setFormErr('EID、邮箱、名单姓名、所属地区均为必填项')
      return
    }
    try {
      if (editing) {
        await api(`/api/admin/users/${editing.id}`, { method: 'PUT', body: form })
      } else {
        await api('/api/admin/users', { method: 'POST', body: form })
      }
      closeForm()
      setMsgOk(true)
      setMsg('已保存')
      load()
    } catch (e) {
      // 报错显示在弹窗内，不能被遮罩压在下面
      setFormErr(e instanceof Error ? e.message : '保存失败')
    }
  }

  const remove = async (u: H5UserRow) => {
    if (!confirm(`确认删除用户「${u.roster_name || u.name || u.eid}」？只清用户本身，不动其它模块数据。`)) return
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'DELETE' })
      load()
    } catch (e) {
      alert(e instanceof Error ? e.message : '删除失败')
    }
  }

  const batchDelete = async () => {
    if (await runBatch('/api/admin/users/batch-delete', { method: 'POST', body: { ids: sel.selected } },
      `确认删除选中的 ${sel.selected.length} 个用户？只清用户本身；已有成绩或红包记录的会跳过。`)) {
      sel.clear(); load()
    }
  }
  const clearAll = async () => {
    if (!confirmClear('用户')) return
    if (await runBatch('/api/admin/users/clear', { method: 'DELETE' }, '')) { sel.clear(); load() }
  }

  const toggleActive = async (u: H5UserRow) => {
    await api(`/api/admin/users/${u.id}?partial=1`, {
      method: 'PUT',
      body: {
        eid: u.eid, email: u.email, nickname: u.nickname,
        roster_name: u.roster_name, roster_region: u.roster_region,
        name: u.name, phone: u.phone,
        province: u.province, city: u.city, district: u.district, address: u.address,
        is_active: !u.is_active,
      },
    })
    load()
  }

  const importFile = async (file: File) => {
    try {
      const fd = new FormData()
      fd.append('file', file)
      const token = adminStore.get()
      const resp = await fetch('/api/admin/users/import', {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd,
      })
      let data: { detail?: string; created?: number; updated?: number; failed?: number; errors?: string[] } = {}
      const text = await resp.text()
      try { data = text ? JSON.parse(text) : {} } catch { data = { detail: text.slice(0, 200) } }
      if (!resp.ok) { alert(data.detail ?? `导入失败（HTTP ${resp.status}）`); return }
      alert(`导入完成：新增 ${data.created ?? 0}，更新 ${data.updated ?? 0}，失败 ${data.failed ?? 0}` +
        (data.errors?.length ? `\n${data.errors.slice(0, 10).join('\n')}` : ''))
      load()
    } catch (e) {
      alert(`导入失败：${e instanceof Error ? e.message : '网络异常'}`)
    }
  }

  return (
    <section>
      {/* 查询筛选：与红包记录一致的筛选卡片（标签在上、控件在下，底部右侧操作） */}
      <div className="adm-card adm-rp-filters">
        <div className="adm-rp-grid">
          <div className="adm-rp-field adm-rp-field--span2">
            <span className="adm-rp-filter-label">关键词</span>
            <input className="adm-input" placeholder="搜索 EID/邮箱/昵称/姓名/手机号/省市" value={keyword}
              onChange={(e) => { setKeyword(e.target.value); setPage(1) }} />
          </div>
        </div>
        <div className="adm-rp-foot" style={{ justifyContent: 'flex-end' }}>
          <div className="adm-rp-actions">
            <label className="adm-btn adm-btn--ghost">
              批量导入 (xlsx/csv)
              <input type="file" accept=".xlsx,.xlsm,.csv" hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = '' }} />
            </label>
            <button className="adm-btn adm-btn--ghost" onClick={() => download('/api/admin/users/template', '用户导入模板.csv').catch((e) => alert(e.message))}>
              下载导入模板
            </button>
            <button className="adm-btn adm-btn--ghost" onClick={async () => {
              try { await download(`/api/admin/users/export?keyword=${encodeURIComponent(keyword)}`, '用户名单.csv') }
              catch (e) { alert(e instanceof Error ? e.message : '导出失败') }
            }}>导出名单</button>
            <button className="adm-btn"
              onClick={() => { setEditing(null); setForm(emptyForm); setFormOpen(true) }}>
              + 新增用户
            </button>
          </div>
        </div>
      </div>
      <BatchBar selected={sel.selected} onDelete={batchDelete} onClear={clearAll} label="用户" />
      {msg && <p className={msgOk ? 'adm-alert adm-alert--ok' : 'adm-alert adm-alert--err'}>{msg}</p>}
      {formOpen && (
        <div className="adm-mask" onMouseDown={(e) => e.target === e.currentTarget && closeForm()}>
          <div className="adm-modal" style={{ width: 480 }}>
            <div className="adm-modal__head">
              <h3>{editing ? `编辑：${editing.roster_name || editing.name || editing.eid}` : '新增用户'}</h3>
              <button type="button" className="adm-icon-btn" onClick={closeForm} aria-label="关闭">×</button>
            </div>
            <div className="adm-modal__body">
              <label className="adm-field">
                <span className="adm-field__label">EID<i className="adm-req">*</i>（登录凭据）</span>
                <input className="adm-input" value={form.eid} onChange={(e) => setForm({ ...form, eid: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">邮箱<i className="adm-req">*</i>（登录凭据）</span>
                <input className="adm-input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">名单姓名<i className="adm-req">*</i>（后台名单导入）</span>
                <input className="adm-input" value={form.roster_name} onChange={(e) => setForm({ ...form, roster_name: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">所属地区<i className="adm-req">*</i>（地区统计口径）</span>
                <input className="adm-input" value={form.roster_region} onChange={(e) => setForm({ ...form, roster_region: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">昵称</span>
                <input className="adm-input" value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">收件人（H5 自填）</span>
                <input className="adm-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">手机号</span>
                <input className="adm-input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">省份</span>
                <input className="adm-input" value={form.province} onChange={(e) => setForm({ ...form, province: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">城市</span>
                <input className="adm-input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">区县</span>
                <input className="adm-input" value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field__label">详细地址</span>
                <input className="adm-input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              </label>
              {formErr && <p className="adm-alert adm-alert--err" style={{ margin: '10px 0 0' }}>{formErr}</p>}
            </div>
            <div className="adm-modal__foot">
              <button className="adm-btn adm-btn--ghost" onClick={closeForm}>取消</button>
              <button className="adm-btn" onClick={save}>保存</button>
            </div>
          </div>
        </div>
      )}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th style={{ width: 34 }}><input type="checkbox" aria-label="全选本页"
                checked={list.length > 0 && sel.selected.length === list.length}
                onChange={(e) => sel.togglePage(list.map((r) => r.id), e.target.checked)} /></th>
              <th>ID</th><th>EID</th><th>邮箱</th><th>名单姓名</th><th>所属地区</th><th>昵称</th><th>收件人</th><th>手机号</th><th>省份</th><th>城市</th><th>区县</th><th>详细地址</th><th>openid</th><th>状态</th><th>最新登录</th><th>创建时间</th><th>操作</th>
            </tr>
          </thead>
          <tbody>
            {list.map((u) => (
              <tr key={u.id}>
                <td><input type="checkbox" aria-label={`选择 ${u.eid}`} checked={sel.selected.includes(u.id)}
                  onChange={() => sel.toggle(u.id)} /></td>
                <td>{u.id}</td>
                <td className="adm-mono">{u.eid}</td>
                <td>{u.email}</td>
                <td>{u.roster_name || '—'}</td>
                <td>{u.roster_region || '—'}</td>
                <td>{u.nickname || '—'}</td>
                <td>{u.name}</td>
                <td className="adm-mono">{u.phone || '—'}</td>
                <td>{u.province || '—'}</td>
                <td>{u.city || '—'}</td>
                <td>{u.district || '—'}</td>
                <td style={{ maxWidth: 160 }}>{u.address || '—'}</td>
                <td className="adm-mono" style={{ maxWidth: 160 }}>{u.openid || '—'}</td>
                <td><span className={u.is_active ? 'adm-badge adm-badge--ok' : 'adm-badge adm-badge--muted'}>{u.is_active ? '启用' : '停用'}</span></td>
                <td className="adm-mono">{u.last_login_at || '—'}</td>
                <td>{u.created_at}</td>
                <td>
                  <button className="adm-link" onClick={() => {
                    setEditing(u)
                    setForm({
                      eid: u.eid, email: u.email, nickname: u.nickname,
                      roster_name: u.roster_name || '', roster_region: u.roster_region || '',
                      name: u.name, phone: u.phone,
                      province: u.province, city: u.city, district: u.district, address: u.address,
                    })
                    setFormOpen(true)
                  }}>编辑</button>
                  <button className="adm-link" onClick={() => toggleActive(u)}>{u.is_active ? '停用' : '启用'}</button>
                  <button className="adm-link adm-link--danger" onClick={() => remove(u)}>删除</button>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={18} className="adm-table__placeholder">暂无用户，先新增或批量导入名单</td></tr>}
          </tbody>
        </table>
      </div>
      <Pagination page={page} size={size} total={total} onChange={setPage} />
    </section>
  )
}

/* ---------------- 登录记录（照 health2026 admin_login_logs） ---------------- */
function LoginLogsPage() {
  const [list, setList] = useState<LoginLogRow[]>([])
  const [total, setTotal] = useState(0)
  const [keyword, setKeyword] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [firstFilter, setFirstFilter] = useState('')
  const [page, setPage] = useState(1)
  const [size] = useState(20)
  const sel = useSelection()

  const load = useCallback(async () => {
    const p = new URLSearchParams({
      keyword, date_from: dateFrom, date_to: dateTo,
      page: String(page), size: String(size),
    })
    if (firstFilter !== '') p.set('is_first', firstFilter)
    const data = await api<{ total: number; list: LoginLogRow[] }>(`/api/admin/login-logs?${p.toString()}`)
    setList(data.list)
    setTotal(data.total)
  }, [keyword, dateFrom, dateTo, firstFilter, page, size])

  useEffect(() => { load() }, [load])

  const batchDelete = async () => {
    if (await runBatch('/api/admin/login-logs/batch-delete', { method: 'POST', body: { ids: sel.selected } },
      `确认删除选中的 ${sel.selected.length} 条登录记录？`)) { sel.clear(); load() }
  }
  const clearAll = async () => {
    if (!confirmClear('登录记录')) return
    if (await runBatch('/api/admin/login-logs/clear', { method: 'DELETE' }, '')) { sel.clear(); load() }
  }

  return (
    <section>
      <div className="adm-card adm-rp-filters">
        <div className="adm-rp-grid">
          <div className="adm-rp-field adm-rp-field--span2">
            <span className="adm-rp-filter-label">关键词</span>
            <input className="adm-input" placeholder="搜索 EID/名单姓名/收件人/手机号/昵称/邮箱" value={keyword}
              onChange={(e) => { setKeyword(e.target.value); setPage(1) }} />
          </div>
          <div className="adm-rp-field adm-rp-field--span2">
            <span className="adm-rp-filter-label">登录时间</span>
            <div className="adm-rp-range">
              <input className="adm-input" type="date" value={dateFrom}
                onChange={(e) => { setDateFrom(e.target.value); setPage(1) }} aria-label="开始日期" />
              <span className="adm-rp-sep">至</span>
              <input className="adm-input" type="date" value={dateTo}
                onChange={(e) => { setDateTo(e.target.value); setPage(1) }} aria-label="结束日期" />
            </div>
          </div>
          <div className="adm-rp-field">
            <span className="adm-rp-filter-label">是否首次</span>
            <select className="adm-input" value={firstFilter}
              onChange={(e) => { setFirstFilter(e.target.value); setPage(1) }} aria-label="是否首次">
              <option value="">全部记录</option>
              <option value="1">仅首次访问</option>
              <option value="0">仅非首次</option>
            </select>
          </div>
        </div>
        <div className="adm-rp-foot" style={{ justifyContent: 'flex-end' }}>
          <div className="adm-rp-actions">
            <button className="adm-btn adm-btn--ghost" onClick={async () => {
              const p = new URLSearchParams({ keyword, date_from: dateFrom, date_to: dateTo })
              if (firstFilter !== '') p.set('is_first', firstFilter)
              try { await download(`/api/admin/login-logs/export?${p.toString()}`, '登录记录.csv') }
              catch (e) { alert(e instanceof Error ? e.message : '导出失败') }
            }}>导出</button>
          </div>
        </div>
      </div>
      <BatchBar selected={sel.selected} onDelete={batchDelete} onClear={clearAll} label="登录记录" />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th style={{ width: 34 }}><input type="checkbox" aria-label="全选本页"
                checked={list.length > 0 && sel.selected.length === list.length}
                onChange={(e) => sel.togglePage(list.map((r) => r.id), e.target.checked)} /></th>
              <th>EID</th><th>邮箱</th><th>名单姓名</th><th>所属地区</th><th>昵称</th><th>收件人</th><th>手机号</th><th>登录时间</th><th>是否首次访问</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td><input type="checkbox" aria-label={`选择记录 ${r.id}`} checked={sel.selected.includes(r.id)}
                  onChange={() => sel.toggle(r.id)} /></td>
                <td className="adm-mono">{r.eid}</td>
                <td>{r.email}</td>
                <td>{r.roster_name || '—'}</td>
                <td>{r.roster_region || '—'}</td>
                <td>{r.nickname || '—'}</td>
                <td>{r.name || '—'}</td>
                <td className="adm-mono">{r.phone || '—'}</td>
                <td className="adm-mono">{r.created_at}</td>
                <td><span className={r.is_first ? 'adm-badge adm-badge--ok' : 'adm-badge adm-badge--muted'}>{r.is_first ? '首次' : '非首次'}</span></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={10} className="adm-table__placeholder">暂无登录记录</td></tr>}
          </tbody>
        </table>
      </div>
      <Pagination page={page} size={size} total={total} onChange={setPage} />
    </section>
  )
}

/* ---------------- 微信接口日志 ---------------- */
function WxLogsPage() {
  const [list, setList] = useState<WxLogRow[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [size] = useState(50)
  const [detail, setDetail] = useState<WxLogRow | null>(null)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await api<{ total: number; list: WxLogRow[] }>(`/api/admin/wxlogs?page=${page}&size=${size}`)
      setList(data.list); setTotal(data.total); setErr('')
    } catch (e) { setErr(e instanceof Error ? e.message : '加载失败') }
  }, [page, size])

  useEffect(() => { load() }, [load])

  const apiCn: Record<string, string> = {
    create_transfer: '创建转账单', query_transfer: '查询转账单',
    send_redpack: '发放现金红包', query_redpack: '查询现金红包',
  }

  return (
    <section>
      {err && <div className="adm-alert adm-alert--err">{err}</div>}
      <div className="adm-filters">
        <span style={{ fontSize: 13, color: 'var(--adm-ink-2)' }}>每次调用微信接口的请求与完整响应都会记录，点击「详情」查看。</span>
        <button className="adm-btn adm-btn--ghost" onClick={async () => {
          try { await download('/api/admin/wxlogs/export', '微信接口调用日志.csv') }
          catch (e) { alert(e instanceof Error ? e.message : '导出失败') }
        }}>导出</button>
      </div>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>ID</th><th>EID</th><th>邮箱</th><th>名单姓名</th><th>所属地区</th><th>接口</th><th>商户单号</th><th>结果</th><th>时间</th><th>操作</th></tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td>{r.id}</td><td className="adm-mono">{r.eid}</td><td>{r.email}</td>
                <td>{r.roster_name || '—'}</td><td>{r.roster_region || '—'}</td>
                <td>{apiCn[r.api] ?? r.api}</td><td className="adm-mono">{r.mch_billno}</td>
                <td><span className={r.ok ? 'adm-badge adm-badge--ok' : 'adm-badge adm-badge--err'}>{r.ok ? '成功' : '失败'}</span></td>
                <td>{r.created_at}</td>
                <td><button className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setDetail(r)}>详情</button></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={10} className="adm-table__placeholder">暂无接口日志</td></tr>}
          </tbody>
        </table>
      </div>
      <Pagination page={page} size={size} total={total} onChange={setPage} />

      {detail && (
        <div className="adm-mask" onClick={() => setDetail(null)}>
          <div className="adm-modal" style={{ maxWidth: 760 }} onClick={(e) => e.stopPropagation()}>
            <div className="adm-modal__head">
              <h3>接口日志详情 #{detail.id} · {apiCn[detail.api] ?? detail.api}</h3>
              <button type="button" className="adm-icon-btn" onClick={() => setDetail(null)} aria-label="关闭">×</button>
            </div>
            <div className="adm-modal__body">
              <div className="adm-field"><label className="adm-field__label">商户单号</label><div className="adm-mono">{detail.mch_billno || '—'}</div></div>
              <div className="adm-field"><label className="adm-field__label">请求参数</label><pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: 12, background: '#f5f7fa', padding: 10, borderRadius: 6 }}>{detail.request || '—'}</pre></div>
              <div className="adm-field"><label className="adm-field__label">完整响应</label><pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: 12, background: '#f5f7fa', padding: 10, borderRadius: 6 }}>{detail.response || '—'}</pre></div>
              {detail.err_msg && <div className="adm-field"><label className="adm-field__label">错误信息</label><div style={{ color: '#b52a2a', wordBreak: 'break-all' }}>{detail.err_msg}</div></div>}
            </div>
            <div className="adm-modal__foot">
              <button className="adm-btn adm-btn--ghost" onClick={() => setDetail(null)}>关闭</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

/* ---------------- 首页：活动数据 + 游戏排行榜 + 红包领取统计 + 一键日报 ---------------- */
function HomePage() {
  return (
    <>
      <StatsPage />
      <div style={{ height: 24 }} />
      <LeaderboardBlock />
      <div style={{ height: 24 }} />
      <RedpackStatsBlock />
      <div style={{ height: 24 }} />
      <DailyPage />
    </>
  )
}

/* 游戏排行榜（与游戏成绩页「排行榜」同源，首页展示） */
function LeaderboardBlock() {
  const [lb, setLb] = useState<LbRow[]>([])
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api<{ list: LbRow[] }>('/api/admin/scores/leaderboard?limit=50')
      .then((d) => setLb(d.list))
      .catch((e) => setErr(e instanceof Error ? e.message : '加载失败'))
      .finally(() => setLoading(false))
  }, [])
  return (
    <section>
      <h3 className="adm-subtitle">游戏排行榜</h3>
      {err && <p className="adm-alert adm-alert--err">{err}</p>}
      {loading && !err ? <p className="adm-table__placeholder">加载中…</p> : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>名次</th><th>EID</th><th>邮箱</th><th>名单姓名</th><th>所属地区</th><th>最高分</th><th>时长</th><th>作弊嫌疑</th></tr></thead>
            <tbody>
              {lb.map((r) => (
                <tr key={r.rank}>
                  <td>{r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : r.rank}</td>
                  <td className="adm-mono">{r.eid}</td>
                  <td>{r.email}</td>
                  <td>{r.roster_name || r.name}</td><td>{r.roster_region || '—'}</td><td className="adm-score-cell">{r.best}</td><td>{fmtDur(r.duration_sec)}</td><td><SuspectCell reason={r.suspect} /></td>
                </tr>
              ))}
              {!lb.length && <tr><td colSpan={8} className="adm-table__placeholder">暂无成绩</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/* 红包领取统计 + 各档领取明细（首页展示） */
function RedpackStatsBlock() {
  const [stats, setStats] = useState<RedpackStats | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    // 先同步微信侧真实领取状态（失败不阻塞展示），再取统计
    api('/api/admin/redpackets/refresh', { method: 'POST' })
      .catch(() => null)
      .then(() => api<{ stats: RedpackStats }>('/api/admin/redpackets?page=1&size=1'))
      .then((d) => { if (d.stats) setStats(d.stats) })
      .catch((e) => setErr(e instanceof Error ? e.message : '加载失败'))
  }, [])
  if (err) return <p className="adm-alert adm-alert--err">{err}</p>
  if (!stats) return <p className="adm-table__placeholder">加载中…</p>
  return (
    <section>
      <h3 className="adm-subtitle">红包领取统计</h3>
      <p className="adm-hint">
        统计口径：已分配 = 全部红包记录（含已解绑，分配即占用名额）；未领取 = 已分配但未到账；已领取 = 微信确认收款到账。
        解绑只解除「一人一条」占用，不影响统计；删除记录才会回退名额与统计{stats.unbound_count > 0 ? `（当前已解绑 ${stats.unbound_count} 条）` : ''}。
      </p>
      <div className="adm-stats-cards">
        <div className="adm-stat-card">
          <span className="adm-stat-card__label">红包总数（总名额）</span>
          <b className="adm-stat-card__value">{stats.total_quota}</b>
          <span className="adm-stat-card__tip">已占用 {stats.used_quota} · 剩余 {stats.available_quota}</span>
        </div>
        <div className="adm-stat-card">
          <span className="adm-stat-card__label">已分配</span>
          <b className="adm-stat-card__value">{stats.allocated_count}</b>
          <span className="adm-stat-card__tip">分配金额 ¥{(stats.allocated_amount_fen / 100).toFixed(2)}</span>
        </div>
        <div className="adm-stat-card">
          <span className="adm-stat-card__label">未领取</span>
          <b className="adm-stat-card__value">{stats.unreceived_count}</b>
          <span className="adm-stat-card__tip">未领取金额 ¥{(stats.unreceived_amount_fen / 100).toFixed(2)} · 发放失败 {stats.failed_count}</span>
        </div>
        <div className="adm-stat-card">
          <span className="adm-stat-card__label">已领取</span>
          <b className="adm-stat-card__value">{stats.received_count}</b>
          <span className="adm-stat-card__tip">已领取金额 ¥{(stats.received_amount_fen / 100).toFixed(2)}</span>
        </div>
      </div>
      <div className="adm-card" style={{ marginBottom: 8 }}>
        <h3 style={{ marginBottom: 6 }}>各档领取明细</h3>
        <div className="adm-table-wrap adm-mini-table">
          <table className="adm-table">
            <thead><tr><th>档位金额</th><th>上限</th><th>已发放</th><th>预占</th><th>剩余</th></tr></thead>
            <tbody>
              {stats.tiers.map((t) => (
                <tr key={t.amount_fen}>
                  <td className="adm-score-cell">¥{(t.amount_fen / 100).toFixed(2)}</td>
                  <td>{t.limit_count}</td><td>{t.issued_count}</td><td>{t.reserved_count}</td><td>{t.available}</td>
                </tr>
              ))}
              {!stats.tiers.length && <tr><td colSpan={5} className="adm-table__placeholder">暂无档位</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}

/* ---------------- 游戏成绩 ---------------- */
/* ---------------- 活动数据 ---------------- */
function StatsPage() {
  const [d, setD] = useState<StatsOverview | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    api<StatsOverview>('/api/admin/stats/overview').then(setD).catch((e) => setErr(e instanceof Error ? e.message : '加载失败'))
  }, [])
  if (err) return <p className="adm-alert adm-alert--err">{err}</p>
  if (!d) return <p className="adm-table__placeholder">加载中…</p>
  const cards = [
    { label: '累计登录员工', value: d.total_login, tip: '按员工去重' },
    { label: '今日新增登录', value: d.today_login, tip: '今日首次登录' },
    { label: '有效参与员工', value: d.valid_players, tip: '有有效积分，1 人算 1 个' },
    { label: '累计挑战次数', value: d.challenges, tip: '正常结束且有积分的局数' },
  ]
  return (
    <section>
      <p className="adm-hint">数据截至 {d.server_time} · 有效积分 = 计榜且有分数（0 分局不计）· 名单人数 {d.total_users}</p>
      <div className="adm-stats-cards">
        {cards.map((c) => (
          <div key={c.label} className="adm-stat-card">
            <span className="adm-stat-card__label">{c.label}</span>
            <b className="adm-stat-card__value">{c.value}</b>
            <span className="adm-stat-card__tip">{c.tip}</span>
          </div>
        ))}
      </div>
      <h3 className="adm-subtitle">各地区参与人数（按名单所属地区）</h3>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>名次</th><th>所属地区</th><th>有效参与人数</th></tr></thead>
          <tbody>
            {d.regions.map((r, i) => (
              <tr key={r.region}><td>{i + 1}</td><td>{r.region}</td><td className="adm-score-cell">{r.players}</td></tr>
            ))}
            {!d.regions.length && <tr><td colSpan={3} className="adm-table__placeholder">暂无数据（名单尚未导入所属地区）</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/* ---------------- 一键日报 ---------------- */
function DailyPage() {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const gen = async () => {
    setBusy(true); setMsg('')
    try { setText((await api<{ text: string }>('/api/admin/stats/daily')).text) }
    catch (e) { setMsg(e instanceof Error ? e.message : '生成失败') }
    finally { setBusy(false) }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setMsg('已复制到剪贴板') }
    catch { setMsg('复制失败，请手动选中文本复制') }
  }
  return (
    <section>
      <div className="adm-filters">
        <button className="adm-btn" onClick={gen} disabled={busy}>{busy ? '生成中…' : '生成日报'}</button>
        <button className="adm-btn adm-btn--ghost" onClick={copy} disabled={!text}>一键复制</button>
      </div>
      {msg && <p className="adm-alert">{msg}</p>}
      <textarea className="adm-textarea adm-daily-text" value={text} readOnly placeholder="点击「生成日报」按客户模板自动填入数据" />
    </section>
  )
}

function ScoresPage() {
  const [tab, setTab] = useState<'lb' | 'list' | 'rej'>('lb')
  const [lb, setLb] = useState<LbRow[]>([])
  const [list, setList] = useState<ScoreRow[]>([])
  const [rej, setRej] = useState<RejectRow[]>([])
  const [rejTotal, setRejTotal] = useState(0)
  const [keyword, setKeyword] = useState('')
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState<'time' | 'score'>('time')
  const sel = useSelection()

  const loadLb = useCallback(async () => {
    const data = await api<{ list: LbRow[] }>(`/api/admin/scores/leaderboard?limit=50&keyword=${encodeURIComponent(keyword)}`)
    setLb(data.list)
  }, [keyword])
  const loadList = useCallback(async () => {
    const data = await api<{ total: number; list: ScoreRow[] }>(`/api/admin/scores?page=${page}&size=50&sort=${sort}&keyword=${encodeURIComponent(keyword)}`)
    setList(data.list)
    setTotal(data.total)
  }, [page, sort, keyword])
  const loadRej = useCallback(async () => {
    const data = await api<{ total: number; list: RejectRow[] }>(`/api/admin/scores/rejected?page=${page}&size=50&keyword=${encodeURIComponent(keyword)}`)
    setRej(data.list)
    setRejTotal(data.total)
  }, [page, keyword])

  useEffect(() => {
    if (tab === 'lb') loadLb()
    else if (tab === 'list') loadList()
    else loadRej()
  }, [tab, loadLb, loadList, loadRej])

  const clearRejected = async () => {
    if (!confirm('确认清空全部异常拦截记录？')) return
    try { await api('/api/admin/scores/rejected/clear', { method: 'DELETE' }); loadRej() }
    catch (e) { alert(e instanceof Error ? e.message : '清空失败') }
  }

  const batchDelete = async () => {
    if (await runBatch('/api/admin/scores/batch-delete', { method: 'POST', body: { ids: sel.selected } },
      `确认删除选中的 ${sel.selected.length} 条成绩？排行榜会同步更新。`)) { sel.clear(); loadList(); loadLb() }
  }
  const clearAll = async () => {
    if (!confirmClear('游戏成绩与排行榜')) return
    if (await runBatch('/api/admin/scores/clear', { method: 'DELETE' }, '')) { sel.clear(); loadList(); loadLb() }
  }

  const removeScore = async (r: ScoreRow) => {
    if (!confirm(`确认删除「${r.eid}」的这条成绩（得分 ${r.score}）？`)) return
    try {
      await api(`/api/admin/scores/${r.id}`, { method: 'DELETE' })
      await loadList(); await loadLb()
    } catch (e) { alert(e instanceof Error ? e.message : '删除失败') }
  }

  return (
    <section>
      <div className="adm-filters">
        <div className="adm-tabs">
          <button className={tab === 'lb' ? 'on' : ''} onClick={() => { sel.clear(); setPage(1); setTab('lb') }}>排行榜</button>
          <button className={tab === 'list' ? 'on' : ''} onClick={() => { sel.clear(); setPage(1); setTab('list') }}>成绩明细</button>
          <button className={tab === 'rej' ? 'on' : ''} onClick={() => { sel.clear(); setPage(1); setTab('rej') }}>异常拦截</button>
        </div>
        <input className="adm-input" placeholder="搜索 EID/名单姓名/收件人/手机号/昵称" value={keyword}
          onChange={(e) => { setKeyword(e.target.value); setPage(1) }} />
        {tab === 'list' && (
          <button className="adm-btn adm-btn--ghost" onClick={() => { setPage(1); setSort(sort === 'score' ? 'time' : 'score') }}>
            {sort === 'score' ? '✓ 按积分降序（点击恢复按时间）' : '按积分降序'}
          </button>
        )}
        {tab === 'rej' && (
          <button className="adm-btn adm-btn--ghost" onClick={clearRejected}>清空拦截记录</button>
        )}
        {tab !== 'rej' && (
          <button className="adm-btn adm-btn--ghost" onClick={async () => {
            try { await download(`/api/admin/scores/export?type=${tab}${tab === 'list' ? `&sort=${sort}` : ''}&keyword=${encodeURIComponent(keyword)}`, tab === 'lb' ? '游戏排行榜.csv' : '成绩明细.csv') }
            catch (e) { alert(e instanceof Error ? e.message : '导出失败') }
          }}>导出</button>
        )}
      </div>
      <BatchBar selected={sel.selected} onDelete={batchDelete} onClear={clearAll} label="游戏成绩" />
      {tab === 'lb' && (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>名次</th><th>EID</th><th>邮箱</th><th>名单姓名</th><th>所属地区</th><th>最高分</th><th>时长</th><th>作弊嫌疑</th></tr></thead>
            <tbody>
              {lb.map((r) => (
                <tr key={r.rank}>
                  <td>{r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : r.rank}</td>
                  <td className="adm-mono">{r.eid}</td>
                  <td>{r.email}</td>
                  <td>{r.roster_name || r.name}</td><td>{r.roster_region || '—'}</td><td className="adm-score-cell">{r.best}</td><td>{fmtDur(r.duration_sec)}</td><td><SuspectCell reason={r.suspect} /></td>
                </tr>
              ))}
              {!lb.length && <tr><td colSpan={8} className="adm-table__placeholder">暂无成绩</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {tab === 'list' && (
        <>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th style={{ width: 34 }}><input type="checkbox" aria-label="全选本页"
                    checked={list.length > 0 && sel.selected.length === list.length}
                    onChange={(e) => sel.togglePage(list.map((r) => r.id), e.target.checked)} /></th>
                  <th>ID</th><th>EID</th><th>邮箱</th><th>名单姓名</th><th>所属地区</th><th>昵称</th><th>收件人</th><th>得分</th><th>时长</th><th>作弊嫌疑</th><th>时间</th><th>操作</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td><input type="checkbox" aria-label={`选择成绩 ${r.id}`} checked={sel.selected.includes(r.id)}
                      onChange={() => sel.toggle(r.id)} /></td>
                    <td>{r.id}</td><td className="adm-mono">{r.eid}</td><td>{r.email}</td>
                    <td>{r.roster_name || '—'}</td><td>{r.roster_region || '—'}</td>
                    <td>{r.nickname || '—'}</td><td>{r.name || '—'}</td>
                    <td className="adm-score-cell">{r.score}</td><td>{fmtDur(r.duration_sec)}</td><td><SuspectCell reason={r.suspect} /></td><td>{r.created_at}</td>
                    <td><button className="adm-link adm-link--danger" onClick={() => removeScore(r)}>删除</button></td>
                  </tr>
                ))}
                {!list.length && <tr><td colSpan={13} className="adm-table__placeholder">暂无成绩</td></tr>}
              </tbody>
            </table>
          </div>
          <Pagination page={page} size={50} total={total} onChange={setPage} />
        </>
      )}
      {tab === 'rej' && (
        <>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>ID</th><th>时间</th><th>EID</th><th>名单姓名</th><th>昵称</th><th>收件人</th><th>手机号</th><th>得分</th><th>时长</th><th>投放次数</th><th>拦截原因</th>
                </tr>
              </thead>
              <tbody>
                {rej.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td><td>{r.created_at}</td><td className="adm-mono">{r.eid}</td>
                    <td>{r.roster_name || '—'}</td><td>{r.nickname || '—'}</td>
                    <td>{r.name || '—'}</td><td>{r.phone || '—'}</td>
                    <td className="adm-score-cell">{r.score}</td><td>{fmtDur(r.duration_sec)}</td><td>{r.drops || 0}</td>
                    <td><span className="adm-badge adm-badge--err">{r.reason || '—'}</span></td>
                  </tr>
                ))}
                {!rej.length && <tr><td colSpan={11} className="adm-table__placeholder">暂无拦截记录</td></tr>}
              </tbody>
            </table>
          </div>
          <Pagination page={page} size={50} total={rejTotal} onChange={setPage} />
        </>
      )}
    </section>
  )
}

/* ---------------- 红包记录 ---------------- */
type RedpackStats = {
  total_quota: number
  used_quota: number
  available_quota: number
  allocated_count: number
  allocated_amount_fen: number
  unreceived_count: number
  unreceived_amount_fen: number
  received_count: number
  received_amount_fen: number
  failed_count: number
  unbound_count: number
  tiers: { amount_fen: number; limit_count: number; issued_count: number; reserved_count: number; available: number }[]
}
type TierRow = { id: number; amount_fen: number; prob: number; limit_count: number; issued_count: number; reserved_count: number; available: number }

function RedpacketsPage() {
  const [list, setList] = useState<RedpackRow[]>([])
  const [total, setTotal] = useState(0)
  const [mode, setMode] = useState('')
  const [page, setPage] = useState(1)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [allocateStatus, setAllocateStatus] = useState('')
  const [receiveStatus, setReceiveStatus] = useState('')
  const [amountMin, setAmountMin] = useState('')
  const [amountMax, setAmountMax] = useState('')
  const [actualMin, setActualMin] = useState('')
  const [actualMax, setActualMax] = useState('')
  const sel = useSelection()

  const [providerCn, setProviderCn] = useState('')
  const [stats, setStats] = useState<RedpackStats | null>(null)

  const load = useCallback(async () => {
    // 先同步微信侧真实领取状态（只查非终态记录），失败不阻塞列表展示
    try { await api<{ ok: boolean }>('/api/admin/redpackets/refresh', { method: 'POST' }) }
    catch { /* 查询失败时列表按本地状态显示 */ }
    const q = new URLSearchParams({
      page: String(page), size: '50', date_from: dateFrom, date_to: dateTo,
      allocate_status: allocateStatus, receive_status: receiveStatus,
      amount_min: amountMin, amount_max: amountMax,
      actual_min: actualMin, actual_max: actualMax,
    })
    const data = await api<{
      total: number; mode: string; provider_cn: string; stats: RedpackStats; list: RedpackRow[]
    }>(`/api/admin/redpackets?${q.toString()}`)
    setList(data.list); setTotal(data.total); setMode(data.mode); setProviderCn(data.provider_cn)
    if (data.stats) setStats(data.stats)
  }, [page, dateFrom, dateTo, allocateStatus, receiveStatus, amountMin, amountMax, actualMin, actualMax])

  useEffect(() => { load() }, [load])

  const statusBadge = (r: RedpackRow) => {
    let badge: React.ReactNode
    if (r.status === 'received') badge = <span className="adm-badge adm-badge--ok">已领取</span>
    else if (r.status === 'succeeded') badge = <span className="adm-badge adm-badge--warn">已发放(待领取)</span>
    else if (r.status === 'pending') badge = <span className="adm-badge adm-badge--warn">发放处理中</span>
    else if (r.status === 'refunded') badge = <span className="adm-badge adm-badge--muted">已退回</span>
    else if (r.status === 'failed') badge = <span className="adm-badge adm-badge--err">发放失败</span>
    else badge = <span className="adm-badge adm-badge--muted">{r.status_cn || r.status}</span>
    return <>{badge}{r.unbound && <span className="adm-badge adm-badge--muted" style={{ marginLeft: 4 }}>已解绑</span>}</>
  }

  const removeRedpack = async (r: RedpackRow) => {
    if (!confirm(`确认删除「${r.eid}」的这条红包记录？删除后该用户可重新领取，档位库存同步回退。`)) return
    try {
      await api(`/api/admin/redpackets/${r.id}`, { method: 'DELETE' })
      await load()
    } catch (e) { alert(e instanceof Error ? e.message : '删除失败') }
  }

  const unbindRedpack = async (r: RedpackRow) => {
    if (!confirm(`确认解绑「${r.eid}」的这条红包记录？\n解绑后记录与金额保留（库存不退），该用户可重新领取红包。`)) return
    try {
      const d = await api<{ msg?: string }>(`/api/admin/redpackets/${r.id}/unbind`, { method: 'POST' })
      if (d.msg) alert(d.msg)
      await load()
    } catch (e) { alert(e instanceof Error ? e.message : '解绑失败') }
  }

  const batchDelete = async () => {
    if (await runBatch('/api/admin/redpackets/batch-delete', { method: 'POST', body: { ids: sel.selected } },
      `确认删除选中的 ${sel.selected.length} 条红包记录？对应档位库存会回退。`)) { sel.clear(); load() }
  }
  const clearAll = async () => {
    if (!confirmClear('红包记录')) return
    if (await runBatch('/api/admin/redpackets/clear', { method: 'DELETE' }, '')) { sel.clear(); load() }
  }

  return (
    <section>
      {stats && (
        <>
          <h3 className="adm-subtitle">红包领取统计</h3>
          <p className="adm-hint">
            统计口径：已分配 = 全部红包记录（含已解绑，分配即占用名额）；未领取 = 已分配但未到账；已领取 = 微信确认收款到账。
            解绑只解除「一人一条」占用，不影响统计；删除记录才会回退名额与统计{stats.unbound_count > 0 ? `（当前已解绑 ${stats.unbound_count} 条）` : ''}。不受下方列表分页与筛选影响。
          </p>
          <div className="adm-stats-cards">
            <div className="adm-stat-card">
              <span className="adm-stat-card__label">红包总数（总名额）</span>
              <b className="adm-stat-card__value">{stats.total_quota}</b>
              <span className="adm-stat-card__tip">已占用 {stats.used_quota} · 剩余 {stats.available_quota}</span>
            </div>
            <div className="adm-stat-card">
              <span className="adm-stat-card__label">已分配</span>
              <b className="adm-stat-card__value">{stats.allocated_count}</b>
              <span className="adm-stat-card__tip">分配金额 ¥{(stats.allocated_amount_fen / 100).toFixed(2)}</span>
            </div>
            <div className="adm-stat-card">
              <span className="adm-stat-card__label">未领取</span>
              <b className="adm-stat-card__value">{stats.unreceived_count}</b>
              <span className="adm-stat-card__tip">未领取金额 ¥{(stats.unreceived_amount_fen / 100).toFixed(2)} · 发放失败 {stats.failed_count}</span>
            </div>
            <div className="adm-stat-card">
              <span className="adm-stat-card__label">已领取</span>
              <b className="adm-stat-card__value">{stats.received_count}</b>
              <span className="adm-stat-card__tip">已领取金额 ¥{(stats.received_amount_fen / 100).toFixed(2)}</span>
            </div>
          </div>
        </>
      )}

      {/* 各档领取明细（档位配置已移到「活动配置」页） */}
      <div className="adm-card">
        <h3 style={{ marginBottom: 6 }}>各档领取明细</h3>
        <div className="adm-table-wrap adm-mini-table">
          <table className="adm-table">
            <thead><tr><th>档位金额</th><th>上限</th><th>已发放</th><th>预占</th><th>剩余</th></tr></thead>
            <tbody>
              {(stats?.tiers || []).map((t) => (
                <tr key={t.amount_fen}>
                  <td className="adm-score-cell">¥{(t.amount_fen / 100).toFixed(2)}</td>
                  <td>{t.limit_count}</td><td>{t.issued_count}</td><td>{t.reserved_count}</td><td>{t.available}</td>
                </tr>
              ))}
              {!(stats?.tiers || []).length && <tr><td colSpan={5} className="adm-table__placeholder">暂无档位</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* 查询筛选：四列网格（标签在上、控件在下），底部左侧说明、右侧操作按钮 */}
      <div className="adm-card adm-rp-filters">
        <div className="adm-rp-grid">
          <div className="adm-rp-field adm-rp-field--span2">
            <span className="adm-rp-filter-label">时间</span>
            <div className="adm-rp-range">
              <input className="adm-input" type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1) }} aria-label="开始日期" />
              <span className="adm-rp-sep">至</span>
              <input className="adm-input" type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1) }} aria-label="结束日期" />
            </div>
          </div>
          <div className="adm-rp-field">
            <span className="adm-rp-filter-label">解绑状态</span>
            <select className="adm-input" value={allocateStatus} onChange={(e) => { setAllocateStatus(e.target.value); setPage(1) }}>
              <option value="">全部</option>
              <option value="allocated">未解绑（正常占用）</option>
              <option value="unallocated">已解绑</option>
            </select>
          </div>
          <div className="adm-rp-field">
            <span className="adm-rp-filter-label">领取状态</span>
            <select className="adm-input" value={receiveStatus} onChange={(e) => { setReceiveStatus(e.target.value); setPage(1) }}>
              <option value="">全部</option>
              <option value="received">已领取</option>
              <option value="unreceived">未领取</option>
              <option value="expired">超过24小时未领取</option>
            </select>
          </div>
          <div className="adm-rp-field adm-rp-field--span2">
            <span className="adm-rp-filter-label">分配金额（元）</span>
            <div className="adm-rp-range">
              <input className="adm-input" type="number" step="0.01" placeholder="最小" value={amountMin} onChange={(e) => { setAmountMin(e.target.value); setPage(1) }} />
              <span className="adm-rp-sep">至</span>
              <input className="adm-input" type="number" step="0.01" placeholder="最大" value={amountMax} onChange={(e) => { setAmountMax(e.target.value); setPage(1) }} />
            </div>
          </div>
          <div className="adm-rp-field adm-rp-field--span2">
            <span className="adm-rp-filter-label">实际金额（元）</span>
            <div className="adm-rp-range">
              <input className="adm-input" type="number" step="0.01" placeholder="最小" value={actualMin} onChange={(e) => { setActualMin(e.target.value); setPage(1) }} />
              <span className="adm-rp-sep">至</span>
              <input className="adm-input" type="number" step="0.01" placeholder="最大" value={actualMax} onChange={(e) => { setActualMax(e.target.value); setPage(1) }} />
            </div>
          </div>
        </div>
        <div className="adm-rp-foot">
          <p className="adm-rp-filter-note">
            当前支付方式：{providerCn}　模式：{mode === 'mock' ? 'mock（体验，不打款）' : 'real（真实打款）'}
            　实际金额：真实打款额，历史记录按分配金额显示。
          </p>
          <div className="adm-rp-actions">
            <button className="adm-btn adm-btn--ghost" onClick={() => {
              setDateFrom(''); setDateTo(''); setAllocateStatus(''); setReceiveStatus('')
              setAmountMin(''); setAmountMax(''); setActualMin(''); setActualMax(''); setPage(1)
            }}>清除筛选</button>
            <button className="adm-btn adm-btn--ghost" onClick={async () => {
              const q = new URLSearchParams({
                date_from: dateFrom, date_to: dateTo, allocate_status: allocateStatus, receive_status: receiveStatus,
                amount_min: amountMin, amount_max: amountMax, actual_min: actualMin, actual_max: actualMax,
              })
              try { await download(`/api/admin/redpackets/export?${q.toString()}`, '红包发放记录.csv') }
              catch (e) { alert(e instanceof Error ? e.message : '导出失败') }
            }}>导出</button>
          </div>
        </div>
      </div>
      <BatchBar selected={sel.selected} onDelete={batchDelete} onClear={clearAll} label="红包记录" />
      <div className="adm-table-wrap">
        <table className="adm-table adm-table--rp">
          <thead>
            <tr>
              <th style={{ width: 34 }}><input type="checkbox" aria-label="全选本页"
                checked={list.length > 0 && sel.selected.length === list.length}
                onChange={(e) => sel.togglePage(list.map((r) => r.id), e.target.checked)} /></th>
              <th>ID</th><th>EID</th><th>邮箱</th><th>名单姓名</th><th>所属地区</th><th>昵称</th><th>收件人</th>
              <th>分配金额</th><th>实际打款</th><th>分配状态</th><th>领取状态</th><th>状态</th><th>商户单号</th><th>失败原因</th><th>时间</th><th>操作</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td><input type="checkbox" aria-label={`选择红包记录 ${r.id}`} checked={sel.selected.includes(r.id)}
                  onChange={() => sel.toggle(r.id)} /></td>
                <td>{r.id}</td><td className="adm-mono">{r.eid}</td><td>{r.email}</td>
                <td>{r.roster_name || '—'}</td><td>{r.roster_region || '—'}</td>
                <td>{r.nickname || '—'}</td><td>{r.name || '—'}</td>
                <td className="adm-score-cell">¥{(r.amount_fen / 100).toFixed(2)}</td>
                <td className="adm-score-cell">¥{(r.actual_amount_fen / 100).toFixed(2)}</td>
                <td><span className={`adm-badge ${r.allocate_cn === '已分配' ? 'adm-badge--ok' : 'adm-badge--muted'}`}>{r.allocate_cn}</span></td>
                <td><span className={`adm-badge ${r.receive_cn === '已领取' ? 'adm-badge--ok' : 'adm-badge--warn'}`}>{r.receive_cn}</span></td>
                <td>{statusBadge(r)}</td>
                <td className="adm-mono">{r.mch_billno}</td>
                <td style={{ color: '#b52a2a', maxWidth: 220, wordBreak: 'break-all' }}>{r.err_msg}</td>
                <td>{r.created_at}</td>
                <td>
                  {!r.unbound && <button className="adm-link" onClick={() => unbindRedpack(r)}>解绑</button>}
                  <button className="adm-link adm-link--danger" onClick={() => removeRedpack(r)}>删除</button>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={17} className="adm-table__placeholder">暂无发放记录</td></tr>}
          </tbody>
        </table>
      </div>
      <Pagination page={page} size={50} total={total} onChange={setPage} />
    </section>
  )
}

/* ---------------- 修改密码 ---------------- */
function PasswordPage() {
  const [oldPassword, setOld] = useState('')
  const [newPassword, setNew] = useState('')
  const [msg, setMsg] = useState('')
  const [ok, setOk] = useState(false)

  const submit = async () => {
    setMsg('')
    try {
      await api('/api/admin/password', { method: 'PUT', body: { old_password: oldPassword, new_password: newPassword } })
      setOk(true); setMsg('密码已修改')
      setOld(''); setNew('')
    } catch (e) {
      setOk(false)
      setMsg(e instanceof Error ? e.message : '修改失败')
    }
  }

  return (
    <section>
      <div className="adm-card" style={{ maxWidth: 480 }}>
        <h3 style={{ marginBottom: 10 }}>修改管理员密码</h3>
        <label className="adm-field">
          <span className="adm-field__label">原密码<i className="adm-req">*</i></span>
          <input className="adm-input" type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} />
        </label>
        <label className="adm-field">
          <span className="adm-field__label">新密码<i className="adm-req">*</i>（至少 8 位）</span>
          <input className="adm-input" type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} />
        </label>
        {msg && <p className={ok ? 'adm-alert adm-alert--ok' : 'adm-alert adm-alert--err'}>{msg}</p>}
        <button className="adm-btn" onClick={submit}>保存</button>
      </div>
    </section>
  )
}

/* ---------------- 活动配置 ---------------- */
type TimeValues = {
  activity_start: string; activity_end: string
  game_start: string; game_end: string
  redpack_start: string; redpack_end: string
}

const TIME_FIELDS: { key: keyof TimeValues; label: string; hint: string }[] = [
  { key: 'activity_start', label: '活动开始时间', hint: '留空表示不限制' },
  { key: 'activity_end', label: '活动结束时间', hint: '截止后入口置灰，其余功能仍可用' },
  { key: 'game_start', label: '游戏开始时间', hint: '开始前不可进入游戏' },
  { key: 'game_end', label: '游戏结束时间', hint: '按结算时间判定：截止后完成的当局不计榜' },
  { key: 'redpack_start', label: '红包领取开始时间', hint: '开放前领取按钮禁用' },
  { key: 'redpack_end', label: '红包领取结束时间', hint: '截止后不可领取' },
]

// 后端存 "YYYY-MM-DD HH:MM:SS"，datetime-local 控件用 "YYYY-MM-DDTHH:MM"
const timeToInput = (v: string) => (v ? v.replace(' ', 'T').slice(0, 16) : '')
const timeFromInput = (v: string) => (v ? `${v.replace('T', ' ').slice(0, 16)}:00` : '')

// 默认三组时间（恢复默认设置用）
const DEFAULT_TIMES: TimeValues = {
  activity_start: '2026-12-31T12:00', activity_end: '2027-01-15T12:00',
  game_start: '2026-12-31T12:00', game_end: '2027-01-15T12:00',
  redpack_start: '2027-01-11T12:00', redpack_end: '2027-01-15T12:00',
}

function ActivityConfigPage() {
  const [form, setForm] = useState<TimeValues>({
    activity_start: '', activity_end: '', game_start: '', game_end: '',
    redpack_start: '', redpack_end: '',
  })
  const [status, setStatus] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    api<{ times: TimeValues; status: Record<string, string> }>('/api/admin/config')
      .then((d) => {
        const f = { ...d.times }
        for (const k of Object.keys(f) as (keyof TimeValues)[]) f[k] = timeToInput(f[k])
        setForm(f); setStatus(d.status)
      })
      .catch((e) => { setMsg(e instanceof Error ? e.message : '加载失败'); setOk(false) })
  }, [])

  useEffect(() => { load() }, [load])

  const save = async () => {
    setBusy(true); setMsg('')
    try {
      const body = { ...form }
      for (const k of Object.keys(body) as (keyof TimeValues)[]) body[k] = timeFromInput(body[k])
      const d = await api<{ times: TimeValues; status: Record<string, string> }>('/api/admin/config', {
        method: 'PUT', body,
      })
      const f = { ...d.times }
      for (const k of Object.keys(f) as (keyof TimeValues)[]) f[k] = timeToInput(f[k])
      setForm(f); setStatus(d.status)
      setMsg('保存成功，H5 端刷新后生效'); setOk(true)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '保存失败'); setOk(false)
    } finally { setBusy(false) }
  }

  const applyTimes = (d: { times: TimeValues; status: Record<string, string> }) => {
    const f = { ...d.times }
    for (const k of Object.keys(f) as (keyof TimeValues)[]) f[k] = timeToInput(f[k])
    setForm(f); setStatus(d.status)
  }

  const restoreDefaults = async () => {
    if (!window.confirm('确认恢复默认设置？\n活动时间：2026年12月31日12:00--2027年1月15日12:00\n游戏时间：2026年12月31日12:00--2027年1月15日12:00\n红包领取时间：2027年1月11日12:00--2027年1月15日12:00')) return
    setBusy(true); setMsg('')
    try {
      const body = { ...DEFAULT_TIMES }
      for (const k of Object.keys(body) as (keyof TimeValues)[]) body[k] = timeFromInput(body[k])
      const d = await api<{ times: TimeValues; status: Record<string, string> }>('/api/admin/config', {
        method: 'PUT', body,
      })
      applyTimes(d)
      setMsg('已恢复默认设置，H5 端刷新后生效'); setOk(true)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '恢复默认失败'); setOk(false)
    } finally { setBusy(false) }
  }

  const phaseLabel = (p: string) => (p === 'before' ? '未开始' : p === 'ended' ? '已结束' : '进行中')

  return (
    <section>
      <div className="adm-rp-two-col">
      <div className="adm-card">
        <h3 style={{ marginBottom: 6 }}>三组时间配置</h3>
        <p style={{ color: '#86909c', fontSize: 13, marginBottom: 16 }}>
          点输入框选择日期时间，留空表示不限制。游戏成绩按「结算时间」判定是否计入排行榜。
        </p>
        <div className="adm-form-grid">
          {TIME_FIELDS.map((f) => (
            <label className="adm-field" key={f.key}>
              <span className="adm-field__label">{f.label}</span>
              <input
                type="datetime-local"
                className="adm-input"
                title={f.hint}
                value={form[f.key]}
                onChange={(e) => setForm((v) => ({ ...v, [f.key]: e.target.value }))}
              />
            </label>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 18, margin: '14px 0', fontSize: 13 }}>
          <span>当前状态：</span>
          <span>活动 {phaseLabel(status.activity ?? '')}</span>
          <span>游戏 {phaseLabel(status.game ?? '')}</span>
          <span>红包 {phaseLabel(status.redpack ?? '')}</span>
        </div>
        {msg && <p className={ok ? 'adm-alert adm-alert--ok' : 'adm-alert adm-alert--err'}>{msg}</p>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="adm-btn" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存配置'}</button>
          <button className="adm-btn adm-btn--ghost" onClick={restoreDefaults} disabled={busy}>恢复默认设置</button>
        </div>
      </div>
      <TierConfigCard />
      </div>
      <DataCleanCard />
    </section>
  )
}

/* ---------------- 红包档位配置（原在红包记录页，现移到活动配置） ---------------- */
function TierConfigCard() {
  const [tiers, setTiers] = useState<TierRow[]>([])
  const [amountInputs, setAmountInputs] = useState<Record<number, string>>({})
  const [probInputs, setProbInputs] = useState<Record<number, string>>({})
  const [tierMsg, setTierMsg] = useState('')
  const [tierBusy, setTierBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const td = await api<{ tiers: TierRow[] }>('/api/admin/redpackets/tiers')
      setTiers(td.tiers)
      const amt: Record<number, string> = {}
      const prb: Record<number, string> = {}
      td.tiers.forEach((t) => { amt[t.id] = (t.amount_fen / 100).toFixed(2); prb[t.id] = String(t.prob ?? 0) })
      setAmountInputs(amt)
      setProbInputs(prb)
    } catch (e) { setTierMsg(e instanceof Error ? e.message : '加载档位失败') }
  }, [])

  const probTotal = tiers.reduce((sum, t) => sum + (parseInt(probInputs[t.id] ?? String(t.prob ?? 0), 10) || 0), 0)

  useEffect(() => { load() }, [load])

  const saveTiers = async () => {
    setTierBusy(true); setTierMsg('')
    const payload = tiers.map((t) => ({
      id: t.id,
      amount_fen: Math.round(parseFloat(amountInputs[t.id] || '0') * 100),
      prob: parseInt(probInputs[t.id] ?? String(t.prob ?? 0), 10) || 0,
      limit_count: t.limit_count,
    }))
    try {
      await api('/api/admin/redpackets/tiers', { method: 'PUT', body: { tiers: payload } })
      setTierMsg('保存成功，H5 端抽档立即按新配置生效')
      await load()
    } catch (e) { setTierMsg(e instanceof Error ? e.message : '保存失败') }
    finally { setTierBusy(false) }
  }

  const restoreDefaults = async () => {
    if (!window.confirm('确认恢复默认设置？\n将重置为：11.88元 概率40% 400个、12.88元 概率30% 300个、16.88元 概率20% 200个、18.88元 概率10% 100个')) return
    setTierBusy(true); setTierMsg('')
    try {
      const d = await api<{ msg?: string }>('/api/admin/redpackets/tiers/restore-defaults', { method: 'POST' })
      setTierMsg(d.msg || '已恢复默认档位配置')
      await load()
    } catch (e) { setTierMsg(e instanceof Error ? e.message : '恢复默认失败') }
    finally { setTierBusy(false) }
  }

  const recalibrate = async () => {
    if (!window.confirm('确认按现有红包记录校准各档库存？\n会重算各档「已发放 / 预占」计数。')) return
    setTierBusy(true); setTierMsg('')
    try {
      const d = await api<{ msg?: string }>('/api/admin/redpackets/tiers/recalibrate', { method: 'POST' })
      setTierMsg(d.msg || '已按现有红包记录校准各档库存')
      await load()
    } catch (e) { setTierMsg(e instanceof Error ? e.message : '校准失败') }
    finally { setTierBusy(false) }
  }

  const addTier = async () => {
    const amt = window.prompt('新增档位金额（元），例如 19.88：', '')
    if (amt === null) return
    const amount = parseFloat(amt)
    if (!amount || amount <= 0) { setTierMsg('金额必须大于 0'); return }
    const prb = window.prompt('抽中概率（%，整数 0-100），例如 10：', '0')
    if (prb === null) return
    const prob = parseInt(prb, 10)
    if (isNaN(prob) || prob < 0 || prob > 100) { setTierMsg('概率必须是 0-100 的整数'); return }
    const cnt = window.prompt('发放数量上限（个），例如 100：', '100')
    if (cnt === null) return
    const limit = parseInt(cnt, 10)
    if (isNaN(limit) || limit < 0) { setTierMsg('数量必须是非负整数'); return }
    setTierBusy(true); setTierMsg('')
    try {
      await api('/api/admin/redpackets/tiers', {
        method: 'POST',
        body: { amount_fen: Math.round(amount * 100), prob, limit_count: limit },
      })
      setTierMsg(`新增档位 ¥${amount.toFixed(2)} 成功`)
      await load()
    } catch (e) { setTierMsg(e instanceof Error ? e.message : '新增失败') }
    finally { setTierBusy(false) }
  }

  const deleteTier = async (t: TierRow) => {
    if (!window.confirm(`确认删除档位 ¥${(t.amount_fen / 100).toFixed(2)}？仅当该档位无发放/预占记录时可删除。`)) return
    setTierBusy(true); setTierMsg('')
    try {
      await api(`/api/admin/redpackets/tiers/${t.id}`, { method: 'DELETE' })
      setTierMsg('档位已删除')
      await load()
    } catch (e) { setTierMsg(e instanceof Error ? e.message : '删除失败') }
    finally { setTierBusy(false) }
  }

  return (
    <div className="adm-card adm-config-card">
      <div className="adm-config-head">
        <h3 style={{ marginBottom: 0 }}>红包档位配置</h3>
      </div>
      <p className="adm-config-desc">
        设置每档金额（元）、抽中概率（%）与发放数量上限（个）；H5 按概率抽取（与剩余数量无关），某档个数用完后不再抽中、其余档按各自概率比例自动分摊。各档概率之和必须等于 100%，保存后立即生效；上限不能小于已发放+预占。
      </p>
      <div className="adm-form-grid" style={{ gridTemplateColumns: '1fr' }}>
        {tiers.map((t, i) => (
          <div key={t.id} className="adm-field">
            <span className="adm-field__label">第 {i + 1} 档</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="number" min="0.01" step="0.01" className="adm-input" aria-label="金额"
                value={amountInputs[t.id] ?? (t.amount_fen / 100).toFixed(2)}
                onChange={(e) => setAmountInputs((v) => ({ ...v, [t.id]: e.target.value }))} />
              <span>元</span>
              <input type="number" min="0" max="100" step="1" className="adm-input" aria-label="概率(%)" style={{ width: 78 }}
                value={probInputs[t.id] ?? String(t.prob ?? 0)}
                onChange={(e) => setProbInputs((v) => ({ ...v, [t.id]: e.target.value }))} />
              <span>%</span>
              <input type="number" min={t.issued_count + t.reserved_count} step="1" className="adm-input" aria-label="数量上限"
                value={t.limit_count}
                onChange={(e) => setTiers((v) => v.map((x) => x.id === t.id
                  ? { ...x, limit_count: parseInt(e.target.value || '0', 10) || 0 } : x))} />
              <span>个</span>
              <button className="adm-btn adm-btn--danger adm-btn--sm" onClick={() => deleteTier(t)} disabled={tierBusy}
                title="仅当该档位无发放/预占记录时可删除">删除</button>
            </div>
          </div>
        ))}
      </div>
      <p className="adm-config-desc" style={{ marginTop: 4 }}>
        当前各档概率合计：<strong style={{ color: probTotal === 100 ? '#00a982' : '#d93025' }}>{probTotal}%</strong>（保存时必须等于 100%）
      </p>
      {tierMsg && <p className={(tierMsg.startsWith('保存成功') || tierMsg.startsWith('已恢复') || tierMsg.startsWith('已按')) ? 'adm-alert adm-alert--ok' : 'adm-alert adm-alert--err'}>{tierMsg}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="adm-btn" onClick={addTier} disabled={tierBusy}>新增档位</button>
        <button className="adm-btn" onClick={saveTiers} disabled={tierBusy}>{tierBusy ? '保存中…' : '保存档位配置'}</button>
        <button className="adm-btn adm-btn--ghost" onClick={restoreDefaults} disabled={tierBusy}>恢复默认设置</button>
        <button className="adm-btn adm-btn--ghost" onClick={recalibrate} disabled={tierBusy}>校准库存</button>
      </div>
    </div>
  )
}

/* ---------------- 数据清理（原系统设置菜单，现移到活动配置） ---------------- */
function DataCleanCard() {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [ok, setOk] = useState(false)

  const clearAll = async () => {
    if (!window.confirm('一键清理将清除所有数据，请确认是否执行操作？')) return
    setBusy(true); setMsg('')
    try {
      const d = await api<{ deleted: Record<string, number> }>('/api/admin/system/clear-data', { method: 'POST' })
      const n = d.deleted || {}
      setOk(true)
      setMsg(`清理完成：用户管理 ${n.users ?? 0} 条、登录记录 ${n.login_logs ?? 0} 条、游戏成绩 ${n.game_scores ?? 0} 条、红包记录 ${n.red_packets ?? 0} 条、接口日志 ${n.wx_api_logs ?? 0} 条`)
    } catch (e) {
      setOk(false)
      setMsg(e instanceof Error ? e.message : '清理失败')
    } finally { setBusy(false) }
  }

  return (
    <div className="adm-card">
      <h3 style={{ marginBottom: 6 }}>一键清理</h3>
      <p style={{ color: '#86909c', fontSize: 13, marginBottom: 12 }}>
        将清空以下模块的全部数据：<b>用户管理、登录记录、游戏成绩、红包记录、接口日志</b>。<br />
        管理员账号、活动时间配置、红包档位配置保留；全部红包记录清除后，各档「已发放 / 预占」计数同步归零。
      </p>
      <p className="adm-alert adm-alert--err">此操作不可恢复，请谨慎操作。</p>
      {msg && <p className={ok ? 'adm-alert adm-alert--ok' : 'adm-alert adm-alert--err'}>{msg}</p>}
      <button className="adm-btn adm-btn--danger" onClick={clearAll} disabled={busy}>{busy ? '清理中…' : '一键清理'}</button>
    </div>
  )
}
