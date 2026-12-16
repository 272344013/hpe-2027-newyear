"""后台登录日志：H5 用户每次登录都记录一条（含是否首次访问），可查询。逻辑照 health2026。"""
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..csv_utils import csv_response
from ..database import get_db
from ..deps import get_current_admin
from ..models import AdminUser, H5User, LoginLog

router = APIRouter(prefix="/api/admin", tags=["admin-login-logs"])


def _apply_filters(q, keyword: str, date_from: str, date_to: str, is_first: int | None = None):
    if keyword.strip():
        kw = f"%{keyword.strip()}%"
        q = q.filter((H5User.name.ilike(kw)) | (H5User.eid.ilike(kw)) | (H5User.email.ilike(kw)))
    if date_from:
        try:
            d = date.fromisoformat(date_from)
        except ValueError:
            raise HTTPException(400, "开始日期格式应为 YYYY-MM-DD")
        q = q.filter(LoginLog.created_at >= datetime.combine(d, time.min))
    if date_to:
        try:
            d = date.fromisoformat(date_to)
        except ValueError:
            raise HTTPException(400, "结束日期格式应为 YYYY-MM-DD")
        # 结束日期含当天：小于 次日 00:00
        q = q.filter(LoginLog.created_at < datetime.combine(d, time.min) + timedelta(days=1))
    if is_first is not None:
        q = q.filter(LoginLog.is_first == (is_first == 1))
    return q


@router.get("/login-logs")
def list_login_logs(
    keyword: str = "",
    date_from: str = "",
    date_to: str = "",
    is_first: int | None = None,  # 1=仅首次访问 0=仅非首次 None=全部
    page: int = 1,
    size: int = Query(20, le=500),
    _: AdminUser = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    q = _apply_filters(
        db.query(LoginLog, H5User).join(H5User, H5User.id == LoginLog.user_id),
        keyword, date_from, date_to, is_first,
    )
    total = q.count()
    rows = (
        q.order_by(LoginLog.created_at.desc(), LoginLog.id.desc())
        .offset((page - 1) * size).limit(size).all()
    )
    return {
        "total": total, "page": page, "size": size,
        "list": [
            {
                "id": log.id,
                "eid": u.eid, "email": u.email or "",
                "roster_name": u.roster_name or "", "roster_region": u.roster_region or "",
                "nickname": u.nickname or "", "name": u.name, "phone": u.phone or "",
                "province": u.province or "", "city": u.city or "", "district": u.district or "",
                "address": u.address or "",
                "created_at": log.created_at.strftime("%Y-%m-%d %H:%M:%S") if log.created_at else "",
                "is_first": log.is_first,
            }
            for log, u in rows
        ],
    }


@router.get("/login-logs/export")
def export_login_logs(
    keyword: str = "",
    date_from: str = "",
    date_to: str = "",
    is_first: int | None = None,
    _: AdminUser = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """按当前筛选条件导出登录记录。"""
    q = _apply_filters(
        db.query(LoginLog, H5User).join(H5User, H5User.id == LoginLog.user_id),
        keyword, date_from, date_to, is_first,
    )
    rows = q.order_by(LoginLog.created_at.desc(), LoginLog.id.desc()).all()
    return csv_response(
        "登录记录.csv",
        ["EID", "邮箱", "名单姓名", "所属地区", "昵称", "收件人", "手机号", "省份", "城市", "区县", "详细地址", "登录时间", "是否首次访问"],
        [
            [u.eid, u.email or "", u.roster_name or "", u.roster_region or "",
             u.nickname, u.name, u.phone or "",
             u.province, u.city, u.district, u.address,
             log.created_at.strftime("%Y-%m-%d %H:%M:%S") if log.created_at else "",
             "是" if log.is_first else "否"]
            for log, u in rows
        ],
    )
