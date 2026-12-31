import os

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings

# 多 worker 时每个进程各自一个连接池：pool_size + max_overflow 要控制总量，
# 4 worker × (5+10) = 60 < Postgres 默认 max_connections(100)。可用环境变量覆盖。
_POOL_SIZE = int(os.environ.get("DB_POOL_SIZE", "5"))
_MAX_OVERFLOW = int(os.environ.get("DB_MAX_OVERFLOW", "10"))

engine = create_engine(
    settings.DATABASE_URL, pool_pre_ping=True,
    pool_size=_POOL_SIZE, max_overflow=_MAX_OVERFLOW,
)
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
    # v0.9：红包解绑——保留记录但解除「一人一条」占用，用户可重新领取
    "ALTER TABLE red_packets ADD COLUMN IF NOT EXISTS unbound BOOLEAN DEFAULT FALSE",
    # 先删旧的全量唯一约束，再建「仅未解绑」部分唯一索引（同名，避免重复）
    "ALTER TABLE red_packets DROP CONSTRAINT IF EXISTS uq_redpack_user_once",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_redpack_user_once ON red_packets(user_id) WHERE unbound = FALSE",
    # v0.10：实际打款金额（0=历史记录，展示时回退为分配金额）
    "ALTER TABLE red_packets ADD COLUMN IF NOT EXISTS actual_amount_fen INTEGER DEFAULT 0",
    # v0.11：记录 openid 所属公众号 AppID，用于判断当前公众号下是否已获取 openid
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS openid_appid VARCHAR(64) DEFAULT ''",
    # v0.12：红包记录保存占用档位 id，库存回退不再依赖金额匹配
    "ALTER TABLE red_packets ADD COLUMN IF NOT EXISTS tier_id INTEGER NULL",
    "CREATE INDEX IF NOT EXISTS ix_red_packets_tier_id ON red_packets(tier_id)",
    # 历史记录按当前档位金额回填一次（匹配不到的老测试金额记录保持 NULL）
    "UPDATE red_packets rp SET tier_id = t.id FROM redpack_tiers t "
    "WHERE rp.tier_id IS NULL AND rp.amount_fen = t.amount_fen",
    # v0.13：档位抽中概率（百分比整数 0-100），抽档按概率加权、与剩余数量无关
    "ALTER TABLE redpack_tiers ADD COLUMN IF NOT EXISTS prob INTEGER DEFAULT 0",
    # v0.14：成绩记录单局时长/投放次数（后台展示 + 防作弊校验）
    "ALTER TABLE game_scores ADD COLUMN IF NOT EXISTS duration_sec INTEGER DEFAULT 0",
    "ALTER TABLE game_scores ADD COLUMN IF NOT EXISTS drops INTEGER DEFAULT 0",
    # 开局登记按 (用户, round_id) 唯一
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_game_rounds_user_round ON game_rounds(user_id, round_id)",
)


def ensure_schema() -> None:
    with engine.begin() as conn:
        for sql in _SCHEMA_PATCHES:
            conn.execute(text(sql))


def seed_redpack_tiers() -> None:
    """初始化红包档位库存：仅在表为空时插入默认 4 档，绝不覆盖用户已配置的档位。
    金额单位：分。默认 11.88 / 12.88 / 16.88 / 18.88 元；上限 400/300/200/100。
    用户可在后台修改金额/上限；重启只补空表，不再按金额补档（否则改金额后会重复插入默认档）。
    """
    defaults = (
        (1188, 400, 40),
        (1288, 300, 30),
        (1688, 200, 20),
        (1888, 100, 10),
    )
    with engine.begin() as conn:
        existing = conn.execute(text("SELECT COUNT(*) FROM redpack_tiers")).scalar_one()
        if existing and existing > 0:
            return
        for amount_fen, limit_count, prob in defaults:
            conn.execute(text(
                "INSERT INTO redpack_tiers (amount_fen, prob, limit_count, issued_count, reserved_count) "
                "VALUES (:a, :p, :l, 0, 0)"
            ), {"a": amount_fen, "p": prob, "l": limit_count})


def backfill_tier_prob() -> None:
    """一次性回填档位概率：仅当所有档位概率合计为 0（从未配置过）时，按档位顺序给默认 40/30/20/10。
    之后后台改成任意值（含某档 0）都不会被重启覆盖。"""
    with engine.begin() as conn:
        total = conn.execute(text("SELECT COALESCE(SUM(prob), 0) FROM redpack_tiers")).scalar_one()
        if int(total) > 0:
            return
        rows = conn.execute(text("SELECT id FROM redpack_tiers ORDER BY id")).fetchall()
        defaults = (40, 30, 20, 10)
        for i, (tid,) in enumerate(rows):
            p = defaults[i] if i < len(defaults) else 0
            conn.execute(text("UPDATE redpack_tiers SET prob = :p WHERE id = :id"), {"p": p, "id": tid})


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
