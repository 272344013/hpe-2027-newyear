"""用户名单：后台新增/修改/导入，H5 端用 EID+邮箱 登录（照 health2026 admin_staff 写法）。"""
import csv
import io
import re

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..csv_utils import csv_response
from ..database import get_db
from ..deps import get_current_admin, require_admin
from ..models import GameReject, GameScore, H5User, RedPacket

router = APIRouter(prefix="/api/admin/users", tags=["admin-users"])

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_RE = re.compile(r"^1[3-9]\d{9}$")


def _validate_optional(email: str = "", phone: str = "") -> None:
    """后台字段选填；但填了值就要校验邮箱/手机号格式。"""
    if email and not _EMAIL_RE.match(email):
        raise HTTPException(400, "邮箱格式不正确")
    if phone and not _PHONE_RE.match(phone):
        raise HTTPException(400, "手机号格式不正确（应为 11 位数字）")


_HEADER_ALIASES = {
    "eid": {"eid", "e_id", "员工id", "员工编号", "工号", "userid", "user_id"},
    # 名单导入专用：姓名 / 所属地区（与 H5 自填收件信息隔离）
    "roster_name": {"名单姓名", "员工姓名", "导入姓名", "姓名", "名字", "name"},
    "roster_region": {"所属地区", "地区", "区域", "region", "area"},
    "name": {"收件人", "收件人姓名", "name"},
    "nickname": {"昵称", "nickname", "nick_name"},
    "email": {"邮箱", "企业邮箱", "hpe邮箱", "email", "mail"},
    "phone": {"手机号", "手机", "电话", "phone", "mobile"},
    "province": {"省份", "省", "province"},
    "city": {"城市", "市", "city"},
    "district": {"区县", "区", "district"},
    "address": {"详细地址", "地址", "address"},
    "dept": {"部门", "department", "dept"},
}


class UserIn(BaseModel):
    eid: str = Field(min_length=1, max_length=32)
    email: str = Field(min_length=3, max_length=100)
    # 以下全部选填
    nickname: str = ""
    roster_name: str | None = Field(default=None, max_length=50)    # 名单导入：姓名；None=未传则保留
    roster_region: str | None = Field(default=None, max_length=100)  # 名单导入：所属地区
    name: str = Field(default="", max_length=50)  # H5 自填：收件人
    phone: str = ""
    province: str = ""
    city: str = ""
    district: str = ""
    address: str = ""
    is_active: bool = True


def _dump(u: H5User) -> dict:
    return {
        "id": u.id, "eid": u.eid, "email": u.email,
        "nickname": u.nickname,
        "roster_name": u.roster_name, "roster_region": u.roster_region,
        "name": u.name, "phone": u.phone,
        "province": u.province, "city": u.city, "district": u.district, "address": u.address,
        "openid": u.openid, "is_active": u.is_active,
        "last_login_at": u.last_login_at.strftime("%Y-%m-%d %H:%M") if u.last_login_at else "",
        "created_at": u.created_at.strftime("%Y-%m-%d %H:%M") if u.created_at else "",
    }


