"""H5 红包：领取状态 + 领取（每人限领一次）。

状态含微信真实领取情况：real 模式下查状态时，对"非终态"记录调微信
查询接口（gethbinfo）同步；已是 已领取(received)/已退回(refunded) 终态
的不再重复调微信。
"""
import random
import threading
import time
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import get_current_user
from ..models import GameScore, H5User, RedPacket, RedpackTier
from ..services import leaderboard as board
from ..services.wechat_redpack import WX_STATUS_MAP, query_redpack, send_redpack
from ..services import wxpay_v3
from ..services.activity_time import status_dict
from ..services.redpack_stock import release_stock, find_record_tier, occupy_issued

router = APIRouter(prefix="/api/h5/redpacket", tags=["h5-redpacket"])

# 非终态：这些状态才需要去微信查实时领取情况
_UNSETTLED = ("pending", "succeeded")

# 好运排行榜前 N 名发实物奖品，不能领红包
PHYSICAL_GIFT_RANK_LIMIT = 30

# 仅 /claim（旧版一步领取接口）仍用它串行；allocate / receive 改为只锁该用户自己的记录行，
# 不再用全局锁——否则一次 receive 调微信转账的几秒会把全站所有红包请求都堵住。
_CLAIM_LOCK = threading.Lock()

# H5 轮询查微信的节流间隔（秒）：同一笔单在这段时间内只查一次微信，
# 防止 1000 人在线轮询 /status 时把线程池全耗在微信查单上、并触发微信限频
WX_QUERY_THROTTLE = 10.0
_wx_query_lock = threading.Lock()
_wx_query_at: dict[str, float] = {}


def _wx_query_allowed(billno: str) -> bool:
    """登记一次「将要查微信」：距上次查单不足节流间隔时返回 False（这次跳过查单）。"""
    now = time.monotonic()
    with _wx_query_lock:
        last = _wx_query_at.get(billno)
        if last is not None and now - last < WX_QUERY_THROTTLE:
            return False
        _wx_query_at[billno] = now
        if len(_wx_query_at) > 5000:  # 防止字典无限增长
            cutoff = now - WX_QUERY_THROTTLE * 6
            for k in [k for k, v in _wx_query_at.items() if v < cutoff]:
                _wx_query_at.pop(k, None)
        return True

# 已分配（含已发起转账待确认收款）的记录：自发红包起 24 小时内仍可继续领取，
# 即使已超过活动/红包领取截止时间（逾期才算自动放弃）
GRACE_HOURS = 24


def _claim_deadline(record: RedPacket | None, activity_end: str = ""):
    """领取截止时间 = min(分配后 24h, 活动结束后 24h)；两者都满足才可继续领取。"""
    if record is None or record.unbound or not record.created_at:
        return None
    d1 = record.created_at + timedelta(hours=GRACE_HOURS)
    d2 = None
    if activity_end:
        try:
            d2 = datetime.strptime(str(activity_end)[:19], "%Y-%m-%d %H:%M:%S") + timedelta(hours=GRACE_HOURS)
        except ValueError:
            d2 = None
    return min(d1, d2) if d2 else d1


def _within_grace(record: RedPacket | None, activity_end: str = "") -> bool:
    """该记录是否仍在领取有效期内：分配后 24h 内 且 活动结束后 24h 内（仅未到账的已分配/已发起记录）。"""
    if record is None or record.unbound:
        return False
    if record.status not in ("allocated", "succeeded", "pending"):
        return False
    dl = _claim_deadline(record, activity_end)
    if dl is None:
        return False
    return datetime.now() < dl


def _claim_expired(record: RedPacket | None, activity_end: str = "") -> bool:
    """已分配待领取（含已发起转账待确认收款）超过领取截止时间仍未领取到账 → 领取超时。"""
    if record is None or record.unbound:
        return False
    if record.status not in ("allocated", "pending", "succeeded"):
        return False
    dl = _claim_deadline(record, activity_end)
    if dl is None:
        return False
    return datetime.now() >= dl


