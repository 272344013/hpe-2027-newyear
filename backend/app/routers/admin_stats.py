"""后台：活动数据统计 + 一键日报。

口径（按需求确认）：
- 有效参与员工：有有效积分（counted=True 且 score>0）的员工，1 人只算 1 个（按 user_id 去重）。
- 挑战次数：正常结束且有游戏积分的局数（counted=True 且 score>0），不去重。
- 各地区人数：按后台名单导入的「所属地区」(roster_region) 分组，统计有效参与员工数（去重）。
- 累计登录员工：登录日志按员工去重；今日新增登录：今天首次登录的员工数。
"""
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_admin
from ..models import GameScore, H5User, LoginLog

router = APIRouter(prefix="/api/admin/stats", tags=["admin-stats"])

NO_REGION = "（未填写地区）"
AWARD_QUOTA = 30  # 实物奖名额；需求文档标注待定，当前按既有口径 30 名展示


def _valid_score_q():
    """有效积分局：计榜 + 有积分。"""
    return (GameScore.counted.is_(True)) & (GameScore.score > 0)


@router.get("/overview")
def overview(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    now = datetime.now()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)

    total_users = db.query(func.count(H5User.id)).scalar() or 0

    total_login = (
        db.query(func.count(func.distinct(LoginLog.user_id))).scalar() or 0
    )
    today_login = (
        db.query(func.count(func.distinct(LoginLog.user_id)))
        .filter(LoginLog.created_at >= today_start, LoginLog.is_first.is_(True))
        .scalar() or 0
    )

    valid = _valid_score_q()
    valid_players = (
        db.query(func.count(func.distinct(GameScore.user_id)))
        .filter(valid).scalar() or 0
    )
    challenges = (
        db.query(func.count(GameScore.id)).filter(valid).scalar() or 0
    )

    region_rows = (
        db.query(H5User.roster_region, func.count(func.distinct(GameScore.user_id)))
        .join(GameScore, GameScore.user_id == H5User.id)
        .filter(valid)
        .group_by(H5User.roster_region)
        .all()
    )
    regions = [
        {"region": (r or NO_REGION), "players": int(c)}
        for r, c in region_rows
    ]
    regions.sort(key=lambda x: (-x["players"], x["region"]))

    return {
        "server_time": now.strftime("%Y-%m-%d %H:%M:%S"),
        "total_users": int(total_users),
        "total_login": int(total_login),
        "today_login": int(today_login),
        "valid_players": int(valid_players),
        "challenges": int(challenges),
        "regions": regions,
        "award_quota": AWARD_QUOTA,
    }


@router.get("/daily")
def daily_report(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """按文档模板生成一键日报文案（红包段 TBD 不启用）。"""
    now = datetime.now()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)

    total_login = db.query(func.count(func.distinct(LoginLog.user_id))).scalar() or 0
    today_login = (
        db.query(func.count(func.distinct(LoginLog.user_id)))
        .filter(LoginLog.created_at >= today_start, LoginLog.is_first.is_(True))
        .scalar() or 0
    )
    valid = _valid_score_q()
    valid_players = (
        db.query(func.count(func.distinct(GameScore.user_id)))
        .filter(valid).scalar() or 0
    )
    challenges = db.query(func.count(GameScore.id)).filter(valid).scalar() or 0

    # 排行榜：同分按首次达分时间升序
    best = (
        db.query(
            GameScore.user_id,
            func.max(GameScore.score).label("best"),
            func.min(GameScore.first_reached_at).label("reached_at"),
        )
        .filter(valid)
        .group_by(GameScore.user_id)
        .subquery()
    )
    rows = (
        db.query(H5User.nickname, H5User.name, best.c.best)
        .join(best, best.c.user_id == H5User.id)
        .order_by(best.c.best.desc(), best.c.reached_at.asc(), H5User.id.asc())
        .all()
    )

    lines = [
        "【日报】2027 HPE New Year 好运合合乐",
        f"数据截至：{now.strftime('%Y-%m-%d %H:%M:%S')}",
        f"累计登录员工：{total_login}人；今日新增登录：{today_login}人。",
        f"累计有效参与员工：{valid_players}人；累计挑战：{challenges}次。",
    ]
    # 不足 3 人只显示实际名次
    for i, (nickname, real_name, score) in enumerate(rows[:3], start=1):
        who = nickname or real_name or "匿名"
        lines.append(f"积分榜第{i}名：{who}，{int(score)}分。")
    # 奖项名额未定时不显示入围线；人数不足名额显示「尚未满额」
    if AWARD_QUOTA > 0:
        if len(rows) < AWARD_QUOTA:
            lines.append("当前实物奖入围线：尚未满额。")
        else:
            cutoff = rows[AWARD_QUOTA - 1][2]
            lines.append(f"当前实物奖入围线：第{AWARD_QUOTA}名，{int(cutoff)}分。")
    lines.append("当前排名仅供参考，获奖名单以最终结算为准。")
    return {"text": "\n".join(lines)}
