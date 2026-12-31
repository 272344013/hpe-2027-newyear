"""游戏成绩：提交分数 + H5 排行榜。"""
import hashlib
import hmac
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import get_current_user
from ..models import GameReject, GameRound, GameScore, H5User
from ..services import leaderboard as board
from ..services.activity_time import game_counted, status_dict

router = APIRouter(prefix="/api/h5/game", tags=["h5-game"])

ROUND_TOKEN_TTL = 24 * 3600  # 对局凭证有效期（秒）


@router.get("/status")
def activity_status(db: Session = Depends(get_db)):
    """H5 全局状态：活动/游戏/红包三段状态 + 配置时间（规则页动态展示）。"""
    return status_dict(db)


class RoundIn(BaseModel):
    round_id: str = Field(min_length=1, max_length=36)


class ScoreIn(BaseModel):
    score: int = Field(ge=0, le=100000)
    round_id: str = Field(default="", max_length=36)  # 每局唯一 ID，重试复用
    round_token: str = Field(default="", max_length=128)  # 开局下发的对局凭证
    duration_sec: int = Field(default=0, ge=0, le=86400)   # 本局有效游戏时长（秒）
    drops: int = Field(default=0, ge=0, le=50000)          # 本局投放次数


# ---- 防作弊阈值（依据游戏机制实测：投放冷却 0.28s → 最多 3.57 次/秒；
#      单次投放得分上限约 10.5 分（平均 1.5 个单位 × 最多 7 级合并），实测连点器约 23 分/秒）----
MIN_DROP_INTERVAL = 0.28        # 投放冷却（秒）
MAX_POINTS_PER_DROP = 12        # 单次投放可折算的最高分（含容差）
MAX_POINTS_PER_SEC = 25         # 整局平均每秒可得最高分（含容差）
SCORE_SLACK = 60                # 小分容差
ELAPSED_SLACK = 5               # 上报时长可超出服务器实际经过时间的秒数容差
MAX_SCORE = 4000                # 单局得分上限：超过即拒收并记录


def _round_token_sig(user_id: int, openid: str, round_id: str, ts: int) -> str:
    msg = f"{user_id}|{openid}|{round_id}|{ts}".encode("utf-8")
    return hmac.new(settings.JWT_SECRET.encode("utf-8"), msg, hashlib.sha256).hexdigest()[:32]


def _issue_round_token(user: H5User, round_id: str, started_at: datetime) -> str:
    ts = int(started_at.timestamp())
    return f"{ts}.{_round_token_sig(user.id, user.openid or '', round_id, ts)}"


@router.post("/start")
def start_round(
    body: RoundIn,
    user: H5User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """开局登记：记录服务器侧开始时间，并下发绑定 openid 的一次性对局凭证。"""
    if not (user.openid or "").strip():
        raise HTTPException(400, "请先完成微信授权后再开始游戏")
    rec = (
        db.query(GameRound)
        .filter(GameRound.user_id == user.id, GameRound.round_id == body.round_id)
        .first()
    )
    if rec is None:
        rec = GameRound(user_id=user.id, round_id=body.round_id, started_at=datetime.now())
        db.add(rec)
        try:
            db.commit()
        except Exception:  # 并发重复登记：唯一索引冲突，回查已有记录
            db.rollback()
            rec = (
                db.query(GameRound)
                .filter(GameRound.user_id == user.id, GameRound.round_id == body.round_id)
                .first()
            )
    if rec is None:
        raise HTTPException(400, "开局登记失败，请重试")
    return {"ok": True, "round_token": _issue_round_token(user, body.round_id, rec.started_at)}


def _round_token_reason(db: Session, user: H5User, body: ScoreIn, now: datetime) -> str:
    """校验对局凭证：必须是微信授权用户、由服务器为该局签发、未过期且对应已登记开局。"""
    if body.score <= 0:
        return ""
    token = (body.round_token or "").strip()
    if not token or "." not in token or not body.round_id:
        return "缺少对局凭证"
    ts_s, sig = token.split(".", 1)
    try:
        ts = int(ts_s)
    except ValueError:
        return "对局凭证无效"
    if not (user.openid or "").strip():
        return "对局凭证无效"
    if not hmac.compare_digest(sig, _round_token_sig(user.id, user.openid or "", body.round_id, ts)):
        return "对局凭证无效"
    if now.timestamp() - ts > ROUND_TOKEN_TTL:
        return "对局凭证已过期"
    rnd = (
        db.query(GameRound)
        .filter(GameRound.user_id == user.id, GameRound.round_id == body.round_id)
        .first()
    )
    if rnd is None or int(rnd.started_at.timestamp()) != ts:
        return "对局凭证无效"
    return ""


def _cheat_reason(db: Session, user: H5User, body: ScoreIn, now: datetime) -> str:
    """返回成绩异常原因；空串表示通过校验。"""
    score, dur, drops = body.score, body.duration_sec, body.drops
    if score <= 0:
        return ""
    # 单局得分上限：超过 4000 分直接拒收
    if score > MAX_SCORE:
        return f"得分超过{MAX_SCORE}分"
    # 0) 服务器侧开局时间锚点：上报时长不能超过真实经过的时间
    if body.round_id:
        rnd = (
            db.query(GameRound)
            .filter(GameRound.user_id == user.id, GameRound.round_id == body.round_id)
            .first()
        )
        if rnd is not None and rnd.started_at is not None:
            elapsed = (now - rnd.started_at).total_seconds()
            if dur > elapsed + ELAPSED_SLACK:
                return "对局时长异常"
    # 1) 投放次数不能超过冷却允许的上限
    if drops > int(dur / MIN_DROP_INTERVAL) + 3:
        return "投放次数异常"
    # 2) 分数与投放次数不匹配（每次投放最多约 10.5 分）
    if drops > 0 and score > drops * MAX_POINTS_PER_DROP + SCORE_SLACK:
        return "得分与投放次数不匹配"
    if drops == 0 and score > SCORE_SLACK:
        return "得分与投放次数不匹配"
    # 3) 分数与对局时长不匹配（整局平均每秒最多约 25 分）
    if score > dur * MAX_POINTS_PER_SEC + SCORE_SLACK:
        return "得分与对局时长不匹配"
    return ""


@router.post("/score")
def submit_score(
    body: ScoreIn,
    user: H5User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if status_dict(db)["game"] == "before":
        raise HTTPException(400, "游戏尚未开始")
    # 防作弊校验：凭证/时长/投放次数/得分速率异常直接拒收，不写入成绩
    reason = _round_token_reason(db, user, body, datetime.now()) or _cheat_reason(db, user, body, datetime.now())
    if reason:
        # 拦截记录留档供后台查看（不进入排行榜）
        try:
            db.add(GameReject(
                user_id=user.id, round_id=body.round_id, score=body.score,
                duration_sec=body.duration_sec, drops=body.drops, reason=reason,
            ))
            db.commit()
        except Exception:  # 记录失败不影响拦截结果
            db.rollback()
        raise HTTPException(400, f"成绩异常（{reason}），本局成绩未计入排行榜")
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
            duration_sec=body.duration_sec, drops=body.drops,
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
        rec.duration_sec = body.duration_sec
        rec.drops = body.drops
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
