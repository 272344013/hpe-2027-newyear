# 2027 HPE 新年线上活动（好运合合乐 + 现金红包）

结构照 health2026/hpe-fy26-challenge：docker-compose + postgres + backend(FastAPI) + frontend(Vite React TS)。

## 端口

| 服务 | 端口 | 说明 |
|---|---|---|
| frontend | 5300 | H5 活动页 `/hpe`，后台 `/admin` |
| backend | 8700 | FastAPI，`/api/*` |
| postgres | 5450 | hpe2027 库 |

## 功能现状

- **后台** `/admin`：首页（活动数据 + 一键日报）、用户管理（增删改 + 批量导入 xlsx/csv）、登录记录、游戏成绩（排行榜/明细）、红包记录、微信接口日志、活动时间配置、修改密码。
- **H5** `/hpe`：EID/邮箱登录 → 好运合合乐游戏（8 级合成，得分 2/4/8/16/32/64/128）→ 排行榜 → 领取红包。
- **红包模式**：`REDPACK_MODE=mock` 体验模式（不真实打款）；`real` 真实模式走微信**商家转账**（`REDPACK_PROVIDER=transfer`，红包样式，单笔 ≤200 元）。

## 启动

```cmd
copy .env.example .env && docker compose up -d --build
```

访问 `http://localhost:5300/hpe`（手机）和 `http://localhost:5300/admin`（后台）。

## 正式环境发布（GHCR 镜像）

- 私有仓库推送 → GitHub Actions 自动构建 `hpe-2027-newyear-backend/frontend` 镜像推到 GHCR。
- 服务器只放 `docker-compose.prod.yml` + `prod.env` + 证书，不上传源码。
- 正式域名 `https://hehele.newedm.cn`，前端容器端口 `7012`，宝塔 nginx 反代到 `127.0.0.1:7012`。
- 证书 `apiclient_cert.pem` + `apiclient_key.pem` 放服务器 `cert/` 目录（compose 挂载 `/app/cert`），**不进 git**。

## 红包 real 模式所需资料

1. 商户号 `REDPACK_MCH_ID`（当前 `1551393281`）
2. 商户号绑定的 AppID（当前 `wx7069377a6ffe18e1`）与 AppSecret
3. 商户 API 证书 `apiclient_cert.pem` + `apiclient_key.pem` → 项目 `cert/` 目录
4. 微信支付 IP 白名单（服务器公网出口 IP）
5. 商家转账场景 ID（当前 `1000`），运营账户充值
6. 公众号网页授权域名（当前测试 `newyear.newedm.cn`，正式 `hehele.newedm.cn`），用于拿 openid

发放链路：后端调微信商家转账 `/v3/fund-app/mch-transfer/transfer-bills` → 用户微信收到红包 → 领取 → 入零钱。

## 微信授权

H5 通过公众号网页授权拿 openid，后端用 code 换 openid 后发红包。需要服务号已完成微信认证并配置网页授权域名；回调地址 `test: http://newyear.newedm.cn/hpe` / `正式: https://hehele.newedm.cn/hpe`。
