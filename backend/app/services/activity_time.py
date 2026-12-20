"""活动时间状态判定：活动/游戏/红包三组起止时间，统一口径给 H5 和后台。

时间格式 YYYY-MM-DD HH:MM:SS（字符串按字典序比较即可），空串=不限制。
游戏计榜按「结算时间」判定：提交成绩的时刻落在游戏时间窗内才计入排行榜。
"""
from datetime import datetime

from sqlalchemy.orm import Session

from ..models import ActivityConfig

DEFAULT_TIMES = {
    "activity_start": "2026-12-31 12:00:00",
    "activity_end": "2027-01-15 12:00:00",
    "game_start": "2026-12-31 12:00:00",
    "game_end": "2027-01-15 12:00:00",
    "redpack_start": "2027-01-11 12:00:00",
    "redpack_end": "2027-01-15 12:00:00",
}
FIELDS = list(DEFAULT_TIMES)


def get_config(db: Session) -> ActivityConfig:
    cfg = db.query(ActivityConfig).first()
    if cfg is None:
        cfg = ActivityConfig(**DEFAULT_TIMES)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
    return cfg


def config_dict(cfg: ActivityConfig) -> dict:
    return {k: getattr(cfg, k) or "" for k in FIELDS}


def phase(start: str, end: str, now: str) -> str:
    """before=未开始 / ongoing=进行中 / ended=已结束。"""
    if start and now < start:
        return "before"
    if end and now >= end:
        return "ended"
    return "ongoing"


def combine(act: str, own: str) -> str:
    """游戏/红包既要满足自身时间窗，也要满足总活动时间窗（两者取更严格）。"""
    if act == "ended" or own == "ended":
        return "ended"
    if act == "before" or own == "before":
        return "before"
    return "ongoing"


def status_dict(db: Session) -> dict:
    """H5 用：当前时间 + 三组状态 + 配置本身（规则页动态展示时间）。

    游戏/红包状态 = 活动时间窗与各自时间窗的交集；活动状态为活动时间窗本身。
    """
    cfg = get_config(db)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    times = config_dict(cfg)
    act = phase(times["activity_start"], times["activity_end"], now)
    return {
        "server_time": now,
        "activity": act,
        "game": combine(act, phase(times["game_start"], times["game_end"], now)),
        "redpack": combine(act, phase(times["redpack_start"], times["redpack_end"], now)),
        "times": times,
    }


def game_counted(db: Session, submit_time: str | None = None) -> bool:
    """结算时间是否在 活动时间窗 ∩ 游戏时间窗 内（决定是否计入排行榜）。"""
    cfg = get_config(db)
    now = submit_time or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    act = phase(cfg.activity_start or "", cfg.activity_end or "", now)
    own = phase(cfg.game_start or "", cfg.game_end or "", now)
    return combine(act, own) == "ongoing"
