import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { makeApi } from '../shared/api'
import regions from './regions.json'
import './h5.css'

type Region = { code: string; name: string; children?: Region[] }
const REGIONS = regions as Region[]

const TOKEN_KEY = 'hpe2027_h5_token'
const USER_KEY = 'hpe2027_h5_user'

const h5Store = {
  get: () => localStorage.getItem(TOKEN_KEY) ?? '',
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

type UserInfo = {
  id: number; eid: string; email: string; nickname: string; name: string; phone: string
  province: string; city: string; district: string; address: string; dept: string; openid: string
}
type RedpackStatus = {
  claimed: boolean; status: string; amount_fen: number; mode: string; claimed_at: string
  provider?: string; package_info?: string; mch_id?: string; appid?: string
  enabled?: boolean; redpack_phase?: 'before' | 'ongoing' | 'ended'
  redpack_times?: { start: string; end: string }
  rank?: number | null; physical_gift?: boolean; rank_limit?: number
}
type ActivityStatus = {
  server_time: string
  activity: 'before' | 'ongoing' | 'ended'
  game: 'before' | 'ongoing' | 'ended'
  redpack: 'before' | 'ongoing' | 'ended'
  times: Record<string, string>
}
type RuleSection = { title: string; lines: string[] }
type RulePage = { title: string; sections: RuleSection[] }
type RulesData = Record<'R01' | 'R02' | 'S01' | 'S02' | 'S03', RulePage>

type View = 'home' | 'game' | 'rank' | 'profile' | 'redpack' | 'rules' | 'share'
type DevFlags = { failScore: boolean; failPoster: boolean }
const initialDev: DevFlags = { failScore: false, failPoster: false }
const isDevMode = () => new URLSearchParams(window.location.search).get('dev') === '1'
const isDesignView = (v: View) => v === 'game' || v === 'rank' || v === 'rules' || v === 'share'

function openTransferPage(pkg: string, mchId: string, appid: string, done: (cancelled: boolean) => void) {
  const w = window as unknown as Record<string, unknown>
  const invoke = (w.WeixinJSBridge as { invoke?: (...a: unknown[]) => void } | undefined)?.invoke
  if (!invoke) { done(false); return false }
  invoke('requestMerchantTransfer', { mchId, appId: appid, package: pkg }, (res: { err_msg?: string }) => {
    done(res?.err_msg === 'requestMerchantTransfer:cancel')
  })
  return true
}

export default function H5App() {
  const [user, setUser] = useState<UserInfo | null>(() => {
    try { return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') } catch { return null }
  })
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    if (!h5Store.get()) { setChecked(true); return }
    const api = makeApi(h5Store, () => setUser(null))
    api<UserInfo>('/api/h5/me')
      .then((u) => { localStorage.setItem(USER_KEY, JSON.stringify(u)); setUser(u) })
      .catch(() => { localStorage.removeItem(USER_KEY); setUser(null) })
      .finally(() => setChecked(true))
  }, [])

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('code')
    if (!code || !h5Store.get()) return
    const api = makeApi(h5Store, () => setUser(null))
    api<{ openid: string }>('/api/h5/wechat/exchange', { method: 'POST', body: { code } })
      .then((d) => {
        const u = { ...JSON.parse(localStorage.getItem(USER_KEY) ?? '{}'), openid: d.openid }
        localStorage.setItem(USER_KEY, JSON.stringify(u))
        setUser(u as UserInfo)
      })
      .catch(() => {})
      .finally(() => window.history.replaceState({}, '', '/hpe'))
  }, [])

  if (!checked) return <div className="h5-loading">加载中…</div>
  if (!user) return <H5Login onLogin={(u) => {
    try { sessionStorage.removeItem('hpe2027_wxauth_tried') } catch {}
    setUser(u)
  }} />
  return <H5Home user={user}
    onUserUpdate={(u) => { localStorage.setItem(USER_KEY, JSON.stringify(u)); setUser(u) }}
    onLogout={() => { h5Store.clear(); localStorage.removeItem(USER_KEY); setUser(null) }} />
}

