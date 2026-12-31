"""系统维护：数据清理（一键清理全部业务数据）。"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_admin
from ..models import GameReject, GameScore, H5User, LoginLog, RedPacket, RedpackTier, WxApiLog

router = APIRouter(prefix="/api/admin/system", tags=["admin-system"])

# 清理顺序：先删有外键引用的业务数据，最后删用户
_CLEAR_TABLES = (
    ("red_packets", RedPacket),
    ("game_rejects", GameReject),
    ("game_scores", GameScore),
    ("login_logs", LoginLog),
    ("wx_api_logs", WxApiLog),
    ("users", H5User),
)


@router.post("/clear-data")
def clear_all_data(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """一键清理：用户管理、登录记录、游戏成绩、红包记录、接口日志的全部数据。

    保留管理员账号、活动时间配置与红包档位配置；红包记录清空后各档「已发放/预占」归零。
    """
    deleted: dict[str, int] = {}
    try:
        for key, model in _CLEAR_TABLES:
            deleted[key] = db.query(model).delete(synchronize_session=False)
        # 全部红包记录已清空：档位占用计数同步归零
        db.query(RedpackTier).update(
            {RedpackTier.issued_count: 0, RedpackTier.reserved_count: 0},
            synchronize_session=False,
        )
        db.commit()
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        raise HTTPException(500, f"清理失败：{exc}") from exc
    return {"ok": True, "deleted": deleted}
