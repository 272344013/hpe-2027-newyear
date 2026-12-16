/** 好运合合乐游戏引擎（合成小羊，纯 Canvas + 自写 2D 物理零依赖）。
 *
 * 玩法：点击/拖动瞄准 → 松手掉落元素；两个相同元素相撞合成更大的元素（草→羊成长链）；
 * 越大的元素得分越高；堆过警戒线游戏结束，提交分数到后端。
 */
export type GameCallbacks = {
  onScore: (score: number) => void
  onGameOver: (score: number) => void
}

type Fruit = {
  x: number; y: number      // 中心
  vx: number; vy: number
  r: number
  level: number
  settled: boolean          // 已稳定（用于游戏结束判定）
  dropTime: number          // 掉落时刻(s)
}

const W = 375
const H = 600
const WALL = 10
const DANGER_Y = 110       // 警戒线
const SPAWN_Y = 62

// 11 级小羊链：小羊羔 → 羊神；颜色梯度拉开 + 高等级叠加皇冠/光环装饰便于区分
const FRUITS = [
  { r: 14,  color: '#ffffff', emoji: '🐑', name: '小羊羔', gain: 1 },
  { r: 20,  color: '#ffec99', emoji: '🐑', name: '小肥羊', gain: 2 },
  { r: 27,  color: '#ffd76b', emoji: '🐐', name: '小山羊', gain: 4 },
  { r: 34,  color: '#ffb84d', emoji: '🐐', name: '壮山羊', gain: 7 },
  { r: 42,  color: '#ff9c3d', emoji: '🐏', name: '大绵羊', gain: 11 },
  { r: 51,  color: '#ff8442', emoji: '🐏', name: '卷毛羊', gain: 16 },
  { r: 61,  color: '#ff6b45', emoji: '🦙', name: '羊驼',   gain: 22 },
  { r: 72,  color: '#f5533f', emoji: '🦙', name: '大羊驼', gain: 30 },
  { r: 84,  color: '#e03a44', emoji: '🐑', name: '金羊',   gain: 40 },
  { r: 97,  color: '#c42a50', emoji: '🐏', name: '羊王',   gain: 55 },
  { r: 112, color: '#a31f5e', emoji: '🐑', name: '羊神',   gain: 80 },
]

const GRAVITY = 1500        // px/s²
const RESTITUTION = 0.18
const AIR = 0.998
const MAX_LEVEL = FRUITS.length - 1

function pickSpawnLevel(): number {
  const r = Math.random()
  if (r < 0.42) return 0
  if (r < 0.72) return 1
  if (r < 0.9) return 2
  return 3
}

export class WatermelonGame {
  private ctx: CanvasRenderingContext2D
  private fruits: Fruit[] = []
  private current: { level: number; x: number } = { level: 0, x: W / 2 }
  private nextLevel = pickSpawnLevel()
  private score = 0
  private over = false
  private lastT = 0
  private raf = 0
  private cb: GameCallbacks
  private aimX = W / 2
  private running = true
  private paused = false           // 暂停中：物理停推进、不接受投放，画面保持静止
  private maxLevel = 0             // 本局最高合成等级（0 基，展示时 +1）
  private combo = 0                // 当前连击（2 秒内连续合成）
  private maxCombo = 0             // 本局最大连击
  private lastMergeAt = 0

  constructor(private canvas: HTMLCanvasElement, cb: GameCallbacks) {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas 2d 不可用')
    this.ctx = ctx
    this.cb = cb
    this.current.level = pickSpawnLevel()
    this.maxLevel = this.current.level
    this.bindInput()
    this.loop(performance.now())
    this.raf = requestAnimationFrame(this.loop)
  }

  destroy() {
    this.running = false
    cancelAnimationFrame(this.raf)
    this.unbindInput()
  }

  /** 暂停：停止物理推进，画面定格在当前状态 */
  pause() { this.paused = true }

  /** 继续：恢复物理推进 */
  resume() { this.paused = false; this.lastT = performance.now() }

  getScore() { return this.score }

  /** 本局最高合成等级（1 基：小羊羔=1 级） */
  getMaxLevel() { return this.maxLevel + 1 }

  /** 本局最大连击（2 秒内连续合成的次数） */
  getMaxCombo() { return this.maxCombo }

  /** 手动结束本局：定格画面、停掉输入，不再触发 onGameOver */
  finish() { this.over = true }

