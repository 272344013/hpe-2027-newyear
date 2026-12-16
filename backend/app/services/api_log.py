"""微信接口调用日志：把每次请求/响应的完整信息落库，便于排查。"""
import json
from typing import Any

from ..database import SessionLocal
from ..models import WxApiLog


def _dump(obj: Any) -> str:
    if isinstance(obj, str):
        return obj
    try:
        return json.dumps(obj, ensure_ascii=False)
    except Exception:
        return str(obj)


def log_call(
    api: str,
    request: Any,
    response: Any,
    ok: bool = True,
    err_msg: str = "",
    user_id: int | None = None,
    mch_billno: str = "",
) -> None:
    """独立 session 写日志，避免影响主业务事务；日志写失败不影响主流程。"""
    db = SessionLocal()
    try:
        db.add(WxApiLog(
            api=api,
            user_id=user_id,
            mch_billno=mch_billno,
            request=_dump(request),
            response=_dump(response),
            ok=bool(ok),
            err_msg=err_msg or "",
        ))
        db.commit()
    except Exception:
        db.rollback()
    finally:
        db.close()