@router.get("")
def list_users(
    keyword: str = "",
    page: int = 1,
    size: int = Query(50, le=500),
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    q = db.query(H5User)
    if keyword.strip():
        kw = f"%{keyword.strip()}%"
        q = q.filter(
            (H5User.eid.ilike(kw)) | (H5User.name.ilike(kw)) | (H5User.nickname.ilike(kw))
            | (H5User.roster_name.ilike(kw)) | (H5User.roster_region.ilike(kw))
            | (H5User.email.ilike(kw)) | (H5User.phone.ilike(kw))
            | (H5User.province.ilike(kw)) | (H5User.city.ilike(kw)) | (H5User.district.ilike(kw))
        )
    total = q.count()
    rows = q.order_by(H5User.id.desc()).offset((page - 1) * size).limit(size).all()
    return {"total": total, "page": page, "size": size, "list": [_dump(u) for u in rows]}


@router.get("/export")
def export_users(
    keyword: str = "",
    _: object = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """导出全部（或按关键词筛选后的）用户名单。"""
    q = db.query(H5User)
    if keyword.strip():
        kw = f"%{keyword.strip()}%"
        q = q.filter(
            (H5User.eid.ilike(kw)) | (H5User.name.ilike(kw)) | (H5User.nickname.ilike(kw))
            | (H5User.roster_name.ilike(kw)) | (H5User.roster_region.ilike(kw))
            | (H5User.email.ilike(kw)) | (H5User.phone.ilike(kw))
            | (H5User.province.ilike(kw)) | (H5User.city.ilike(kw)) | (H5User.district.ilike(kw))
        )
    rows = q.order_by(H5User.id.desc()).all()
    return csv_response(
        "用户名单.csv",
        ["ID", "EID", "邮箱", "名单姓名", "所属地区", "昵称", "收件人", "手机号", "省份", "城市", "区县", "详细地址", "openid", "状态", "最新登录", "创建时间"],
        [
            [u.id, u.eid, u.email, u.roster_name, u.roster_region, u.nickname, u.name, u.phone, u.province, u.city, u.district, u.address, u.openid,
             "启用" if u.is_active else "停用",
             u.last_login_at.strftime("%Y-%m-%d %H:%M:%S") if u.last_login_at else "",
             u.created_at.strftime("%Y-%m-%d %H:%M:%S") if u.created_at else ""]
            for u in rows
        ],
    )


@router.get("/template")
def import_template(_: object = Depends(get_current_admin)):
    """批量导入模板：首行表头与导入识别的列名一致，第二行为示例（导入前请删除）。"""
    return csv_response(
        "用户导入模板.csv",
        ["EID", "邮箱", "名单姓名", "所属地区"],
        [["E001", "zhangsan@example.com", "张三", "上海"]],
    )


@router.post("")
def create_user(body: UserIn, _: object = Depends(require_admin), db: Session = Depends(get_db)):
    eid = body.eid.strip()
    email = body.email.strip()
    phone = body.phone.strip()
    roster_name = (body.roster_name or "").strip()
    roster_region = (body.roster_region or "").strip()
    if not roster_name:
        raise HTTPException(400, "名单姓名必填")
    if not roster_region:
        raise HTTPException(400, "所属地区必填")
    _validate_optional(email, phone)
    if db.query(H5User).filter(H5User.eid == eid).first():
        raise HTTPException(400, "该 EID 已存在")
    if db.query(H5User).filter(H5User.email == email).first():
        raise HTTPException(400, "该邮箱已被其他用户使用")
    u = H5User(eid=eid, email=email,
               nickname=body.nickname.strip(),
               roster_name=roster_name, roster_region=roster_region,
               name=body.name.strip(), phone=phone,
               province=body.province.strip(), city=body.city.strip(), district=body.district.strip(),
               address=body.address.strip(), is_active=body.is_active)
    db.add(u)
    db.commit()
    return _dump(u)


@router.put("/{user_id}")
def update_user(user_id: int, body: UserIn, partial: bool = False, _: object = Depends(require_admin), db: Session = Depends(get_db)):
    """partial=true 仅供启停使用，跳过名单必填校验（历史用户名单字段可能为空）。"""
    u = db.query(H5User).filter(H5User.id == user_id).first()
    if u is None:
        raise HTTPException(404, "用户不存在")
    eid = body.eid.strip()
    email = body.email.strip()
    phone = body.phone.strip()
    if not partial:
        if not (body.roster_name or "").strip():
            raise HTTPException(400, "名单姓名必填")
        if not (body.roster_region or "").strip():
            raise HTTPException(400, "所属地区必填")
    _validate_optional(email, phone)
    dup_eid = db.query(H5User).filter(H5User.eid == eid, H5User.id != u.id).first()
    if dup_eid:
        raise HTTPException(400, "该 EID 已被其他用户使用")
    dup_mail = db.query(H5User).filter(H5User.email == email, H5User.id != u.id).first()
    if dup_mail:
        raise HTTPException(400, "该邮箱已被其他用户使用")
    u.eid = eid
    u.email = email
    u.nickname = body.nickname.strip()
    if body.roster_name is not None:
        u.roster_name = body.roster_name.strip()
    if body.roster_region is not None:
        u.roster_region = body.roster_region.strip()
    u.name = body.name.strip()
    u.phone = phone
    u.province = body.province.strip()
    u.city = body.city.strip()
    u.district = body.district.strip()
    u.address = body.address.strip()
    u.is_active = body.is_active
    db.commit()
    return _dump(u)


def _delete_users_only(db: Session, users: list[H5User]) -> tuple[int, int]:
    """只清理用户本身，不动成绩/红包模块的数据。

    已有成绩或红包记录的用户跳过（请在对应模块先清理）；登录日志按外键级联自动删除。
    """
    ids = [u.id for u in users]
    blocked: set[int] = set()
    if ids:
        blocked |= {r.user_id for r in db.query(GameScore.user_id).filter(GameScore.user_id.in_(ids)).all()}
        blocked |= {r.user_id for r in db.query(GameReject.user_id).filter(GameReject.user_id.in_(ids)).all()}
        blocked |= {r.user_id for r in db.query(RedPacket.user_id).filter(RedPacket.user_id.in_(ids)).all()}
    deleted = skipped = 0
    for u in users:
        if u.id in blocked:
            skipped += 1
            continue
        db.delete(u)
        deleted += 1
    db.commit()
    return deleted, skipped


@router.post("/batch-delete")
def batch_delete_users(
    body: dict,
    _: object = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """批量删除选中用户（只删用户本身，已有成绩/红包记录的跳过）。"""
    ids = body.get("ids") if isinstance(body, dict) else None
    if not isinstance(ids, list) or not ids:
        raise HTTPException(400, "请先勾选要删除的用户")
    try:
        ids = [int(x) for x in ids]
    except (TypeError, ValueError):
        raise HTTPException(400, "ids 必须是整数数组")
    users = db.query(H5User).filter(H5User.id.in_(ids)).all()
    deleted, skipped = _delete_users_only(db, users)
    return {"ok": True, "deleted": deleted, "skipped": skipped}


@router.delete("/clear")
def clear_all_users(
    _: object = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """一键清空用户（只清用户本身；已有成绩/红包记录的跳过，请先清理对应模块）。"""
    users = db.query(H5User).all()
    deleted, skipped = _delete_users_only(db, users)
    return {"ok": True, "deleted": deleted, "skipped": skipped}


@router.delete("/{user_id}")
def delete_user(user_id: int, _: object = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.query(H5User).filter(H5User.id == user_id).first()
    if u is None:
        raise HTTPException(404, "用户不存在")
    has_data = db.query(GameScore).filter(GameScore.user_id == u.id).first() or \
        db.query(GameReject).filter(GameReject.user_id == u.id).first() or \
        db.query(RedPacket).filter(RedPacket.user_id == u.id).first()
    if has_data:
        raise HTTPException(400, "该用户已有游戏成绩/红包记录，不能删除（可改为停用）")
    db.delete(u)
    db.commit()
    return {"ok": True}


def _read_rows(filename: str, data: bytes) -> list[dict]:
    """支持 .xlsx / .csv（UTF-8 或 GBK 编码导出都能读）。"""
    name = (filename or "").lower()
    if name.endswith(".xlsx") or name.endswith(".xlsm"):
        from openpyxl import load_workbook

        wb = load_workbook(io.BytesIO(data), data_only=True)
        ws = wb.active
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            return []
        header = [str(c).strip() if c is not None else "" for c in rows[0]]
        return [dict(zip(header, r)) for r in rows[1:] if any(c not in (None, "") for c in r)]
    for enc in ("utf-8-sig", "gbk", "utf-8"):
        try:
            text = data.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise HTTPException(400, "CSV 编码无法识别，请另存为 UTF-8 或直接传 xlsx")
    return [dict(r) for r in csv.DictReader(io.StringIO(text))]


def _pick(row: dict, field: str) -> str:
    for key, val in row.items():
        if key is None:
            continue
        if str(key).strip().lower() in {a.lower() for a in _HEADER_ALIASES[field]}:
            return "" if val is None else str(val).strip()
    return ""


@router.post("/import")
async def import_users(
    file: UploadFile = File(...),
    _: object = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """批量导入：EID/邮箱/名单姓名/所属地区 4 列全部必填（名单字段写入专用字段，与 H5 收件信息隔离）；按 EID upsert。"""
    data = await file.read()
    rows = _read_rows(file.filename or "", data)
    if not rows:
        raise HTTPException(400, "文件里没有数据行")
    created = updated = 0
    errors: list[str] = []
    seen_eids: set[str] = set()
    for idx, row in enumerate(rows, start=2):
        eid = _pick(row, "eid")
        email = _pick(row, "email")
        if not eid:
            errors.append(f"第{idx}行：缺少 EID")
            continue
        if not email or "@" not in email:
            errors.append(f"第{idx}行（{eid}）：邮箱缺失或不合法")
            continue
        if not _EMAIL_RE.match(email):
            errors.append(f"第{idx}行（{eid}）：邮箱格式不正确")
            continue
        mail_owner = db.query(H5User).filter(H5User.email == email).first()
        if mail_owner and mail_owner.eid != eid:
            errors.append(f"第{idx}行（{eid}）：邮箱已被 {mail_owner.eid} 使用")
            continue
        roster_name = _pick(row, "roster_name")
        roster_region = _pick(row, "roster_region")
        if not roster_name:
            errors.append(f"第{idx}行（{eid}）：缺少名单姓名")
            continue
        if not roster_region:
            errors.append(f"第{idx}行（{eid}）：缺少所属地区")
            continue
        if eid in seen_eids:
            errors.append(f"第{idx}行（{eid}）：文件内 EID 重复")
            continue
        seen_eids.add(eid)
        u = db.query(H5User).filter(H5User.eid == eid).first()
        if u:
            u.email = email
            u.roster_name = roster_name
            u.roster_region = roster_region
            u.is_active = True
            updated += 1
        else:
            db.add(H5User(eid=eid, email=email, nickname="", roster_name=roster_name,
                          roster_region=roster_region, name=""))
            created += 1
    db.commit()
    return {"created": created, "updated": updated, "failed": len(errors), "errors": errors[:50]}
