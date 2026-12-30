"""红包发放记录（后台查看）。"""
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import case
from sqlalchemy.orm import Session

from ..config import settings
from ..csv_utils import csv_response
from ..database import get_db
from ..deps import get_current_admin
from ..models import H5User, RedPacket, RedpackTier
from ..services.wechat_redpack import WX_STATUS_MAP, query_redpack
from ..services import wxpay_v3
from ..services.redpack_stock import release_stock, recalibrate_tiers

router = APIRouter(prefix="/api/admin/redpackets", tags=["admin-redpackets"])

# 状态 → 中文（列表/导出共用）
STATUS_CN = {
    "pending": "发放处理中",
    "allocated": "已分配未领取",
    "succeeded": "已发放(待领取)",
    "received": "已领取",
    "refunded": "已退回",
    "failed": "发放失败",
}

PROVIDER_CN = {"cash": "现金红包", "transfer": "商家转账"}

# 非终态：只有这些状态才调微信查询，终态(已领取/已退回/失败)不再查
_UNSETTLED = ("pending", "succeeded")

# 双状态口径（与 H5 _status_dict 一致）：仅微信确认收款 SUCCESS=received 才算已领取
_RECEIVED_STATES = ("received",)
# 实际打款额：0 表示历史记录，回退为分配金额
_EFFECTIVE_ACTUAL = case((RedPacket.actual_amount_fen > 0, RedPacket.actual_amount_fen), else_=RedPacket.amount_fen)


def _fen(value: str, label: str) -> int | None:
    """查询金额（元字符串）转分；空返回 None。"""
    if not value or not str(value).strip():
        return None
    try:
        return int(round(float(value) * 100))
    except (TypeError, ValueError):
        raise HTTPException(400, f"{label}格式不正确")


def allocate_cn(r: RedPacket) -> str:
    """分配状态：记录存在即已分配；解绑只解除占用、保留历史，不改变分配状态。"""
    return "已分配"


def receive_cn(r: RedPacket) -> str:
    """领取状态：仅用户点了微信收款页「开」、钱到账(SUCCESS)=已领取。"""
    return "已领取" if r.status in _RECEIVED_STATES else "未领取"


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
            if mapped in ("failed", "refunded"):
                release_stock(db, rec)   # 按旧状态释放名额（pending 预占 / succeeded 已发放）
            rec.status = mapped
            updated += 1
        db.add(rec)
    db.commit()
    return {"ok": True, "checked": checked, "updated": updated, "errors": errors[:5]}


