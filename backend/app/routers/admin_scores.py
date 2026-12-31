"""游戏成绩：排行榜 + 成绩明细（后台）。"""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..csv_utils import csv_response
from ..database import get_db
from ..deps import get_current_admin
from ..models import GameScore, H5User

router = APIRouter(prefix="/api/admin/scores", tags=["admin-scores"])

AWARD_QUOTA = 30  # 实物奖名额（当前口径 30 名，需求文档标注待定）

# ---- 作弊嫌疑判定（与 h5_game 提交拦截同口径；旧记录无时长/投放数据时用分数兜底）----
# 实测：满速连点器约 31 分/秒（0.28s 冷却 3.57 次/秒 × 每次约 9~10 分），正常手玩 < 20 分/秒。
SUSPECT_RATE_PER_SEC = 25     # 分/秒：达到即脚本级
SUSPECT_PER_DROP = 12         # 分/次投放
SUSPECT_DROP_INTERVAL = 0.28  # 投放冷却（秒）
SUSPECT_SCORE_SLACK = 60
SUSPECT_LEGACY_SCORE = 10000  # 旧记录（无时长/投放数据）：单局 ≥1 万分列可疑（正式样本中位 2463、95% ≤ 6333）


def _suspect(score, dur, drops) -> str:
    """返回作弊嫌疑原因；空串表示正常。"""
    score, dur, drops = int(score or 0), int(dur or 0), int(drops or 0)
    if score <= 0:
        return ""
    if dur > 0:
        if score > dur * SUSPECT_RATE_PER_SEC + SUSPECT_SCORE_SLACK:
            return f"得分速率异常（超过{SUSPECT_RATE_PER_SEC}分/秒）"
        if drops > 0 and score > drops * SUSPECT_PER_DROP + SUSPECT_SCORE_SLACK:
            return "投放次数与得分不匹配"
        if drops == 0 and score > SUSPECT_SCORE_SLACK:
            return "无投放记录却有得分"
        if drops > int(dur / SUSPECT_DROP_INTERVAL) + 3:
            return "投放次数异常（超过冷却上限）"
        return ""
    if score >= SUSPECT_LEGACY_SCORE:
        return f"高分且无时长数据（≥{SUSPECT_LEGACY_SCORE}分）"
    return ""


def _rank_subqueries(db, valid):
    """有效积分的最佳分 + 首次达分时间（同分排序用）。"""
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
    return best, reach


def _best_duration_subquery(db, valid, best):
    """个人最高分那局的对局时长（秒）；同分多局取最长一局。"""
    return (
        db.query(GameScore.user_id, func.max(GameScore.duration_sec).label("dur"))
        .join(best, (GameScore.user_id == best.c.user_id) & (GameScore.score == best.c.best))
        .filter(valid)
        .group_by(GameScore.user_id)
        .subquery()
    )


def _best_drops_subquery(db, valid, best):
    """个人最高分那局的投放次数；同分多局取最多一局。"""
    return (
        db.query(GameScore.user_id, func.max(GameScore.drops).label("drops"))
        .join(best, (GameScore.user_id == best.c.user_id) & (GameScore.score == best.c.best))
        .filter(valid)
        .group_by(GameScore.user_id)
        .subquery()
    )