function H5Login({ onLogin }: { onLogin: (u: UserInfo) => void }) {
  const [eid, setEid] = useState('')
  const [email, setEmail] = useState('')
  const [nickname, setNickname] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try {
      const api = makeApi(h5Store, () => {})
      const data = await api<{ token: string; user: UserInfo }>('/api/h5/login', {
        method: 'POST', body: { eid, email, nickname },
      })
      localStorage.setItem(TOKEN_KEY, data.token)
      localStorage.setItem(USER_KEY, JSON.stringify(data.user))
      onLogin(data.user)
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : '登录失败')
    } finally { setBusy(false) }
  }

  return (
    <div className="h5-scope h5-wrap h5-login">
      <div className="h5-banner">
        <img className="h5-banner-title" src="/wechat/images/title.png" alt="好运合合乐" />
        <img className="h5-banner-subtitle" src="/wechat/images/subtitle.png" alt="合出新年好彩头" />
      </div>
      <form className="h5-card" onSubmit={submit}>
        <h3>登录</h3>
        <p className="h5-tip">使用名单中的 EID + 邮箱 登录</p>
        <input placeholder="EID" value={eid} onChange={(e) => setEid(e.target.value)} />
        <input placeholder="邮箱" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="昵称" value={nickname} onChange={(e) => setNickname(e.target.value)} />
        {err && <p className="h5-err">{err}</p>}
        <button className="h5-btn" disabled={busy || !eid || !email || !nickname.trim()}>
          {busy ? '登录中…' : '进入活动'}
        </button>
      </form>
    </div>
  )
}

const VIEW_KEY = 'hpe2027_h5_view'

function H5Home({ user, onLogout, onUserUpdate }: {
  user: UserInfo; onLogout: () => void; onUserUpdate: (u: UserInfo) => void
}) {
  const [view, setView] = useState<View>(() => {
    try { return (sessionStorage.getItem(VIEW_KEY) as View) || 'home' } catch { return 'home' }
  })
  const [activity, setActivity] = useState<ActivityStatus | null>(null)
  const [rules, setRules] = useState<RulesData | null>(null)
  const [ruleModal, setRuleModal] = useState<'S01' | 'S02' | null>(null)
  const [dev, setDev] = useState<DevFlags>(initialDev)

  useEffect(() => {
    const api = makeApi(h5Store, () => {})
    api<RulesData>('/api/h5/rules').then(setRules).catch(() => {})
  }, [])

  // 每次回到首页都重拉游戏时间，避免中途改时间后入口状态过期
  useEffect(() => {
    if (view !== 'home') return
    const api = makeApi(h5Store, () => {})
    api<ActivityStatus>('/api/h5/game/status').then(setActivity).catch(() => {})
  }, [view])

  // 记住当前视图，刷新后回到原页面（游戏中刷新则由 iframe 恢复为暂停态）
  useEffect(() => {
    try { sessionStorage.setItem(VIEW_KEY, view) } catch { /* ignore */ }
  }, [view])

  const gameEnded = activity?.game === 'ended'
  const MODULES: { key: View; icon: string; label: string; desc: string; disabled?: boolean }[] = [
    { key: 'game', icon: '/wechat/images/object-l9.png', label: gameEnded ? '活动已结束' : '进入游戏', desc: gameEnded ? '游戏入口已关闭，其他功能仍可使用' : '好运合合乐，合成小羊拿高分', disabled: gameEnded },
    { key: 'rank', icon: '/wechat/images/icon-rank.png', label: '好运排行榜', desc: '看看谁是最强合成达人' },
    { key: 'profile', icon: '/h5-custom/icon-profile.svg', label: '收件信息', desc: '完善资料，方便活动联系' },
    { key: 'redpack', icon: '/wechat/images/token-l2.png', label: '领取红包', desc: '好运奖励，点击领取' },
    { key: 'rules', icon: '/wechat/images/icon-help.png', label: '详细规则', desc: '活动时间、玩法与奖励说明' },
  ]

  const back = () => setView('home')
  const startWxAuth = async () => {
    try { sessionStorage.setItem('hpe2027_wxauth_tried', '1') } catch {}
    const api = makeApi(h5Store, () => {})
    const d = await api<{ url: string }>('/api/h5/wechat/authorize-url')
    window.location.href = d.url
  }

  // 首次登录未绑定微信：微信内自动跳静默授权（snsapi_base），无需手动点击
  useEffect(() => {
    if (user.openid) return
    if (new URLSearchParams(window.location.search).get('code')) return
    if (!/MicroMessenger/i.test(navigator.userAgent)) return
    try {
      if (sessionStorage.getItem('hpe2027_wxauth_tried') === '1') return
      sessionStorage.setItem('hpe2027_wxauth_tried', '1')
    } catch { return }
    const api = makeApi(h5Store, () => {})
    api<{ url: string }>('/api/h5/wechat/authorize-url')
      .then((d) => { window.location.href = d.url })
      .catch(() => {})
  }, [user.openid])

  // 游戏 / 排行榜 / 规则页：完全使用 wechat 设计版（iframe 隔离样式）
  if (isDesignView(view)) {
    return <DesignGameView view={view} dev={dev} onDevChange={setDev} onHome={back} />
  }

  const inHome = view === 'home'
  return (
    <div className="h5-scope h5-wrap">
      {inHome ? (
        <header className="h5-header">
          <span className="h5-hello">Hi，{user.nickname || user.name || '用户'}</span>
          {isDevMode() && <button className="h5-logout" onClick={onLogout}>退出</button>}
        </header>
      ) : (
        <div className="h5-design-home" role="button" aria-label="返回首页" onClick={back}>
          <img className="h5-design-home__base" src="/wechat/images/button-cream.png" alt="" />
          <img className="h5-design-home__icon" src="/wechat/images/icon-home.png" alt="" />
          <span className="h5-design-home__text">返回首页</span>
        </div>
      )}
      {!user.openid && <button className="h5-btn wx-auth" onClick={startWxAuth}>绑定微信</button>}

      {inHome ? <HomePanel user={user} modules={MODULES} onEnter={setView} /> : (
        <>
          {view === 'profile' && <ProfilePanel user={user} onUserUpdate={onUserUpdate} onRules={() => setRuleModal('S02')} />}
          {view === 'redpack' && <RedpackPanel onRules={() => setRuleModal('S01')} />}
        </>
      )}
      {ruleModal && <RuleModal rules={rules} kind={ruleModal} onClose={() => setRuleModal(null)} />}
      {isDevMode() && <DevPanel dev={dev} onChange={setDev} />}
    </div>
  )
}