def _reserved_valid_until(record: RedPacket | None, activity_end: str = "") -> str:
    dl = _claim_deadline(record, activity_end)
    return dl.strftime("%Y-%m-%d %H:%M:%S") if dl else ""


def _stock_state(db: Session) -> tuple[int, int]:
    """各档当前可用名额合计、预占（待确认处理中）合计。"""
    tiers = db.query(RedpackTier).all()
    left = sum(max(0, int(t.limit_count) - int(t.issued_count) - int(t.reserved_count)) for t in tiers)
    reserved = sum(int(t.reserved_count) for t in tiers)
    return left, reserved


def _has_played(user: H5User, db: Session) -> bool:
    """是否完成过一场活动期内的游戏（有计榜成绩记录）——领红包的前置条件。"""
    return (
        db.query(GameScore.id)
        .filter(GameScore.user_id == user.id, GameScore.counted.is_(True))
        .first()
        is not None
    )


def _rank_info(user: H5User, db: Session) -> tuple[int | None, bool]:
    """按个人最佳计榜成绩算当前名次（与排行榜同口径，取排行榜缓存快照）；前 N 名只能领实物。"""
    for i, r in enumerate(board.get_board(db)):
        if r[0] == user.id:
            return i + 1, (i + 1) <= PHYSICAL_GIFT_RANK_LIMIT
    return None, False


def sync_wx_status(record: RedPacket | None, db: Session, force: bool = False) -> RedPacket | None:
    """把非终态记录的 status 同步成微信侧真实状态（real 模式且商户单号有效时）。

    force=False 时对同一笔单按 WX_QUERY_THROTTLE 秒节流，避免 H5 轮询反复调微信。
    """
    if (
        record is None
        or settings.REDPACK_MODE != "real"
        or record.status not in _UNSETTLED
        or not record.mch_billno
        or record.mch_billno.startswith("MOCK")
    ):
        return record

    # 商家转账(APIv3)：用商户单号查转账单（同一笔单节流：间隔内不重复调微信，force=True 可跳过节流）
    if not force and not _wx_query_allowed(record.mch_billno):
        return record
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
        # 退回/失败：先按旧状态（pending 预占 / succeeded 已发放）释放名额
        if mapped in ("failed", "refunded"):
            release_stock(db, record)
        record.status = mapped
        db.add(record)
        db.commit()
    return record


def _status_dict(record: RedPacket | None, user: H5User, db: Session) -> dict:
    st = status_dict(db)
    act_end = st["times"].get("activity_end", "")
    rank, physical_gift = _rank_info(user, db)
    grace = _within_grace(record, act_end)
    expired = _claim_expired(record, act_end)
    stock_left, reserved = _stock_state(db)
    return {
        "enabled": (st["redpack"] == "ongoing" or grace) and not expired,  # 已分配超24h领取超时后禁用
        "redpack_phase": st["redpack"],          # before | ongoing | ended
        "grace": grace,                          # 已分配/已发红包且在24小时有效期内（截止后仍可领）
        "grace_until": _reserved_valid_until(record, act_end) if grace else "",
        "claim_expired": expired,                # 已分配待领取但超过24小时未领取（领取超时）
        "claim_expired_at": _reserved_valid_until(record, act_end) if expired else "",
        "stock_left": stock_left,                # 各档剩余可分配名额
        "sold_out": stock_left <= 0 and reserved <= 0,   # 红包已全部发完
        "rank": rank,                            # 当前排行榜名次（未打分为 None）
        "physical_gift": physical_gift,          # 是否实物奖获得者（可兼得，不影响领红包）
        "rank_limit": PHYSICAL_GIFT_RANK_LIMIT,
        "has_played": _has_played(user, db),     # 是否完成过一场游戏（未玩不可领红包）
        "redpack_times": {
            "start": st["times"].get("redpack_start", ""),
            "end": st["times"].get("redpack_end", ""),
        },
        "amount_fen": record.amount_fen if record else 0,   # 未分配时为 0，分配后才有金额
        "mode": settings.REDPACK_MODE,
        "provider": settings.REDPACK_PROVIDER,
        # 两个维度：是否分配、是否到账（仅微信确认收款 SUCCESS=received 才算已领取）
        "allocated": record is not None,
        "received": record is not None and record.status == "received",
        "claimed": record is not None and record.status == "received",  # 兼容旧字段=已领取(真到账)
        "status": record.status if record else "",
        "claimed_at": record.created_at.strftime("%Y-%m-%d %H:%M:%S") if record and record.created_at else "",
        # 已受理未到账时带上重新拉起收款页所需信息
        "package_info": (record.package_info if record and record.status in ("pending", "succeeded") else "") or "",
        "mch_id": settings.REDPACK_MCH_ID,
        "appid": settings.WX_APPID,
    }