@router.get("/tiers")
def list_tiers(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """红包档位配置与库存：4 档金额、上限、已发放、预占。"""
    rows = db.query(RedpackTier).order_by(RedpackTier.id).all()
    return {
        "tiers": [
            {
                "id": t.id,
                "amount_fen": t.amount_fen,
                "prob": t.prob,
                "limit_count": t.limit_count,
                "issued_count": t.issued_count,
                "reserved_count": t.reserved_count,
                "available": max(0, t.limit_count - t.issued_count - t.reserved_count),
            }
            for t in rows
        ]
    }


@router.put("/tiers")
def save_tiers(
    body: dict,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """保存红包档位金额、概率与上限（不改已发放/预占计数）。各档概率之和必须等于 100%。"""
    tiers_in = body.get("tiers")
    if not isinstance(tiers_in, list):
        raise HTTPException(400, "tiers 必须是数组")
    for item in tiers_in:
        tid = item.get("id")
        t = db.query(RedpackTier).filter(RedpackTier.id == tid).first()
        if not t:
            raise HTTPException(400, f"档位 {tid} 不存在")
        try:
            amount = int(item.get("amount_fen", t.amount_fen))
            limit = int(item.get("limit_count", t.limit_count))
            prob = int(item.get("prob", t.prob))
        except (TypeError, ValueError):
            raise HTTPException(400, "金额、概率和数量必须是整数")
        if amount <= 0:
            raise HTTPException(400, "金额必须大于 0")
        if limit < 0:
            raise HTTPException(400, "数量不能为负")
        if prob < 0 or prob > 100:
            raise HTTPException(400, "概率必须是 0-100 的整数（百分比）")
        if limit < t.issued_count + t.reserved_count:
            raise HTTPException(400, f"上限不能小于 已发放 {t.issued_count} + 预占 {t.reserved_count}（合计 {t.issued_count + t.reserved_count}）")
        t.amount_fen = amount
        t.limit_count = limit
        t.prob = prob
        db.add(t)
    db.flush()
    total_prob = sum(int(x.prob) for x in db.query(RedpackTier).all())
    if total_prob != 100:
        db.rollback()
        raise HTTPException(400, f"各档概率之和必须等于 100%（当前合计 {total_prob}%）")
    db.commit()
    return {"ok": True}


@router.post("/tiers")
def add_tier(
    body: dict,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """新增红包档位：金额(分)、概率(%)与上限，计数从 0 开始。新增后各档概率合计不能超过 100%。"""
    try:
        amount = int(body.get("amount_fen", 0))
        limit = int(body.get("limit_count", 0))
        prob = int(body.get("prob", 0))
    except (TypeError, ValueError):
        raise HTTPException(400, "金额、概率和数量必须是整数")
    if amount <= 0:
        raise HTTPException(400, "金额必须大于 0")
    if limit < 0:
        raise HTTPException(400, "数量不能为负")
    if prob < 0 or prob > 100:
        raise HTTPException(400, "概率必须是 0-100 的整数（百分比）")
    if db.query(RedpackTier).filter(RedpackTier.amount_fen == amount).first():
        raise HTTPException(400, "该金额档位已存在")
    total_prob = sum(int(x.prob) for x in db.query(RedpackTier).all()) + prob
    if total_prob > 100:
        raise HTTPException(400, f"新增后各档概率合计为 {total_prob}%，不能超过 100%（请先调低其他档位概率）")
    t = RedpackTier(amount_fen=amount, prob=prob, limit_count=limit, issued_count=0, reserved_count=0)
    db.add(t)
    db.commit()
    db.refresh(t)
    return {"ok": True, "id": t.id}


@router.delete("/tiers/{tier_id}")
def delete_tier(
    tier_id: int,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """删除红包档位：仅当无发放/预占记录时允许删除。"""
    t = db.query(RedpackTier).filter(RedpackTier.id == tier_id).first()
    if not t:
        raise HTTPException(404, "档位不存在")
    if t.issued_count > 0 or t.reserved_count > 0:
        raise HTTPException(400, "该档位已有发放或预占记录，不能删除")
    db.delete(t)
    db.commit()
    return {"ok": True}


# 默认档位配置：金额（分）、数量上限、概率（%）
DEFAULT_TIERS = [(1188, 400, 40), (1288, 300, 30), (1688, 200, 20), (1888, 100, 10)]


@router.post("/tiers/recalibrate")
def recalibrate_tier_stock(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """按现有红包记录重算各档已发放/预占计数（修正历史因改金额/删除记录产生的脏计数）。"""
    tiers = recalibrate_tiers(db)
    return {"ok": True, "msg": "已按现有红包记录校准各档库存", "tiers": tiers}


@router.post("/tiers/restore-defaults")
def restore_default_tiers(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """恢复默认档位配置：11.88元400个、12.88元300个、16.88元200个、18.88元100个。

    按现有档位顺序（id 升序）重设前 4 档；不足 4 档补齐；多出的档位若无发放/预占则删除，
    有发放/预占的保留不动。已有发放/预占计数不随恢复默认重置（清理红包记录后才清零）。
    """
    rows = db.query(RedpackTier).order_by(RedpackTier.id).all()
    targets: list[RedpackTier] = []
    kept_extra = 0
    for t in rows:
        if len(targets) < len(DEFAULT_TIERS):
            targets.append(t)
        elif t.issued_count > 0 or t.reserved_count > 0:
            kept_extra += 1
        else:
            db.delete(t)
    for idx, (amount, limit, prob) in enumerate(DEFAULT_TIERS):
        if idx < len(targets):
            t = targets[idx]
            t.amount_fen = amount
            t.limit_count = limit
            t.prob = prob
            db.add(t)
        else:
            db.add(RedpackTier(amount_fen=amount, prob=prob, limit_count=limit, issued_count=0, reserved_count=0))
    db.commit()
    msg = "已恢复默认档位配置"
    if kept_extra:
        msg += f"（另有 {kept_extra} 个档位已有发放记录，未删除）"
    return {"ok": True, "msg": msg}


# 注意：静态路径 /tiers/restore-defaults 必须放在 /tiers/{tier_id} 之前


def _apply_filters(
    q,
    date_from: str = "", date_to: str = "",
    allocate_status: str = "", receive_status: str = "",
    amount_min: str = "", amount_max: str = "",
    actual_min: str = "", actual_max: str = "",
):
    """红包记录统一筛选：时间 + 分配状态 + 领取状态 + 分配金额区间 + 实际金额区间。"""
    if date_from:
        try:
            d = date.fromisoformat(date_from)
        except ValueError:
            raise HTTPException(400, "开始日期格式应为 YYYY-MM-DD")
        q = q.filter(RedPacket.created_at >= datetime.combine(d, time.min))
    if date_to:
        try:
            d = date.fromisoformat(date_to)
        except ValueError:
            raise HTTPException(400, "结束日期格式应为 YYYY-MM-DD")
        q = q.filter(RedPacket.created_at < datetime.combine(d, time.min) + timedelta(days=1))

    # 解绑状态筛选：allocated=未解绑，unallocated=已解绑（分配状态本身恒为已分配）
    if allocate_status == "allocated":
        q = q.filter(RedPacket.unbound.is_(False))
    elif allocate_status == "unallocated":
        q = q.filter(RedPacket.unbound.is_(True))

    # 领取状态：received=已领取，unreceived=未领取，expired=已分配待领取且超过24小时未领取
    if receive_status == "received":
        q = q.filter(RedPacket.status.in_(_RECEIVED_STATES))
    elif receive_status == "unreceived":
        q = q.filter(~RedPacket.status.in_(_RECEIVED_STATES))
    elif receive_status == "expired":
        q = q.filter(
            RedPacket.status.in_(("allocated", "pending", "succeeded")),
            RedPacket.created_at <= datetime.now() - timedelta(hours=24),
        )

    # 分配金额区间（元输入转分）
    lo, hi = _fen(amount_min, "分配金额下限"), _fen(amount_max, "分配金额上限")
    if lo is not None:
        q = q.filter(RedPacket.amount_fen >= lo)
    if hi is not None:
        q = q.filter(RedPacket.amount_fen <= hi)

    # 实际打款金额区间（历史记录按分配金额计算）
    alo, ahi = _fen(actual_min, "实际金额下限"), _fen(actual_max, "实际金额上限")
    if alo is not None:
        q = q.filter(_EFFECTIVE_ACTUAL >= alo)
    if ahi is not None:
        q = q.filter(_EFFECTIVE_ACTUAL <= ahi)
    return q


@router.get("")
def list_redpackets(
    page: int = 1,
    size: int = Query(50, le=500),
    date_from: str = "",
    date_to: str = "",
    allocate_status: str = "",
    receive_status: str = "",
    amount_min: str = "",
    amount_max: str = "",
    actual_min: str = "",
    actual_max: str = "",
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    q = _apply_filters(
        db.query(RedPacket, H5User).join(H5User, H5User.id == RedPacket.user_id),
        date_from, date_to, allocate_status, receive_status, amount_min, amount_max, actual_min, actual_max,
    )
    total = q.count()
    rows = q.order_by(RedPacket.id.desc()).offset((page - 1) * size).limit(size).all()

    # 统计口径（全量，不受分页/筛选影响）：
    #   总数 = 档位名额合计；已分配 = 全部红包记录（含已解绑，分配即占用名额）；
    #   未领取 = 已分配但未到账；已领取 = 微信确认收款到账。
    #   解绑只解除「一人一条」占用、方便重复领取，不改变统计；只有删除记录才回退名额与统计。
    from sqlalchemy import func as _func
    _recv = RedPacket.status == "received"
    stat = db.query(
        _func.count(RedPacket.id),
        _func.coalesce(_func.sum(RedPacket.amount_fen), 0),
        _func.count(RedPacket.id).filter(_recv),
        _func.coalesce(_func.sum(RedPacket.amount_fen).filter(_recv), 0),
        _func.count(RedPacket.id).filter(RedPacket.status == "failed"),
        _func.count(RedPacket.id).filter(RedPacket.unbound.is_(True)),
    ).one()
    tiers = db.query(RedpackTier).order_by(RedpackTier.id).all()
    tier_stat = [
        {
            "amount_fen": t.amount_fen,
            "prob": t.prob,
            "limit_count": t.limit_count,
            "issued_count": t.issued_count,
            "reserved_count": t.reserved_count,
            "available": max(0, t.limit_count - t.issued_count - t.reserved_count),
        }
        for t in tiers
    ]
    allocated_count = int(stat[0] or 0)
    received_count = int(stat[2] or 0)
    return {
        "total": total, "page": page, "size": size,
        "mode": settings.REDPACK_MODE,
        "provider": settings.REDPACK_PROVIDER,
        "provider_cn": PROVIDER_CN.get(settings.REDPACK_PROVIDER, settings.REDPACK_PROVIDER),
        "stats": {
            "total_quota": sum(int(t.limit_count) for t in tiers),      # 红包总名额
            "used_quota": sum(int(t.issued_count) + int(t.reserved_count) for t in tiers),  # 已占用名额
            "available_quota": sum(max(0, int(t.limit_count) - int(t.issued_count) - int(t.reserved_count)) for t in tiers),
            "allocated_count": allocated_count,                          # 已分配（未解绑）
            "allocated_amount_fen": int(stat[1] or 0),                   # 已分配金额
            "unreceived_count": max(0, allocated_count - received_count),  # 已分配未领取
            "unreceived_amount_fen": max(0, int(stat[1] or 0) - int(stat[3] or 0)),
            "received_count": received_count,                            # 已领取（到账）
            "received_amount_fen": int(stat[3] or 0),                    # 已领取金额
            "failed_count": int(stat[4] or 0),                           # 发放失败（未解绑）
            "unbound_count": int(stat[5] or 0),                          # 已解绑历史记录
            "tiers": tier_stat,
        },
        "list": [
            {
                "id": r.id, "user_id": r.user_id, "eid": u.eid, "email": u.email,
                "roster_name": u.roster_name or "", "roster_region": u.roster_region or "",
                "nickname": u.nickname or "", "name": u.name,
                "phone": u.phone or "", "province": u.province or "", "city": u.city or "",
                "district": u.district or "", "address": u.address or "",
                "amount_fen": r.amount_fen,
                "actual_amount_fen": (int(r.actual_amount_fen) if r.actual_amount_fen and r.actual_amount_fen > 0 else int(r.amount_fen)),
                "status": r.status,
                "allocate_cn": allocate_cn(r),
                "receive_cn": receive_cn(r),
                "wx_status": r.wx_status,
                "mch_billno": r.mch_billno, "err_msg": r.err_msg,
                "unbound": bool(r.unbound),
                "status_cn": (STATUS_CN.get(r.status, r.status) + "·已解绑") if r.unbound else STATUS_CN.get(r.status, r.status),
                "created_at": r.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.created_at else "",
            }
            for r, u in rows
        ],
    }


def _delete_records(db: Session, recs: list[RedPacket]) -> int:
    """统一删除：先回退档位库存，再删记录。"""
    for rec in recs:
        release_stock(db, rec)
        db.delete(rec)
    db.commit()
    return len(recs)


def _parse_ids(body: dict) -> list[int]:
    ids = body.get("ids") if isinstance(body, dict) else None
    if not isinstance(ids, list) or not ids:
        raise HTTPException(400, "请先勾选要删除的记录")
    try:
        return [int(x) for x in ids]
    except (TypeError, ValueError):
        raise HTTPException(400, "ids 必须是整数数组")


@router.post("/batch-delete")
def batch_delete_redpackets(
    body: dict,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """批量删除选中的红包记录，并回退各记录占用的档位库存。"""
    ids = _parse_ids(body)
    recs = db.query(RedPacket).filter(RedPacket.id.in_(ids)).all()
    return {"ok": True, "deleted": _delete_records(db, recs)}


@router.delete("/clear")
def clear_redpackets(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """一键清空全部红包记录，并回退全部档位库存。"""
    recs = db.query(RedPacket).all()
    return {"ok": True, "deleted": _delete_records(db, recs)}


@router.post("/{rp_id}/unbind")
def unbind_redpacket(
    rp_id: int,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """解绑红包记录：保留数据、不回退库存，仅解除「一人一条」占用，用户可重新领取。"""
    rec = db.query(RedPacket).filter(RedPacket.id == rp_id).first()
    if not rec:
        raise HTTPException(404, "记录不存在")
    if rec.unbound:
        return {"ok": True, "unbound": True, "msg": "该记录已解绑"}
    rec.unbound = True
    db.add(rec)
    db.commit()
    return {"ok": True, "unbound": True, "msg": "已解绑，该用户可重新领取红包"}


@router.delete("/{rp_id}")
def delete_redpacket(
    rp_id: int,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """删除红包记录（测试用：删除后该用户可重新领取，库存同步回退）。"""
    rec = db.query(RedPacket).filter(RedPacket.id == rp_id).first()
    if not rec:
        raise HTTPException(404, "记录不存在")
    return {"ok": True, "deleted": _delete_records(db, [rec])}


@router.get("/export")
def export_redpackets(
    date_from: str = "",
    date_to: str = "",
    allocate_status: str = "",
    receive_status: str = "",
    amount_min: str = "",
    amount_max: str = "",
    actual_min: str = "",
    actual_max: str = "",
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    rows = _apply_filters(
        db.query(RedPacket, H5User).join(H5User, H5User.id == RedPacket.user_id),
        date_from, date_to, allocate_status, receive_status, amount_min, amount_max, actual_min, actual_max,
    ).order_by(RedPacket.id.desc()).all()
    return csv_response(
        "红包发放记录.csv",
        ["ID", "EID", "邮箱", "名单姓名", "所属地区", "昵称", "收件人", "手机号", "省份", "城市", "区县", "详细地址",
         "分配金额(元)", "实际打款(元)", "分配状态", "领取状态", "状态", "商户单号", "失败原因", "时间"],
        [
            [r.id, u.eid, u.email, u.roster_name or "", u.roster_region or "", u.nickname, u.name, u.phone,
             u.province, u.city, u.district, u.address,
             f"{r.amount_fen / 100:.2f}",
             f"{(r.actual_amount_fen if r.actual_amount_fen > 0 else r.amount_fen) / 100:.2f}",
             allocate_cn(r), receive_cn(r),
             STATUS_CN.get(r.status, r.status) + ("·已解绑" if r.unbound else ""),
             r.mch_billno, r.err_msg or "",
             r.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.created_at else ""]
            for r, u in rows
        ],
    )
