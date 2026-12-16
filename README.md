# 2027 HPE 新年线上活动（合成大西瓜 + 现金红包）

结构照 health2026/hpe-fy26-challenge：docker-compose + postgres + backend(FastAPI) + frontend(Vite React TS)。

## 端口（避开已有项目）

| 服务 | 端口 | 说明 |
|---|---|---|
| frontend | 5300 | H5 活动页 `/hpe`，后台 `/admin` |
| backend | 8130 | FastAPI，`/api/*` |
| postgres | 5450 | hpe2027 库 |

## 功能现状

- **后台** `/admin`（admin/admin123，登录后改密码）：用户管理（增删改+批量导入 xlsx/csv）、游戏成绩（排行榜/明细）、红包记录、改密码。
- **H5** `/hpe`：姓名+手机号登录 → 合成大西瓜游戏（纯 Canvas 自写物理，零依赖）→ 排行榜（姓名脱敏）→ 领取红包（每人限 1 次）。
- **红包模式**：`REDPACK_MODE=mock` 体验模式（不真实打款）；`real` 真实模式调微信商户现金红包 API。

## 启动

```cmd
copy .env.example .env && docker compose up -d --build
```

访问 `http://localhost:5300/hpe`（手机）和 `http://localhost:5300/admin`（后台）。

## 红包 real 模式所需资料（对接时找客户要）

1. 商户号 mch_id（HPE 公司的服务号商户）
2. 商户 API 密钥（v2 32 位）
3. 商户号绑定的 AppID（服务号 appid）
4. 商户证书 `apiclient_cert.p12` → 放到项目 `cert/` 目录
5. 服务器公网 IP（配置 REDPACK_CLIENT_IP，同时微信商户平台需加白）

发放链路（对应客户 PDF）：后端调 `sendredpack` 打款 → 用户微信「服务通知」收到红包 → 点开封面 → 领取 → 入零钱。

> 注意：微信现金红包要求 HTTPS 域名回调/白名单，上线前需确认服务器域名与商户平台配置。

## 微信授权（后续）

当前 H5 登录是 姓名+手机号（名单后台导入）。微信授权版需要：服务号 appid/secret、网页授权域名配置；`users.openid` 字段已预留，授权后回填，红包 real 模式依赖 openid。