@router.get("/status")
def status(force: bool = False, user: H5User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = db.query(RedPacket).filter(RedPacket.user_id == user.id, RedPacket.unbound.is_(False)).first()
    # force=1：H5 从微信收款页返回/回到前台时跳过节流，立刻查一次微信真实状态
    record = sync_wx_status(record, db, force=force)
    return _status_dict(record, user, db)


def _draw_tier(db: Session) -> RedpackTier:
    """按各档设置的「概率」加权抽一档，并在同一事务内预占该档 1 个名额。

    概率与剩余数量无关：只要该档还有名额，抽中概率就是后台设定的 prob（百分比）；
    个数用完的档位（可用 = 0）直接排除，不再抽中，剩余档位按各自 prob 的比例自动分摊。
    行锁（FOR UPDATE）保证并发下已发放+预占不超过各档上限。库存不足抛 400（不建订单）。
    """
    tiers = (
        db.query(RedpackTier)
        .order_by(RedpackTier.id)
        .with_for_update()
        .all()
    )
    if not tiers:
        raise HTTPException(500, "红包档位未初始化")

    avail_tiers = []
    for t in tiers:
        left = int(t.limit_count) - int(t.issued_count) - int(t.reserved_count)
        if left > 0:
            avail_tiers.append(t)

    if not avail_tiers:
        reserved = sum(int(t.reserved_count) for t in tiers)
        # 还有名额被预占、尚未确认为已发放 → 稍后再试；否则真的发完了
        if reserved > 0:
            raise HTTPException(400, "请稍后再试")
        raise HTTPException(400, "红包已领完")

    weights = [max(0, int(t.prob)) for t in avail_tiers]
    if sum(weights) <= 0:
        # 仍有名额的档位概率全为 0 → 实际无可抽中的档位
        raise HTTPException(400, "红包已领完")

    # 按概率加权抽档（random.choices 内部按权重和归一化，即剩余档位按原概率比例分摊）
    chosen = random.choices(avail_tiers, weights=weights, k=1)[0]
    chosen.reserved_count = int(chosen.reserved_count) + 1
    db.add(chosen)
    db.commit()
    return chosen


def _release_reservation(db: Session, tier: RedpackTier) -> None:
    """发放确认失败时，释放一次预占（仅未确认为已发放时）。

    用原子 SQL 自减，避免多个请求并发"读出来减一再写回"丢更新导致预占泄漏。
    """
    db.execute(
        text("UPDATE redpack_tiers SET reserved_count = GREATEST(reserved_count - 1, 0) WHERE id = :tid"),
        {"tid": tier.id},
    )
    db.commit()


def _confirm_issued(db: Session, tier: RedpackTier) -> None:
    """预占转已发放（原子 SQL，避免并发更新互相覆盖）。"""
    db.execute(
        text("UPDATE redpack_tiers SET reserved_count = GREATEST(reserved_count - 1, 0), "
             "issued_count = issued_count + 1 WHERE id = :tid"),
        {"tid": tier.id},
    )
    db.commit()


@router.post("/allocate")
def allocate(user: H5User = Depends(get_current_user), db: Session = Depends(get_db)):
    """第一步·分配红包：抽档、确定金额、占用库存；不转账。

    幂等：已分配未领取直接返回已有金额；已领取返回当前状态。
    分配后状态为 allocated（已分配、未领取），点弹层 X 关闭也保留名额。
    并发：不再用进程全局锁；同一用户靠记录行锁 + 部分唯一索引兜底，不同用户之间只有 _draw_tier 的档位行锁短暂串行。
    """
    st = status_dict(db)
    # 锁住该用户已有的红包记录行（不同用户互不阻塞）；无记录时锁不到，靠下面的唯一索引兜底
    record = (
        db.query(RedPacket)
        .filter(RedPacket.user_id == user.id, RedPacket.unbound.is_(False))
        .with_for_update()
        .first()
    )
    act_end = st["times"].get("activity_end", "")
    if _claim_expired(record, act_end):
        raise HTTPException(400, "红包超过24小时未领取，领取超时。")
    grace = _within_grace(record, act_end)
    if not grace:
        if st["redpack"] == "before":
            raise HTTPException(400, f"红包尚未开放，{st['times']['redpack_start']} 开始")
        if st["redpack"] == "ended":
            raise HTTPException(400, "本次红包领取已结束")
        if not _has_played(user, db):
            raise HTTPException(400, "请先完成一场游戏后再领取红包")
    # 已领取/处理中：幂等返回，不重复占用库存
    if record and record.status in ("succeeded", "received", "pending"):
        return _status_dict(record, user, db)
    # 已分配未领取：幂等返回已有金额
    if record and record.status == "allocated":
        return _status_dict(record, user, db)

    # failed：转账失败时不占名额；重试时按原档位重新占用名额并复用已分配金额
    if record and record.status == "failed":
        tier = find_record_tier(db, record)
        if tier is not None:
            record.status = "allocated"
            record.err_msg = ""
            occupy_issued(db, record, tier)
            db.commit()
            return _status_dict(record, user, db)

    # 无记录：新建；refunded：复用原记录（部分唯一索引下同一用户只能有一条未解绑记录）
    tier = _draw_tier(db)
    amount = int(tier.amount_fen)
    if record is None:
        record = RedPacket(user_id=user.id, amount_fen=amount, tier_id=tier.id, status="allocated")
    else:  # refunded 等其它终态：复用原行，换新金额重新分配
        record.amount_fen = amount
        record.tier_id = tier.id
        record.status = "allocated"
        record.err_msg = ""
        record.mch_billno = ""
        record.wx_status = ""
        record.package_info = ""
    db.add(record)
    try:
        db.commit()
    except IntegrityError:
        # 同一用户并发双击：另一个请求已先插入（部分唯一索引 uq_redpack_user_once 拦下）
        db.rollback()
        _release_reservation(db, tier)  # 释放本次多抽的预占，避免名额泄漏
        record = db.query(RedPacket).filter(RedPacket.user_id == user.id, RedPacket.unbound.is_(False)).first()
        if record is None:
            raise HTTPException(400, "请稍后再试")
        return _status_dict(record, user, db)
    _confirm_issued(db, tier)   # 分配即占用名额（与是否领取无关）
    return _status_dict(record, user, db)


@router.post("/receive")
def receive(user: H5User = Depends(get_current_user), db: Session = Depends(get_db)):
    """第二步·领取红包：对已分配的记录发起转账；转账受理成功即视为已领取。

    不加进程全局锁：只锁当前用户自己的记录行（FOR UPDATE），
    同一用户并发双击只会发起一笔转账，不同用户之间不互相阻塞。
    """
    return _receive(user, db)


def _receive(user: H5User, db: Session) -> dict:
    st = status_dict(db)
    record = (
        db.query(RedPacket)
        .filter(RedPacket.user_id == user.id, RedPacket.unbound.is_(False))
        .with_for_update()
        .first()
    )
    act_end = st["times"].get("activity_end", "")
    if _claim_expired(record, act_end):
        raise HTTPException(400, "红包超过24小时未领取，领取超时。")
    grace = _within_grace(record, act_end)
    if not grace:
        if st["redpack"] == "before":
            raise HTTPException(400, f"红包尚未开放，{st['times']['redpack_start']} 开始")
        if st["redpack"] == "ended":
            raise HTTPException(400, "本次红包领取已结束")
        if not _has_played(user, db):
            raise HTTPException(400, "请先完成一场游戏后再领取红包")

    # 已领取/处理中：幂等返回
    if record and record.status in ("succeeded", "received", "pending"):
        return _status_dict(record, user, db)
    if not record or record.status != "allocated":
        raise HTTPException(400, "请先分配红包")

    amount = int(record.amount_fen)
    # 测试期真实打款金额：>0 时用固定测试额，但记录/库存/展示仍按抽档金额 amount
    transfer_amount = settings.REDPACK_TEST_TRANSFER_FEN or amount

    # 测试模式：不打款，直接视为到账（mock 无微信收款页，用 received 表示已领取）
    if settings.REDPACK_MODE == "mock":
        record.status = "received"
        record.mch_billno = "MOCK" + datetime.now().strftime("%Y%m%d%H%M%S")
        record.actual_amount_fen = 0
        db.add(record)
        db.commit()
        return _status_dict(record, user, db)

    if not user.openid:
        raise HTTPException(400, "该账号未绑定微信，无法领取红包")

    # 商家转账(APIv3)：转账受理成功即标记已领取，返回 package_info 拉起收款页
    # 测试期用固定测试额打款；分配金额/库存/后台记录仍按抽档金额
    if settings.REDPACK_PROVIDER == "transfer":
        # 实际打款额 = 本次真实传给微信转账接口的金额；无论成功失败都记录
        record.actual_amount_fen = transfer_amount
        result, err = wxpay_v3.create_transfer(openid=user.openid, amount_fen=transfer_amount, user_id=user.id)
        if err:
            release_stock(db, record)   # 当前仍是 allocated，回退已占用的已发放名额
            record.status = "failed"
            record.err_msg = err[:250]
            if result.get("out_bill_no"):
                record.mch_billno = result["out_bill_no"]   # 失败也留商户单号，便于与接口日志核对
            db.add(record)
            db.commit()
            raise HTTPException(502, f"转账失败：{err}")
        record.status = wxpay_v3.WX_STATE_MAP.get(result["state"], "succeeded")
        record.mch_billno = result["out_bill_no"]
        record.wx_status = result["state"]
        record.package_info = result.get("package_info", "")
        record.actual_amount_fen = transfer_amount   # 实际打款额（测试期固定）
        db.add(record)
        db.commit()
        return _status_dict(record, user, db)

    # 现金红包(APIv2)
    billno, err = send_redpack(openid=user.openid, amount_fen=transfer_amount)
    if err:
        release_stock(db, record)
        record.status = "failed"
        record.err_msg = err[:250]
        db.add(record)
        db.commit()
        raise HTTPException(502, f"红包发放失败：{err}")
    record.status = "succeeded"
    record.mch_billno = billno
    record.actual_amount_fen = transfer_amount
    db.add(record)
    db.commit()
    return _status_dict(record, user, db)


@router.post("/claim")
def claim(user: H5User = Depends(get_current_user), db: Session = Depends(get_db)):
    # 串行化：连点 / 并发只放一笔进来，避免同一员工重复领取、重复扣库存
    with _CLAIM_LOCK:
        return _claim(user, db)


def _claim(user: H5User, db: Session) -> dict:
    st = status_dict(db)
    record = db.query(RedPacket).filter(RedPacket.user_id == user.id, RedPacket.unbound.is_(False)).first()
    act_end = st["times"].get("activity_end", "")
    if _claim_expired(record, act_end):
        raise HTTPException(400, "红包超过24小时未领取，领取超时。")
    grace = _within_grace(record, act_end)
    if not grace:
        if st["redpack"] == "before":
            raise HTTPException(400, f"红包尚未开放，{st['times']['redpack_start']} 开始领取")
        if st["redpack"] == "ended":
            raise HTTPException(400, "本次红包领取已结束")
        if not _has_played(user, db):
            raise HTTPException(400, "请先完成一场游戏后再领取红包")
    if record is not None:
        if record.status in ("succeeded", "received"):
            raise HTTPException(400, "您已领取过红包，不能重复领取")
        if record.status == "pending":
            raise HTTPException(400, "红包发放处理中，请稍后刷新查看")
        # failed/refunded：允许重新发放（复用本条记录）

    # 实物奖与红包可兼得：排行榜前 30 名同样可以领取红包，不再按名次拦截。

    # 从 4 档库存按剩余数量加权抽一档，并在同一事务内预占 1 个名额。
    # 库存不足会抛 400，此时不建订单、不改按钮状态。
    tier = _draw_tier(db)
    amount = int(tier.amount_fen)

    record = record or RedPacket(user_id=user.id, amount_fen=amount, tier_id=tier.id, status="pending")
    record.amount_fen = amount
    record.tier_id = tier.id
    record.status = "pending"
    record.err_msg = ""
    db.add(record)
    db.commit()

    # ---- 测试模式：抽中金额并占用库存，但不真实打款 ----
    if settings.REDPACK_MODE == "mock":
        _confirm_issued(db, tier)
        record.status = "succeeded"
        record.mch_billno = "MOCK" + datetime.now().strftime("%Y%m%d%H%M%S")
        db.commit()
        return {
            "ok": True, "amount_fen": amount, "mode": "mock",
            "provider": "mock", "billno": record.mch_billno,
            "claimed_at": record.created_at.strftime("%Y-%m-%d %H:%M:%S") if record.created_at else "",
        }

    # 真实发放需要用户的微信 openid（现金红包是打款到个人零钱，必须有收款方）
    if not user.openid:
        _release_reservation(db, tier)
        record.status = "failed"
        record.err_msg = "未绑定微信 openid，无法发放"
        db.commit()
        raise HTTPException(400, "该账号未绑定微信，无法发放红包（需微信授权登录后重试）")

    # ---- 商家转账(APIv3)：创建转账单，返回 package_info 给前端拉起确认收款页 ----
    if settings.REDPACK_PROVIDER == "transfer":
        result, err = wxpay_v3.create_transfer(openid=user.openid, amount_fen=amount, user_id=user.id)
        if err:
            _release_reservation(db, tier)
            record.status = "failed"
            record.err_msg = err[:250]
            if result.get("out_bill_no"):
                record.mch_billno = result["out_bill_no"]   # 失败也留商户单号，便于与接口日志核对
            db.commit()
            raise HTTPException(502, f"转账失败：{err}")
        _confirm_issued(db, tier)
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
        _release_reservation(db, tier)
        record.status = "failed"
        record.err_msg = err[:250]
        db.commit()
        raise HTTPException(502, f"红包发放失败：{err}")
    _confirm_issued(db, tier)
    record.status = "succeeded"
    record.mch_billno = billno
    db.commit()
    return {"ok": True, "amount_fen": amount, "mode": settings.REDPACK_MODE,
            "provider": "cash", "billno": billno,
            "claimed_at": record.created_at.strftime("%Y-%m-%d %H:%M:%S") if record.created_at else ""}