/* 开发测试面板：URL 带 ?dev=1 才显示，开关同步到设计版游戏 */
function DevPanel({ dev, onChange }: { dev: DevFlags; onChange: (d: DevFlags) => void }) {
  return (
    <div className="dev-panel">
      <b>开发测试</b>
      <label><input type="checkbox" checked={dev.failScore} onChange={(e) => onChange({ ...dev, failScore: e.target.checked })} />
        模拟提交失败（B06）</label>
      <label><input type="checkbox" checked={dev.failPoster} onChange={(e) => onChange({ ...dev, failPoster: e.target.checked })} />
        模拟海报失败（C05）</label>
    </div>
  )
}

function DesignGameView({ view, dev, onDevChange, onHome }: {
  view: View; dev: DevFlags; onDevChange: (d: DevFlags) => void; onHome: () => void
}) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const page = view === 'rank' ? 'C02' : view === 'rules' ? 'S03-1' : view === 'share' ? 'C03' : 'B01'

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return
      const d = e.data as { type?: string } | null
      if (d?.type === 'hpe2027:ready') setReady(true)
      if (d?.type === 'hpe2027:home') onHome()
      if (d?.type === 'hpe2027:auth-expired') {
        h5Store.clear(); localStorage.removeItem(USER_KEY); onHome()
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [onHome])

  useEffect(() => {
    if (!ready) return
    frameRef.current?.contentWindow?.postMessage({ type: 'hpe2027:navigate', page, dev, rulesFrom: view === 'rules' ? 'home' : undefined }, window.location.origin)
  }, [ready, page, dev])

  return (
    <div className="design-game-frame">
      <iframe ref={frameRef} className="design-game-iframe" src="/wechat/index.html" title="好运合合乐" />
      {isDevMode() && <DevPanel dev={dev} onChange={onDevChange} />}
    </div>
  )
}

function HomePanel({ user, modules, onEnter }: {
  user: UserInfo
  modules: { key: View; icon: string; label: string; desc: string; disabled?: boolean }[]
  onEnter: (v: View) => void
}) {
  return (
    <div className="home-panel">
      <div className="home-hero">
        <img className="home-hero__title" src="/wechat/images/title.png" alt="好运合合乐" />
        <img className="home-hero__subtitle" src="/wechat/images/subtitle.png" alt="合出新年好彩头" />
        <p>嗨，{user.nickname || user.name || '朋友'}！新的一年，一起合成小羊、赢好运红包吧～</p>
      </div>
      <div className="home-modules">
        {modules.map((m) => (
          <button key={m.key} className={`home-card${m.disabled ? ' is-disabled' : ''}`} disabled={m.disabled} onClick={() => onEnter(m.key)}>
            <img className="home-card__icon" src={m.icon} alt="" />
            <span className="home-card__text"><b>{m.label}</b><small>{m.desc}</small></span>
            <span className="home-card__arrow">›</span>
          </button>
        ))}
      </div>
      <p className="home-foot">活动时间以详细规则为准 · 祝你好运</p>
    </div>
  )
}

