"""红包库存回退与校准。

红包记录在分配时保存 tier_id（占用的档位），删除/退回/重新领取按 tier_id 精确回退，
避免后台修改档位金额后按金额找不到档位导致名额永久占用。
老记录 tier_id 为空时才回退到按 amount_fen 匹配。

占用口径（与 h5_redpacket / admin stats 一致）：
  pending                     → 占 reserved_count（预占）
  allocated/succeeded/received → 占 issued_count（已发放）
  failed/refunded             → 不占名额（失败/退回时已释放）
"""
from sqlalchemy.orm import Session

from ..models import RedPacket, RedpackTier

# 占已发放名额的状态
ISSUED_STATES = ("allocated", "succeeded", "received")


def find_record_tier(db: Session, rec: RedPacket) -> RedpackTier | None:
    """定位记录占用的档位：优先 tier_id，缺失时按金额兜底并回填 tier_id。"""
    tier = None
    if rec.tier_id:
        tier = db.query(RedpackTier).filter(RedpackTier.id == rec.tier_id).first()
    if tier is None:
        tier = db.query(RedpackTier).filter(RedpackTier.amount_fen == rec.amount_fen).first()
        if tier is not None:
            rec.tier_id = tier.id
            db.add(rec)
    return tier


def release_stock(db: Session, rec: RedPacket) -> None:
    """按记录当前状态回退 1 个名额：pending 回退预占，allocated/succeeded/received 回退已发放；
    failed/refunded 本来就未占用，不重复回退。"""
    if rec.status == "pending":
        tier = find_record_tier(db, rec)
        if tier is None:
            return
        tier.reserved_count = max(0, int(tier.reserved_count) - 1)
        db.add(tier)
        return
    if rec.status in ISSUED_STATES:
        tier = find_record_tier(db, rec)
        if tier is None:
            return
        tier.issued_count = max(0, int(tier.issued_count) - 1)
        db.add(tier)
        return


def occupy_issued(db: Session, rec: RedPacket, tier: RedpackTier) -> None:
    """新分配/重试占用一次已发放名额（按记录保存的 tier_id）。"""
    rec.tier_id = tier.id
    tier.issued_count = int(tier.issued_count) + 1
    db.add(rec)
    db.add(tier)


def recalibrate_tiers(db: Session) -> list[dict]:
    """按现有红包记录重算各档已发放/预占计数（用于清理历史脏计数/金额改动遗留）。

    返回整理后的各档库存快照。
    """
    tiers = db.query(RedpackTier).order_by(RedpackTier.id).all()
    for t in tiers:
        t.issued_count = 0
        t.reserved_count = 0
    by_id = {t.id: t for t in tiers}

    for rec in db.query(RedPacket).all():
        tier = by_id.get(rec.tier_id) if rec.tier_id else None
        if tier is None:
            tier = next((t for t in tiers if t.amount_fen == rec.amount_fen), None)
            if tier is not None:
                rec.tier_id = tier.id
                db.add(rec)
        if tier is None:
            continue
        if rec.status == "pending":
            tier.reserved_count = int(tier.reserved_count) + 1
        elif rec.status in ISSUED_STATES:
            tier.issued_count = int(tier.issued_count) + 1

    for t in tiers:
        db.add(t)
    db.commit()
    return [
        {
            "id": t.id,
            "amount_fen": t.amount_fen,
            "limit_count": t.limit_count,
            "issued_count": t.issued_count,
            "reserved_count": t.reserved_count,
            "available": max(0, int(t.limit_count) - int(t.issued_count) - int(t.reserved_count)),
        }
        for t in tiers
    ]
