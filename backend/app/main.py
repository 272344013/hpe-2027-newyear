"""FastAPI 入口：建表、种子管理员、挂载路由（结构照 health2026）。"""
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from .config import settings
from .database import Base, SessionLocal, backfill_tier_prob, engine, ensure_schema, seed_redpack_tiers
from .models import AdminUser, RedpackTier  # noqa: F401  确保模型注册到 Base.metadata
from .routers import (
    admin_auth, admin_config, admin_login_logs, admin_redpackets, admin_scores, admin_stats, admin_system,
    admin_users, admin_wxlogs, h5_auth, h5_game, h5_redpacket, h5_rules,
)
from .security import hash_password
from .services.redpack_stock import recalibrate_tiers

# 多 worker 启动初始化用的 Postgres advisory lock key（任意固定整数即可）
_INIT_LOCK_KEY = 20270115


def _seed() -> None:
    db = SessionLocal()
    try:
        if not db.query(AdminUser).first():
            db.add(AdminUser(
                username=settings.ADMIN_USERNAME,
                password_hash=hash_password(settings.ADMIN_PASSWORD),
            ))
            db.commit()
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 多 worker 同时启动：用 Postgres 会话级 advisory lock 让建表/迁移/种子数据串行执行，
    # 避免并发 DDL（ADD COLUMN IF NOT EXISTS / CREATE INDEX）互相冲突或重复插入种子数据
    lock_conn = engine.connect()
    try:
        lock_conn.execute(text("SELECT pg_advisory_lock(:k)"), {"k": _INIT_LOCK_KEY})
        lock_conn.commit()
        Base.metadata.create_all(engine)
        ensure_schema()
        seed_redpack_tiers()
        backfill_tier_prob()
        _seed()
        # 启动时按现有红包记录校准档位库存，修正历史上按金额匹配失败/改档位遗留的脏计数
        db = SessionLocal()
        try:
            recalibrate_tiers(db)
        finally:
            db.close()
    finally:
        try:
            lock_conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": _INIT_LOCK_KEY})
            lock_conn.commit()
        except Exception:  # noqa: BLE001
            pass
        lock_conn.close()
    yield


app = FastAPI(title="2027 HPE 新年活动 API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # 生产收敛为具体域名
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(admin_auth.router)
app.include_router(admin_config.router)
app.include_router(admin_users.router)
app.include_router(admin_scores.router)
app.include_router(admin_stats.router)
app.include_router(admin_system.router)
app.include_router(admin_redpackets.router)
app.include_router(admin_login_logs.router)
app.include_router(admin_wxlogs.router)
app.include_router(h5_auth.router)
app.include_router(h5_game.router)
app.include_router(h5_redpacket.router)
app.include_router(h5_rules.router)


@app.get("/api/health")
def health():
    return {"status": "ok"}