@router.get("/leaderboard")
def leaderboard(
    limit: int = Query(20, le=100),
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """按每人最高分排名（只算有效积分，同分按首次达分时间，不设条数上限）。"""
    valid = (GameScore.counted.is_(True)) & (GameScore.score > 0)
    best, reach = _rank_subqueries(db, valid)
    dur = _best_duration_subquery(db, valid, best)
    drops = _best_drops_subquery(db, valid, best)
    rows = (
        db.query(H5User, best.c.best, reach.c.reached_at, dur.c.dur, drops.c.drops)
        .join(best, best.c.user_id == H5User.id)
        .outerjoin(reach, reach.c.user_id == H5User.id)
        .outerjoin(dur, dur.c.user_id == H5User.id)
        .outerjoin(drops, drops.c.user_id == H5User.id)
        .order_by(best.c.best.desc(), reach.c.reached_at.asc(), H5User.id.asc())
        .all()  # 放开条数
    )
    return {
        "list": [
            {"rank": i + 1, "user_id": u.id, "eid": u.eid, "email": u.email,
             "roster_name": u.roster_name or "", "roster_region": u.roster_region or "",
             "name": u.roster_name or u.name, "best": int(b),
             "duration_sec": int(d or 0), "drops": int(dr or 0),
             "suspect": _suspect(b, d, dr)}
            for i, (u, b, _reached, d, dr) in enumerate(rows)
        ]
    }


@router.get("")
def list_scores(
    user_id: int = 0,
    page: int = 1,
    size: int = Query(50, le=500),
    sort: str = Query("time"),  # time=按时间倒序（默认）；score=按积分降序
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    q = db.query(GameScore, H5User).join(H5User, H5User.id == GameScore.user_id)
    if user_id:
        q = q.filter(GameScore.user_id == user_id)
    total = q.count()
    order = (GameScore.score.desc(), GameScore.id.asc()) if sort == "score" else (GameScore.id.desc(),)
    rows = (
        q.order_by(*order)
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )
    return {
        "total": total, "page": page, "size": size,
        "list": [
            {
                "id": s.id, "user_id": s.user_id, "eid": u.eid, "email": u.email,
                "roster_name": u.roster_name or "", "roster_region": u.roster_region or "",
                "nickname": u.nickname or "", "name": u.name,
                "score": s.score,
                "duration_sec": int(s.duration_sec or 0),
                "drops": int(s.drops or 0),
                "suspect": _suspect(s.score, s.duration_sec, s.drops),
                "created_at": s.created_at.strftime("%Y-%m-%d %H:%M:%S") if s.created_at else "",
            }
            for s, u in rows
        ],
    }


@router.post("/batch-delete")
def batch_delete_scores(
    body: dict,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """批量删除选中的成绩明细。"""
    ids = body.get("ids") if isinstance(body, dict) else None
    if not isinstance(ids, list) or not ids:
        raise HTTPException(400, "请先勾选要删除的成绩")
    try:
        ids = [int(x) for x in ids]
    except (TypeError, ValueError):
        raise HTTPException(400, "ids 必须是整数数组")
    rows = db.query(GameScore).filter(GameScore.id.in_(ids)).all()
    for r in rows:
        db.delete(r)
    db.commit()
    return {"ok": True, "deleted": len(rows)}


@router.delete("/clear")
def clear_scores(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """一键清空全部成绩与排行榜。"""
    rows = db.query(GameScore).all()
    for r in rows:
        db.delete(r)
    db.commit()
    return {"ok": True, "deleted": len(rows)}


@router.delete("/{score_id}")
def delete_score(
    score_id: int,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """删除单条游戏成绩（测试用）。"""
    rec = db.query(GameScore).filter(GameScore.id == score_id).first()
    if not rec:
        raise HTTPException(404, "记录不存在")
    db.delete(rec)
    db.commit()
    return {"ok": True}


@router.get("/export")
def export_scores(
    type: str = "lb",  # lb=排行榜 list=成绩明细
    sort: str = Query("time"),  # 明细导出排序：time=按时间倒序；score=按积分降序
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    if type == "list":
        order = (GameScore.score.desc(), GameScore.id.asc()) if sort == "score" else (GameScore.id.desc(),)
        rows = (
            db.query(GameScore, H5User).join(H5User, H5User.id == GameScore.user_id)
            .order_by(*order).all()
        )
        return csv_response(
            "成绩明细.csv",
            ["ID", "EID", "邮箱", "名单姓名", "所属地区", "昵称", "收件人", "手机号", "省份", "城市", "区县", "详细地址", "得分", "时长(秒)", "投放次数", "时间"],
            [
                [s.id, u.eid, u.email, u.roster_name or "", u.roster_region or "", u.nickname, u.name, u.phone,
                 u.province, u.city, u.district, u.address, s.score,
                 int(s.duration_sec or 0), int(s.drops or 0),
                 s.created_at.strftime("%Y-%m-%d %H:%M:%S") if s.created_at else ""]
                for s, u in rows
            ],
        )
    valid = (GameScore.counted.is_(True)) & (GameScore.score > 0)
    best, reach = _rank_subqueries(db, valid)
    dur = _best_duration_subquery(db, valid, best)
    rows = (
        db.query(H5User, best.c.best, dur.c.dur)
        .join(best, best.c.user_id == H5User.id)
        .outerjoin(reach, reach.c.user_id == H5User.id)
        .outerjoin(dur, dur.c.user_id == H5User.id)
        .order_by(best.c.best.desc(), reach.c.reached_at.asc(), H5User.id.asc())
        .all()
    )

    def _award(rank: int) -> str:
        return f"实物奖（前{AWARD_QUOTA}名）" if rank <= AWARD_QUOTA else ""

    def _missing(u: H5User) -> str:
        """标明收件信息缺失项（获奖名单导出用，不自动取消资格）。"""
        labels = [("收件人", u.name), ("手机号", u.phone),
                  ("省份", u.province), ("城市", u.city), ("区县", u.district), ("详细地址", u.address)]
        miss = [label for label, val in labels if not (val or "").strip()]
        return "、".join(miss) + "缺失" if miss else ""

    return csv_response(
        "获奖名单.csv",
        ["名次", "奖项", "EID", "邮箱", "名单姓名", "所属地区", "昵称", "收件人", "手机号",
         "省份", "城市", "区县", "详细地址", "最高分", "最高分时长(秒)", "收件信息缺失项"],
        [
            [i + 1, _award(i + 1), u.eid, u.email, u.roster_name or "", u.roster_region or "", u.nickname,
             u.name, u.phone, u.province, u.city, u.district, u.address, int(b), int(d or 0), _missing(u)]
            for i, (u, b, d) in enumerate(rows)
        ],
    )
