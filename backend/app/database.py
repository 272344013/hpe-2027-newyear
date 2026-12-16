from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings

engine = create_engine(settings.DATABASE_URL, pool_pre_ping=True, pool_size=10, max_overflow=20)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


# 轻量迁移：create_all 只建新表，已存在的表补列/改约束在这里做（可重复执行）
_SCHEMA_PATCHES = (
    # v0.2：登录凭据从 姓名+手机号 改为 EID+邮箱，补列（唯一性在应用层校验）
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS eid VARCHAR(32) DEFAULT ''",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(100) DEFAULT ''",
    # v0.2.1：手机号改为选填，去掉 v0.1 建表时残留的唯一约束（否则多人手机号留空会 500）
    "ALTER TABLE users DROP CONSTRAINT IF EXISTS users_phone_key",
    # v0.3：用户最近登录时间（为空 = 从未登录）
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP NULL",
    # v0.4：红包微信侧实时状态（RECEIVED/RFUNDED 等为终态，终态不再重复调微信查询）
    "ALTER TABLE red_packets ADD COLUMN IF NOT EXISTS wx_status VARCHAR(32) DEFAULT ''",
    # v0.5：商家转账 package_info（重新拉起微信收款确认页用）
    "ALTER TABLE red_packets ADD COLUMN IF NOT EXISTS package_info TEXT DEFAULT ''",
    # v0.6：昵称 + 个人信息（省/市/区县/详细地址），全部选填
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS nickname VARCHAR(50) DEFAULT ''",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS province VARCHAR(50) DEFAULT ''",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS city VARCHAR(50) DEFAULT ''",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS district VARCHAR(50) DEFAULT ''",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS address VARCHAR(200) DEFAULT ''",
    # v0.7：每局唯一 ID（重复提交只更新本条）+ 是否计榜（按结算时间判定）
    "ALTER TABLE game_scores ADD COLUMN IF NOT EXISTS round_id VARCHAR(36) DEFAULT ''",
    "ALTER TABLE game_scores ADD COLUMN IF NOT EXISTS counted BOOLEAN DEFAULT TRUE",
    "CREATE INDEX IF NOT EXISTS ix_game_scores_round ON game_scores(round_id)",
    # v0.8：后台名单导入专用字段（与 H5 自填收件信息隔离）+ 同分排序用首次达分时间
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS roster_name VARCHAR(50) DEFAULT ''",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS roster_region VARCHAR(100) DEFAULT ''",
    "ALTER TABLE game_scores ADD COLUMN IF NOT EXISTS first_reached_at TIMESTAMP NULL",
)


def ensure_schema() -> None:
    with engine.begin() as conn:
        for sql in _SCHEMA_PATCHES:
            conn.execute(text(sql))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