  private resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const cssW = this.canvas.clientWidth || W
    const cssH = cssW * (H / W)
    this.canvas.style.height = `${cssH}px`
    this.canvas.width = W * dpr
    this.canvas.height = H * dpr
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  private toGameX(clientX: number): number {
    const rect = this.canvas.getBoundingClientRect()
    return (clientX - rect.left) * (W / rect.width)
  }

  private onMove = (e: PointerEvent) => {
    if (this.over || this.paused) return
    this.aimX = Math.max(WALL + FRUITS[this.current.level].r,
      Math.min(W - WALL - FRUITS[this.current.level].r, this.toGameX(e.clientX)))
    this.current.x = this.aimX
  }

  private onUp = (e: PointerEvent) => {
    if (this.over || this.paused) return
    this.onMove(e)
    const level = this.current.level
    const r = FRUITS[level].r
    this.fruits.push({
      x: this.current.x, y: SPAWN_Y, vx: 0, vy: 0,
      r, level, settled: false, dropTime: performance.now() / 1000,
    })
    this.maxLevel = Math.max(this.maxLevel, level)
    this.current = { level: this.nextLevel, x: this.current.x }
    this.nextLevel = pickSpawnLevel()
    this.cb.onScore(this.score)
  }

  private bindInput() {
    this.canvas.addEventListener('pointermove', this.onMove)
    this.canvas.addEventListener('pointerup', this.onUp)
  }

  private unbindInput() {
    this.canvas.removeEventListener('pointermove', this.onMove)
    this.canvas.removeEventListener('pointerup', this.onUp)
  }

  private mergeFruit(a: Fruit, b: Fruit) {
    const idx = this.fruits.indexOf(a)
    const idx2 = this.fruits.indexOf(b)
    if (idx < 0 || idx2 < 0) return
    this.fruits.splice(Math.max(idx, idx2), 1)
    this.fruits.splice(Math.min(idx, idx2), 1)
    // 连击统计：2 秒内连续合成 +1，否则重新从 1 计
    const now = performance.now() / 1000
    this.combo = now - this.lastMergeAt <= 2 ? this.combo + 1 : 1
    this.lastMergeAt = now
    if (this.combo > this.maxCombo) this.maxCombo = this.combo
    if (a.level >= MAX_LEVEL) {
      this.maxLevel = Math.max(this.maxLevel, MAX_LEVEL)
      this.score += FRUITS[MAX_LEVEL].gain * 3   // 合成最终羊神额外奖励
    } else {
      const level = a.level + 1
      this.fruits.push({
        x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
        vx: (a.vx + b.vx) / 2, vy: (a.vy + b.vy) / 2,
        r: FRUITS[level].r, level, settled: false,
        dropTime: performance.now() / 1000,
      })
      this.maxLevel = Math.max(this.maxLevel, level)
      this.score += FRUITS[level].gain
    }
    this.cb.onScore(this.score)
  }

  private step(dt: number) {
    const now = performance.now() / 1000
    for (const f of this.fruits) {
      f.vy += GRAVITY * dt
      f.vx *= AIR
      f.x += f.vx * dt
      f.y += f.vy * dt
      // 墙壁
      if (f.x - f.r < WALL) { f.x = WALL + f.r; f.vx = -f.vx * RESTITUTION }
      if (f.x + f.r > W - WALL) { f.x = W - WALL - f.r; f.vx = -f.vx * RESTITUTION }
      if (f.y + f.r > H) { f.y = H - f.r; f.vy = -f.vy * RESTITUTION; f.vx *= 0.9 }
    }

    // 圆-圆碰撞
    for (let i = 0; i < this.fruits.length; i++) {
      for (let j = i + 1; j < this.fruits.length; j++) {
        const a = this.fruits[i], b = this.fruits[j]
        const dx = b.x - a.x, dy = b.y - a.y
        const dist = Math.hypot(dx, dy)
        const min = a.r + b.r
        if (dist >= min || dist === 0) continue
        // 同级合成
        if (a.level === b.level && a.level <= MAX_LEVEL) {
          this.mergeFruit(a, b)
          return   // 本帧合并后重开，避免遍历中数组变化
        }
        // 分离 + 冲量
        const nx = dx / dist, ny = dy / dist
        const overlap = min - dist
        const ma = a.r * a.r, mb = b.r * b.r
        const total = ma + mb
        a.x -= nx * overlap * (mb / total)
        a.y -= ny * overlap * (mb / total)
        b.x += nx * overlap * (ma / total)
        b.y += ny * overlap * (ma / total)
        const rvx = b.vx - a.vx, rvy = b.vy - a.vy
        const velN = rvx * nx + rvy * ny
        if (velN > 0) continue
        const impulse = -(1 + RESTITUTION) * velN / (1 / ma + 1 / mb)
        a.vx -= (impulse / ma) * nx
        a.vy -= (impulse / ma) * ny
        b.vx += (impulse / mb) * nx
        b.vy += (impulse / mb) * ny
        // 摩擦
        a.vx *= 0.98; b.vx *= 0.98
      }
    }

    // 稳定标记 & 游戏结束判定
    for (const f of this.fruits) {
      const speed = Math.hypot(f.vx, f.vy)
      if (speed < 30 && f.vy >= -1) f.settled = true
      if (f.settled && f.y - f.r < DANGER_Y && now - f.dropTime > 1.5) {
        this.over = true
        this.cb.onGameOver(this.score)
        return
      }
    }
    if (this.fruits.some((f) => f.settled)) {
      // 有稳定元素时允许更快结束
    }
  }

