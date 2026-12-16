"""后台：活动时间配置（活动 / 游戏 / 红包领取三组起止）。"""
import re

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_admin
from ..services.activity_time import FIELDS, config_dict, get_config, status_dict

router = APIRouter(prefix="/api/admin/config", tags=["admin-config"])

_FMT = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")


@router.get("")
def get_time_config(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    cfg = get_config(db)
    return {"times": config_dict(cfg), "status": status_dict(db)}


@router.put("")
def save_time_config(
    body: dict,
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    cfg = get_config(db)
    for key in FIELDS:
        if key not in body:
            continue
        value = str(body.get(key) or "").strip()
        # 允许留空（不限制），否则必须是 YYYY-MM-DD HH:MM:SS
        if value and not _FMT.match(value):
            raise HTTPException(400, f"{key} 时间格式应为 YYYY-MM-DD HH:MM:SS")
        setattr(cfg, key, value)
    db.add(cfg)
    db.commit()
    db.refresh(cfg)
    return {"ok": True, "times": config_dict(cfg), "status": status_dict(db)}
