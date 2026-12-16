"""微信接口调用日志（后台查看）。"""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..csv_utils import csv_response
from ..database import get_db
from ..deps import get_current_admin
from ..models import H5User, WxApiLog

router = APIRouter(prefix="/api/admin/wxlogs", tags=["admin-wxlogs"])


@router.get("")
def list_logs(
    page: int = 1,
    size: int = Query(50, le=500),
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    q = db.query(WxApiLog, H5User).outerjoin(H5User, H5User.id == WxApiLog.user_id)
    total = q.count()
    rows = q.order_by(WxApiLog.id.desc()).offset((page - 1) * size).limit(size).all()
    return {
        "total": total, "page": page, "size": size,
        "list": [
            {
                "id": log.id, "api": log.api,
                "eid": u.eid if u else "", "email": u.email if u else "",
                "roster_name": (u.roster_name or "") if u else "",
                "roster_region": (u.roster_region or "") if u else "",
                "name": u.name if u else "",
                "mch_billno": log.mch_billno, "ok": log.ok,
                "request": log.request, "response": log.response, "err_msg": log.err_msg,
                "created_at": log.created_at.strftime("%Y-%m-%d %H:%M:%S") if log.created_at else "",
            }
            for log, u in rows
        ],
    }


@router.get("/export")
def export_logs(
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(WxApiLog, H5User).outerjoin(H5User, H5User.id == WxApiLog.user_id)
        .order_by(WxApiLog.id.desc()).all()
    )
    return csv_response(
        "微信接口调用日志.csv",
        ["ID", "EID", "邮箱", "名单姓名", "所属地区", "接口", "姓名", "商户单号", "成功", "请求", "响应", "错误信息", "时间"],
        [
            [log.id, u.eid if u else "", u.email if u else "",
             (u.roster_name or "") if u else "", (u.roster_region or "") if u else "",
             log.api, u.name if u else "",
             log.mch_billno, "是" if log.ok else "否", log.request, log.response, log.err_msg,
             log.created_at.strftime("%Y-%m-%d %H:%M:%S") if log.created_at else ""]
            for log, u in rows
        ],
    )