type ProfileForm = {
  name: string; phone: string
  province: string; city: string; district: string; address: string
}

function ProfilePanel({ user, onUserUpdate, onRules }: {
  user: UserInfo; onUserUpdate: (u: UserInfo) => void; onRules: () => void
}) {
  const [form, setForm] = useState<ProfileForm>({
    name: user.name, phone: user.phone,
    province: user.province, city: user.city, district: user.district, address: user.address,
  })
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const cities = useMemo(() => REGIONS.find((p) => p.name === form.province)?.children ?? [], [form.province])
  const districts = useMemo(() => cities.find((c) => c.name === form.city)?.children ?? [], [cities, form.city])
  const set = (k: keyof ProfileForm, v: string) => setForm((f) => ({ ...f, [k]: v }))

  const save = async () => {
    const labels: [keyof ProfileForm, string][] = [
      ['name', '姓名'], ['phone', '手机号'], ['province', '省份'],
      ['city', '城市'], ['district', '区县'], ['address', '详细地址'],
    ]
    for (const [k, label] of labels) {
      if (!form[k].trim()) { setMsg(`请填写${label}`); return }
    }
    if (!/^1[3-9]\d{9}$/.test(form.phone.trim())) { setMsg('手机号格式不正确（应为 11 位数字）'); return }
    setBusy(true); setMsg('')
    try {
      const updated = await makeApi(h5Store, () => window.location.reload())<UserInfo>(
        '/api/h5/profile', { method: 'PUT', body: form },
      )
      onUserUpdate(updated); setMsg('✅ 收件信息已保存')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '保存失败')
    } finally { setBusy(false) }
  }

  return (
    <div className="profile-panel">
      <div className="profile-card">
        <p className="profile-tip">请填写以下信息，方便活动联系与奖励发放（均为必填）。</p>
        <label className="profile-field"><span>姓名</span>
          <input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="真实姓名" /></label>
        <label className="profile-field"><span>手机号</span>
          <input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="手机号" /></label>
        <div className="profile-region">
          <label className="profile-field"><span>省份</span>
            <select value={form.province} onChange={(e) => setForm((f) => ({ ...f, province: e.target.value, city: '', district: '' }))}>
              <option value="">请选择省份</option>
              {REGIONS.map((p) => <option key={p.code} value={p.name}>{p.name}</option>)}
            </select></label>
          <label className="profile-field"><span>城市</span>
            <select value={form.city} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value, district: '' }))} disabled={!form.province}>
              <option value="">请选择城市</option>
              {cities.map((c) => <option key={c.code} value={c.name}>{c.name}</option>)}
            </select></label>
          <label className="profile-field"><span>区县</span>
            <select value={form.district} onChange={(e) => set('district', e.target.value)} disabled={!form.city}>
              <option value="">请选择区县</option>
              {districts.map((d) => <option key={d.code} value={d.name}>{d.name}</option>)}
            </select></label>
        </div>
        <label className="profile-field"><span>详细地址</span>
          <input value={form.address} onChange={(e) => set('address', e.target.value)} placeholder="街道、门牌号等详细地址" /></label>
        {msg && <p className="profile-msg">{msg}</p>}
        <button className="h5-btn profile-save" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存信息'}</button>
        <button className="h5-btn game-btn-ghost" onClick={onRules}>填写须知</button>
      </div>
    </div>
  )
}

function RuleModal({ rules, kind, onClose }: {
  rules: RulesData | null; kind: 'S01' | 'S02'; onClose: () => void
}) {
  const page = rules?.[kind]
  return (
    <div className="game-mask">
      <div className="page-card help-card">
        <div className="result-head"><b>HPE</b><span>2027 新年活动</span></div>
        <h2 className="share-title">{page?.title ?? '活动规则'}</h2>
        <div className="rule-body">
          {page?.sections.map((s, i) => (
            <div className="help-block" key={i}>
              <h4>{s.title}</h4>
              {s.lines.map((line, j) => <p key={j}>{line}</p>)}
            </div>
          ))}
          {!page && <p className="rank-sub">规则加载中或暂不可用</p>}
        </div>
        <button className="h5-btn result-btn green" onClick={onClose}>知道了，返回</button>
      </div>
    </div>
  )
}

