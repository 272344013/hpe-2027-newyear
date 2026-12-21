"""排行榜快照缓存。

/leaderboard 与 /redpacket/status（算名次）都要跑「每人最佳分 + 首次达分时间」的聚合查询，
每次请求都查一遍在并发下很重（实测单请求 ~50ms）。这里把查询结果按进程缓存 BOARD_TTL 秒，
各 worker 独立缓存；成绩提交成功时调用 invalidate() 让本进程立即重算。
"""
import threading
import time

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import GameScore, H5User

BOARD_TTL = 3.0  # 秒

_lock = threading.Lock()
_cache: dict = {"at": 0.0, "rows": []}


def invalidate() -> None:
    """让本进程缓存立即失效（提交成绩后调用）。"""
    with _lock:
        _cache["at"] = 0.0


def _query_rows(db: Session) -> list[tuple]:
    """有效积分：计榜 + 有分数（0 分局不进榜）；
    排序：分数降序 → 首次达到该分数的时间升序 → user_id 升序。"""
    valid = (GameScore.counted.is_(True)) & (GameScore.score > 0)
    best = (
        db.query(GameScore.user_id, func.max(GameScore.score).label("best"))
        .filter(valid)
        .group_by(GameScore.user_id)
        .subquery()
    )
    reach = (
        db.query(GameScore.user_id, func.min(GameScore.first_reached_at).label("reached_at"))
        .join(best, (GameScore.user_id == best.c.user_id) & (GameScore.score == best.c.best))
        .filter(valid)
        .group_by(GameScore.user_id)
        .subquery()
    )
    rows = (
        db.query(H5User.id, H5User.nickname, H5User.name, best.c.best, reach.c.reached_at)
        .join(best, best.c.user_id == H5User.id)
        .outerjoin(reach, reach.c.user_id == H5User.id)
        .order_by(best.c.best.desc(), reach.c.reached_at.asc(), H5User.id.asc())
        .all()
    )
    return [(int(r[0]), r[1] or "", r[2] or "", int(r[3]), r[4]) for r in rows]


def get_board(db: Session) -> list[tuple]:
    """返回 [(user_id, nickname, name, best, reached_at)]，按榜单顺序。"""
    now = time.monotonic()
    with _lock:
        if _cache["rows"] and now - _cache["at"] < BOARD_TTL:
            return _cache["rows"]
    rows = _query_rows(db)
    with _lock:
        _cache["at"] = time.monotonic()
        _cache["rows"] = rows
    return rows
