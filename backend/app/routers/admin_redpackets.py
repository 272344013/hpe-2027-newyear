"""红包发放记录（后台查看）。"""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..config import settings
from ..csv_utils import csv_response
from ..database import get_db
from ..deps import get_current_admin
from ..models import H5User, RedPacket
from ..services.wechat_redpack import WX_STATUS_MAP, query_redpack
from ..services import wxpay_v3

router = APIRouter(prefix="/api/admin/redpackets", tags=["admin-redpackets"])

# 状态 → 中文（列表/导出共用）
STATUS_CN = {
    "pending": "发放处理中",
    "succeeded": "已发放(待领取)",
    "received": "已领取",
    "refunded": "已退回",
    "failed": "发放失败",
}

PROVIDER_CN = {"cash": "现金红包", "transfer": "商家转账"}

# 非终态：只有这些状态才调微信查询，终态(已领取/已退回/失败)不再查
_UNSETTLED = ("pending", "succeeded")


@router.post("/refresh")
def refresh_status(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """批量同步微信侧真实领取状态。只查非终态记录（已领取/已退回的不再查）。"""
    if settings.REDPACK_MODE != "real":
        return {"ok": True, "checked": 0, "updated": 0, "errors": [], "msg": "mock模式无需查询"}

    recs = (
        db.query(RedPacket)
        .filter(RedPacket.status.in_(_UNSETTLED), RedPacket.mch_billno != "")
        .all()
    )
    checked = updated = 0
    errors: list[str] = []
    for rec in recs:
        if rec.mch_billno.startswith("MOCK"):
            continue
        checked += 1
        if settings.REDPACK_PROVIDER == "transfer":
            wx, err, _ = wxpay_v3.query_transfer(rec.mch_billno, user_id=rec.user_id)
            mapped = wxpay_v3.WX_STATE_MAP.get(wx)
        else:
            wx, err = query_redpack(rec.mch_billno)
            mapped = WX_STATUS_MAP.get(wx)
        if err:
            errors.append(f"{rec.mch_billno}: {err}")
            continue
        rec.wx_status = wx
        if mapped and mapped != rec.status:
            rec.status = mapped
            updated += 1
        db.add(rec)
    db.commit()
    return {"ok": True, "checked": checked, "updated": updated, "errors": errors[:5]}


@router.get("")
def list_redpackets(
    page: int = 1,
    size: int = Query(50, le=500),
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    q = db.query(RedPacket, H5User).join(H5User, H5User.id == RedPacket.user_id)
    total = q.count()
    rows = q.order_by(RedPacket.id.desc()).offset((page - 1) * size).limit(size).all()
    return {
        "total": total, "page": page, "size": size,
        "mode": settings.REDPACK_MODE,
        "provider": settings.REDPACK_PROVIDER,
        "provider_cn": PROVIDER_CN.get(settings.REDPACK_PROVIDER, settings.REDPACK_PROVIDER),
        "list": [
            {
                "id": r.id, "user_id": r.user_id, "eid": u.eid, "email": u.email,
                "roster_name": u.roster_name or "", "roster_region": u.roster_region or "",
                "nickname": u.nickname or "", "name": u.name,
                "phone": u.phone or "", "province": u.province or "", "city": u.city or "",
                "district": u.district or "", "address": u.address or "",
                "amount_fen": r.amount_fen, "status": r.status,
                "status_cn": STATUS_CN.get(r.status, r.status), "wx_status": r.wx_status,
                "mch_billno": r.mch_billno, "err_msg": r.err_msg,
                "created_at": r.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.created_at else "",
            }
            for r, u in rows
        ],
    }


@router.delete("/{rp_id}")
def delete_redpacket(
    rp_id: int,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """删除红包记录（测试用：删除后该用户可重新领取）。"""
    rec = db.query(RedPacket).filter(RedPacket.id == rp_id).first()
    if not rec:
        raise HTTPException(404, "记录不存在")
    db.delete(rec)
    db.commit()
    return {"ok": True}


@router.get("/export")
def export_redpackets(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(RedPacket, H5User).join(H5User, H5User.id == RedPacket.user_id)
        .order_by(RedPacket.id.desc()).all()
    )
    return csv_response(
        "红包发放记录.csv",
        ["ID", "EID", "邮箱", "名单姓名", "所属地区", "昵称", "收件人", "手机号", "省份", "城市", "区县", "详细地址",
         "金额(元)", "状态", "商户单号", "失败原因", "时间"],
        [
            [r.id, u.eid, u.email, u.roster_name or "", u.roster_region or "", u.nickname, u.name, u.phone,
             u.province, u.city, u.district, u.address,
             f"{r.amount_fen / 100:.2f}", STATUS_CN.get(r.status, r.status),
             r.mch_billno, r.err_msg or "",
             r.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.created_at else ""]
            for r, u in rows
        ],
    )
