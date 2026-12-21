"""游戏成绩：提交分数 + H5 排行榜。"""
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..models import GameScore, H5User
from ..services import leaderboard as board
from ..services.activity_time import game_counted, status_dict

router = APIRouter(prefix="/api/h5/game", tags=["h5-game"])


@router.get("/status")
def activity_status(db: Session = Depends(get_db)):
    """H5 全局状态：活动/游戏/红包三段状态 + 配置时间（规则页动态展示）。"""
    return status_dict(db)


class ScoreIn(BaseModel):
    score: int = Field(ge=0, le=100000)
    round_id: str = Field(default="", max_length=36)  # 每局唯一 ID，重试复用


@router.post("/score")
def submit_score(
    body: ScoreIn,
    user: H5User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if status_dict(db)["game"] == "before":
        raise HTTPException(400, "游戏尚未开始")
    counted = game_counted(db)  # 按结算时间判定是否计榜
    # 同一局重复提交：只更新本条记录，不新增（B06 重试不产生重复成绩）
    rec = None
    if body.round_id:
        rec = (
            db.query(GameScore)
            .filter(GameScore.user_id == user.id, GameScore.round_id == body.round_id)
            .first()
        )
    reached = datetime.now() if (counted and body.score > 0) else None
    if rec is None:
        rec = GameScore(
            user_id=user.id, score=body.score,
            round_id=body.round_id, counted=counted,
            first_reached_at=reached,
        )
        db.add(rec)
    else:
        # 同一局重试：分数变了才算新的达分时间；分数不变保留原值
        if rec.score != body.score:
            rec.first_reached_at = reached
        elif rec.first_reached_at is None and reached:
            rec.first_reached_at = reached
        rec.score = body.score
        rec.counted = counted
        db.add(rec)
    db.commit()
    board.invalidate()  # 新成绩立即反映到本进程的排行榜缓存
    return {"ok": True, "counted": counted}



@router.get("/leaderboard")
def leaderboard(
    user: H5User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # 榜单列表取进程缓存快照（聚合查询较重，3 秒内复用）
    rows = board.get_board(db)
    # 我的最佳分单独查（走索引，很快），刚提交的成绩立刻反映在「我的成绩」
    my_best = (
        db.query(func.max(GameScore.score))
        .filter(GameScore.user_id == user.id, GameScore.counted.is_(True), GameScore.score > 0)
        .scalar()
    ) or 0
    # 我的当前排名：快照里有我且分数一致就用榜单位置；否则（刚出新分、快照未刷新）实时数一次比我高的人数 + 1
    my_rank = None
    if my_best > 0:
        idx = next((i for i, r in enumerate(rows) if r[0] == user.id and r[3] == my_best), None)
        if idx is not None:
            my_rank = idx + 1
        else:
            best = (
                db.query(GameScore.user_id, func.max(GameScore.score).label("best"))
                .filter(GameScore.counted.is_(True), GameScore.score > 0)
                .group_by(GameScore.user_id)
                .subquery()
            )
            better = db.query(func.count()).select_from(best).where(best.c.best > my_best).scalar()
            my_rank = int(better or 0) + 1
    return {
        "my_best": int(my_best),
        "my_rank": my_rank,
        "list": [
            {"rank": i + 1, "nickname": r[1] or r[2], "best": r[3]}
            for i, r in enumerate(rows)
        ],
    }
