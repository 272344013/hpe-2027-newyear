"""H5 红包：领取状态 + 领取（每人限领一次）。

状态含微信真实领取情况：real 模式下查状态时，对"非终态"记录调微信
查询接口（gethbinfo）同步；已是 已领取(received)/已退回(refunded) 终态
的不再重复调微信。
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import get_current_user
from ..models import GameScore, H5User, RedPacket
from ..services.wechat_redpack import WX_STATUS_MAP, query_redpack, send_redpack
from ..services import wxpay_v3
from ..services.activity_time import status_dict

router = APIRouter(prefix="/api/h5/redpacket", tags=["h5-redpacket"])

# 非终态：这些状态才需要去微信查实时领取情况
_UNSETTLED = ("pending", "succeeded")

# 好运排行榜前 N 名发实物奖品，不能领红包
PHYSICAL_GIFT_RANK_LIMIT = 30


def _rank_info(user: H5User, db: Session) -> tuple[int | None, bool]:
    """按个人最佳计榜成绩算当前名次（与排行榜同口径）；前 N 名只能领实物。"""
    best = (
        db.query(func.max(GameScore.score))
        .filter(GameScore.user_id == user.id, GameScore.counted.is_(True))
        .scalar()
    )
    if not best:
        return None, False
    ranked = (
        db.query(GameScore.user_id, func.max(GameScore.score).label("best"))
        .filter(GameScore.counted.is_(True))
        .group_by(GameScore.user_id)
        .subquery()
    )
    higher = db.query(func.count()).select_from(ranked).where(ranked.c.best > best).scalar() or 0
    tie_before = (
        db.query(func.count())
        .select_from(ranked)
        .join(H5User, H5User.id == ranked.c.user_id)
        .where(ranked.c.best == best, H5User.id < user.id)
        .scalar() or 0
    )
    rank = int(higher) + int(tie_before) + 1
    return rank, rank <= PHYSICAL_GIFT_RANK_LIMIT


def sync_wx_status(record: RedPacket | None, db: Session) -> RedPacket | None:
    """把非终态记录的 status 同步成微信侧真实状态（real 模式且商户单号有效时）。"""
    if (
        record is None
        or settings.REDPACK_MODE != "real"
        or record.status not in _UNSETTLED
        or not record.mch_billno
        or record.mch_billno.startswith("MOCK")
    ):
        return record

    # 商家转账(APIv3)：用商户单号查转账单
    if settings.REDPACK_PROVIDER == "transfer":
        wx, err, _ = wxpay_v3.query_transfer(record.mch_billno, user_id=record.user_id)
        mapped = wxpay_v3.WX_STATE_MAP.get(wx)
    else:  # 现金红包(APIv2)
        wx, err = query_redpack(record.mch_billno)
        mapped = WX_STATUS_MAP.get(wx)

    if err:
        return record  # 查询失败保持原状态，下次再查
    record.wx_status = wx
    if mapped and mapped != record.status:
        record.status = mapped
        db.add(record)
        db.commit()
    return record


def _status_dict(record: RedPacket | None, user: H5User, db: Session) -> dict:
    st = status_dict(db)
    rank, physical_gift = _rank_info(user, db)
    return {
        "enabled": st["redpack"] == "ongoing",   # D03：开放前/截止后禁用领取
        "redpack_phase": st["redpack"],          # before | ongoing | ended
        "rank": rank,                            # 当前排行榜名次（未打分为 None）
        "physical_gift": physical_gift,          # 前 30 名：只领实物，不领红包
        "rank_limit": PHYSICAL_GIFT_RANK_LIMIT,
        "redpack_times": {
            "start": st["times"].get("redpack_start", ""),
            "end": st["times"].get("redpack_end", ""),
        },
        "amount_fen": settings.REDPACK_AMOUNT_FEN,
        "mode": settings.REDPACK_MODE,
        "provider": settings.REDPACK_PROVIDER,
        "claimed": record is not None,
        "status": record.status if record else "",
        "claimed_at": record.created_at.strftime("%Y-%m-%d %H:%M:%S") if record and record.created_at else "",
        # 待领取状态且是商家转账时，带上重新拉起收款页所需信息
        "package_info": (record.package_info if record and record.status == "succeeded" else "") or "",
        "mch_id": settings.REDPACK_MCH_ID,
        "appid": settings.WX_APPID,
    }


@router.get("/status")
def status(user: H5User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = db.query(RedPacket).filter(RedPacket.user_id == user.id).first()
    record = sync_wx_status(record, db)
    return _status_dict(record, user, db)


@router.post("/claim")
def claim(user: H5User = Depends(get_current_user), db: Session = Depends(get_db)):
    st = status_dict(db)
    if st["redpack"] == "before":
        raise HTTPException(400, f"红包尚未开放，{st['times']['redpack_start']} 开始领取")
    if st["redpack"] == "ended":
        raise HTTPException(400, "本次红包领取已结束")
    record = db.query(RedPacket).filter(RedPacket.user_id == user.id).first()
    if record is not None:
        if record.status in ("succeeded", "received"):
            raise HTTPException(400, "您已领取过红包，不能重复领取")
        if record.status == "pending":
            raise HTTPException(400, "红包发放处理中，请稍后刷新查看")
        # failed/refunded：允许重新发放（复用本条记录）

    rank, physical_gift = _rank_info(user, db)
    if physical_gift:
        raise HTTPException(
            400,
            f"您在好运排行榜第 {rank} 名，属于第 1–{PHYSICAL_GIFT_RANK_LIMIT} 名（含第 {PHYSICAL_GIFT_RANK_LIMIT} 名）实物奖品获得者，"
            f"红包仅面向第 {PHYSICAL_GIFT_RANK_LIMIT + 1} 名及以后的员工",
        )

    amount = settings.REDPACK_AMOUNT_FEN
    record = record or RedPacket(user_id=user.id, amount_fen=amount, status="pending")
    record.status = "pending"
    record.err_msg = ""
    db.add(record)
    db.commit()

    # 真实发放需要用户的微信 openid（现金红包是打款到个人零钱，必须有收款方）
    if settings.REDPACK_MODE == "real" and not user.openid:
        record.status = "failed"
        record.err_msg = "未绑定微信 openid，无法发放"
        db.commit()
        raise HTTPException(400, "该账号未绑定微信，无法发放红包（需微信授权登录后重试）")

    # ---- 商家转账(APIv3)：创建转账单，返回 package_info 给前端拉起确认收款页 ----
    if settings.REDPACK_PROVIDER == "transfer" and settings.REDPACK_MODE == "real":
        result, err = wxpay_v3.create_transfer(openid=user.openid, amount_fen=amount, user_id=user.id)
        if err:
            record.status = "failed"
            record.err_msg = err[:250]
            db.commit()
            raise HTTPException(502, f"转账失败：{err}")
        record.status = wxpay_v3.WX_STATE_MAP.get(result["state"], "succeeded")
        record.mch_billno = result["out_bill_no"]       # 商户单号（后续查单用）
        record.wx_status = result["state"]
        record.package_info = result.get("package_info", "")  # 存下来，关闭后可重新拉起
        db.commit()
        return {
            "ok": True, "amount_fen": amount, "mode": settings.REDPACK_MODE,
            "provider": "transfer", "state": result["state"],
            "package_info": result["package_info"],       # 前端 WeixinJSBridge 用
            "mch_id": settings.REDPACK_MCH_ID, "appid": settings.WX_APPID,
            "billno": result["out_bill_no"],
            "claimed_at": record.created_at.strftime("%Y-%m-%d %H:%M:%S") if record.created_at else "",
        }

    # ---- 现金红包(APIv2) 原逻辑 ----
    billno, err = send_redpack(openid=user.openid, amount_fen=amount)
    if err:
        record.status = "failed"
        record.err_msg = err[:250]
        db.commit()
        raise HTTPException(502, f"红包发放失败：{err}")
    record.status = "succeeded"
    record.mch_billno = billno
    db.commit()
    return {"ok": True, "amount_fen": amount, "mode": settings.REDPACK_MODE,
            "provider": "cash", "billno": billno,
            "claimed_at": record.created_at.strftime("%Y-%m-%d %H:%M:%S") if record.created_at else ""}
