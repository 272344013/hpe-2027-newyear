"""公共依赖：后台账号鉴权 + H5 用户鉴权（结构照 health2026）。"""
from datetime import datetime, timedelta

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .database import get_db
from .models import AdminUser, H5User, LoginLog
from .security import decode_token

_bearer = HTTPBearer(auto_error=False)
_USER_PREFIX = "user:"


def get_current_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> AdminUser:
    if credentials is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "未登录")
    subject = decode_token(credentials.credentials)
    if not subject or subject.startswith(_USER_PREFIX):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "登录已过期")
    admin = db.query(AdminUser).filter(AdminUser.username == subject).first()
    if admin is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "账号不存在")
    return admin


def require_admin(admin: AdminUser = Depends(get_current_admin)) -> AdminUser:
    return admin


def _touch_login_log(db: Session, user: H5User) -> None:
    """登录日志打点（H5 每个页面加载时鉴权都会走到这里）。

    自动登录（本地 token）也记日志，按以下规则去重：
    - 今天没记过 → 记一条；
    - 今天记过、但最近一条已经超过 1 小时 → 再记一条；
    - 1 小时内记过 → 不记。
    """
    now = datetime.now()
    # 行锁串行化同一用户的并发请求：连续快速打开多个页面时，
    # 不加锁会大家都查到「还没记过」然后重复插几条
    db.query(H5User).filter(H5User.id == user.id).with_for_update().first()
    last = (
        db.query(LoginLog)
        .filter(LoginLog.user_id == user.id)
        .order_by(LoginLog.created_at.desc(), LoginLog.id.desc())
        .first()
    )
    if (
        last is not None
        and last.created_at.date() == now.date()
        and now - last.created_at < timedelta(hours=1)
    ):
        db.rollback()  # 只读提前返回：释放行锁
        return
    db.add(LoginLog(user_id=user.id, is_first=user.last_login_at is None))
    db.commit()


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> H5User:
    if credentials is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "请先登录")
    subject = decode_token(credentials.credentials)
    if not subject or not subject.startswith(_USER_PREFIX):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "登录已过期")
    try:
        user_id = int(subject[len(_USER_PREFIX):])
    except ValueError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "登录已过期")
    user = db.query(H5User).filter(H5User.id == user_id).first()
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "账号不存在或已停用")
    _touch_login_log(db, user)
    return user
