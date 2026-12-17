"""红包库存回退：后台删除红包记录时，把预占/已发放计数还回对应档位。

档位按金额匹配（红包记录本身不存 tier_id）；若后台改过档位金额导致匹配不到，
则跳过回退，避免误改其它档位。
"""
from sqlalchemy.orm import Session

from ..models import RedPacket, RedpackTier


def release_stock(db: Session, rec: RedPacket) -> None:
    """按记录状态回退 1 个名额。failed 记录在发放失败时已释放预占，不再回退。"""
    tier = db.query(RedpackTier).filter(RedpackTier.amount_fen == rec.amount_fen).first()
    if tier is None:
        return
    if rec.status == "pending":
        tier.reserved_count = max(0, int(tier.reserved_count) - 1)
    elif rec.status in ("allocated", "failed", "succeeded", "received", "refunded"):
        # 分配即占用名额（allocated 已 confirm_issued）；转账失败仍占用，供重试
        tier.issued_count = max(0, int(tier.issued_count) - 1)
    else:
        return
    db.add(tier)