function RedpackPanel({ onRules }: { onRules: () => void }) {
  const [st, setSt] = useState<RedpackStatus | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    makeApi(h5Store, () => window.location.reload())<RedpackStatus>('/api/h5/redpacket/status')
      .then(setSt)
      .catch((e) => setMsg(e instanceof Error ? e.message : '加载失败'))
  }, [])

  useEffect(() => { load() }, [load])

  const claim = async () => {
    setBusy(true); setMsg('')
    try {
      const r = await makeApi(h5Store, () => window.location.reload())<{
        amount_fen: number; mode: string; provider?: string
        package_info?: string; mch_id?: string; appid?: string
      }>('/api/h5/redpacket/claim', { method: 'POST' })

      if (r.mode === 'mock') {
        setMsg(`✅ 体验模式：¥${(r.amount_fen / 100).toFixed(2)} 领取成功（未真实打款）`)
        load(); return
      }
      if (r.provider === 'transfer' && r.package_info) {
        setMsg('🧧 请在微信弹窗中确认收款，钱将入零钱')
        const ok = openTransferPage(r.package_info, r.mch_id ?? '', r.appid ?? '', (cancelled) => {
          if (cancelled) setMsg('已关闭收款页，可点下方按钮重新打开')
          setTimeout(load, 1500)
        })
        if (!ok) setMsg('请在微信内打开本页面领取红包')
      } else {
        setMsg(`🧧 ¥${(r.amount_fen / 100).toFixed(2)} 已发放，请查看微信「服务通知」领取入零钱`)
      }
      load()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '领取失败')
    } finally { setBusy(false) }
  }

  if (!st) return <div className="h5-loading">{msg || '加载中…'}</div>

  return (
    <div className="redpack-panel">
      <div className="redpack-card">
        <div className="redpack-face">🧧</div>
        <div className="redpack-amount">¥{(st.amount_fen / 100).toFixed(2)}</div>
        <p className="redpack-tip">
          {st.redpack_phase === 'before'
            ? `${st.redpack_times?.start ?? ''} 开放领取，敬请期待`
            : st.redpack_phase === 'ended'
              ? '本次红包领取已结束'
              : st.claimed
                ? (st.status === 'received' ? '🧧 已领取，钱已入微信零钱'
                  : st.status === 'succeeded' ? '已发放，请在微信中确认收款入零钱'
                    : st.status === 'pending' ? '发放处理中，请稍后刷新查看'
                      : st.status === 'refunded' ? '红包已退回（24小时未领取），请联系管理员'
                        : '发放失败，请联系管理员')
                : st.physical_gift
                  ? `您在好运排行榜第 ${st.rank} 名，属于第 1–${st.rank_limit ?? 30} 名（含第 ${st.rank_limit ?? 30} 名）实物奖品获得者，请完善个人信息以便活动联系与奖励发放；红包仅面向第 ${(st.rank_limit ?? 30) + 1} 名及以后的员工`
                  : '感谢参与，新年红包等你来领！'}
        </p>
        {st.redpack_phase === 'ongoing' && !st.claimed && (
          <button className="h5-btn redpack-btn" onClick={claim} disabled={busy || !!st.physical_gift}>
            {st.physical_gift ? `前 ${st.rank_limit ?? 30} 名领取实物奖品` : busy ? '发放中…' : '领取红包'}
          </button>
        )}
        {st.claimed && st.status === 'succeeded' && st.package_info && (
          <button className="h5-btn redpack-btn" onClick={() => {
            const ok = openTransferPage(st.package_info ?? '', st.mch_id ?? '', st.appid ?? '', (cancelled) => {
              if (cancelled) setMsg('已关闭收款页，可再次点击重新打开')
              setTimeout(load, 1500)
            })
            if (!ok) setMsg('请在微信内打开本页面领取红包')
          }}>重新打开收款页</button>
        )}
        {st.claimed && st.claimed_at && <p className="redpack-time">领取时间：{st.claimed_at}</p>}
        {msg && <p className="redpack-msg">{msg}</p>}
        {st.mode === 'mock' && <p className="redpack-mode">当前为体验模式（mock），不会真实打款</p>}
        <button className="h5-btn game-btn-ghost redpack-rules-btn" onClick={onRules}>领取规则</button>
      </div>
    </div>
  )
}