  private draw() {
    const ctx = this.ctx
    // 背景
    ctx.fillStyle = '#fdeedc'
    ctx.fillRect(0, 0, W, H)
    // 警戒线
    ctx.strokeStyle = this.over ? '#e74c3c' : 'rgba(231,76,60,.5)'
    ctx.setLineDash([6, 6])
    ctx.beginPath()
    ctx.moveTo(WALL, DANGER_Y)
    ctx.lineTo(W - WALL, DANGER_Y)
    ctx.stroke()
    ctx.setLineDash([])

    // 掉落预览
    if (!this.over) {
      const cur = FRUITS[this.current.level]
      ctx.beginPath()
      ctx.arc(this.current.x, SPAWN_Y, cur.r, 0, Math.PI * 2)
      ctx.fillStyle = cur.color
      ctx.fill()
      this.drawDeco(this.current.level, this.current.x, SPAWN_Y, cur.r, cur.emoji)
      // 瞄准线
      ctx.strokeStyle = 'rgba(0,0,0,.15)'
      ctx.beginPath()
      ctx.moveTo(this.current.x, SPAWN_Y + cur.r)
      ctx.lineTo(this.current.x, H)
      ctx.stroke()
    }

    // 元素
    for (const f of this.fruits) {
      const info = FRUITS[f.level]
      ctx.beginPath()
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
      ctx.fillStyle = info.color
      ctx.fill()
      this.drawDeco(f.level, f.x, f.y, f.r, info.emoji)
    }

    // 结束遮罩
    if (this.over) {
      ctx.fillStyle = 'rgba(0,0,0,.55)'
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = '#fff'
      ctx.font = '26px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('游戏结束', W / 2, H / 2 - 24)
      ctx.font = '20px sans-serif'
      ctx.fillText(`本局得分：${this.score}`, W / 2, H / 2 + 14)
    }
  }

  /** 画一个元素：主体 emoji + 高等级装饰（3级起戴皇冠，9级起加光环），不同级别一眼可辨 */
  private drawDeco(level: number, x: number, y: number, r: number, emoji: string) {
    const ctx = this.ctx
    // 描边增强轮廓区分
    ctx.strokeStyle = 'rgba(0,0,0,.18)'
    ctx.lineWidth = 1.5
    ctx.stroke()
    // 主体 emoji
    ctx.font = `${r}px serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(emoji, x, y + 1)
    // 光环（9级起）
    if (level >= 9) {
      ctx.font = `${r * 0.7}px serif`
      ctx.fillText('✨', x - r * 0.75, y - r * 0.75)
      ctx.fillText('✨', x + r * 0.75, y - r * 0.75)
    }
    // 皇冠（3级起）
    if (level >= 3) {
      ctx.font = `${Math.max(11, r * 0.5)}px serif`
      ctx.fillText('👑', x, y - r * 0.82)
    }
  }

  private loop = (t: number) => {
    if (!this.running) return
    const dt = Math.min((t - this.lastT) / 1000, 0.05)
    this.lastT = t
    if (!this.over && !this.paused) {
      // 多次小步进，提高碰撞稳定性
      const steps = 3
      for (let s = 0; s < steps && !this.over; s++) this.step(dt / steps)
    }
    this.resizeCanvas()
    this.draw()
    this.raf = requestAnimationFrame(this.loop)
  }
}
