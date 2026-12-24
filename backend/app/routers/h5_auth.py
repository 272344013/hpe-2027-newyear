"""H5 登录/当前身份。

当前版本：凭 EID+邮箱 登录（名单由后台导入）。
后续微信授权版：/api/h5/login 改为接收 openid（公众号网页授权 code 换取），
本路由的用户匹配逻辑可直接复用。
"""
import logging
import re
from datetime import datetime
from urllib.parse import quote

import requests
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import get_current_user
from ..models import GameScore, H5User, LoginLog, RedPacket
from ..security import create_access_token

logger = logging.getLogger("hpe.wechat")

router = APIRouter(prefix="/api/h5", tags=["h5-auth"])

_PHONE_RE = re.compile(r"^1[3-9]\d{9}$")


def _user_dict(u: H5User) -> dict:
    return {
        "id": u.id, "eid": u.eid, "email": u.email,
        "nickname": u.nickname, "name": u.name, "phone": u.phone,
        "province": u.province, "city": u.city, "district": u.district, "address": u.address,
        "dept": u.dept, "openid": u.openid,
        "openid_appid": u.openid_appid,
        "wx_appid": settings.WX_APPID,  # 当前生效公众号，前端据此判断是否需要重新授权
    }


class LoginIn(BaseModel):
    eid: str
    email: str
    nickname: str = ""


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    # 400 而非 401：前端把 401 统一当"登录已过期"，用 400 让文案原样透传
    nickname = body.nickname.strip()
    if not nickname:
        raise HTTPException(400, "请填写昵称")
    if len(nickname) > 16:
        raise HTTPException(400, "昵称需在 16 个字符以内")
    eid = body.eid.strip()
    email = body.email.strip()
    # 异常提示区分：EID 无效 / 邮箱不匹配，分别提示对应原因
    by_eid = db.query(H5User).filter(H5User.eid == eid).first()
    if by_eid is None or not by_eid.is_active:
        raise HTTPException(400, "EID 无效，请联系管理员确认名单")
    user = db.query(H5User).filter(
        H5User.eid == eid, H5User.email == email,
    ).first()
    if user is None:
        raise HTTPException(400, "邮箱与 EID 不匹配，请核对后重试")
    is_first = user.last_login_at is None
    user.last_login_at = datetime.now()
    # 昵称：登录页必填，回填到用户
    user.nickname = nickname
    db.add(LoginLog(user_id=user.id, is_first=is_first))
    db.commit()
    return {
        "token": create_access_token(f"user:{user.id}"),
        "user": _user_dict(user),
    }


@router.post("/account/reset")
def reset_account(user: H5User = Depends(get_current_user), db: Session = Depends(get_db)):
    """一键清理当前用户数据（客服/测试用，reset.html 调用）：
    1) 删除登录记录(login_logs)并把最近登录时间清空 → 下次登录视为首次登录；
    2) 删除全部游戏成绩(game_scores)；
    3) 最新一条红包记录解绑(unbound=True) → 可重新领取红包（记录保留，库存不回退）。"""
    logs = (
        db.query(LoginLog)
        .filter(LoginLog.user_id == user.id)
        .delete(synchronize_session=False)
    )
    scores = (
        db.query(GameScore)
        .filter(GameScore.user_id == user.id)
        .delete(synchronize_session=False)
    )
    rp = (
        db.query(RedPacket)
        .filter(RedPacket.user_id == user.id)
        .order_by(RedPacket.id.desc())
        .first()
    )
    unbind = False
    if rp is not None and not rp.unbound:
        rp.unbound = True
        db.add(rp)
        unbind = True
    user.last_login_at = None
    db.add(user)
    db.commit()
    logger.info("account reset: user=%s logs=%s scores=%s unbind=%s", user.id, logs, scores, unbind)
    return {"ok": True, "user_id": user.id, "login_logs": int(logs), "scores": int(scores),
            "redpacket_unbound": unbind, "redpacket_id": rp.id if rp is not None else None}


@router.get("/me")
def me(user: H5User = Depends(get_current_user)):
    return _user_dict(user)


class ProfileIn(BaseModel):
    """个人信息录入：全部必填（昵称在登录页填，不在此页改）。"""
    name: str = ""
    phone: str = ""
    province: str = ""
    city: str = ""
    district: str = ""
    address: str = ""


@router.put("/profile")
def save_profile(body: ProfileIn, user: H5User = Depends(get_current_user), db: Session = Depends(get_db)):
    """H5 个人信息页保存（只更新本人，全字段必填 + 手机号格式校验）。"""
    labels = {
        "name": "姓名", "phone": "手机号",
        "province": "省份", "city": "城市", "district": "区县", "address": "详细地址",
    }
    values: dict[str, str] = {}
    for k, label in labels.items():
        v = getattr(body, k).strip()
        if not v:
            raise HTTPException(400, f"请填写{label}")
        values[k] = v
    if not _PHONE_RE.match(values["phone"]):
        raise HTTPException(400, "手机号格式不正确（应为 11 位数字）")
    for k, v in values.items():
        setattr(user, k, v)
    db.commit()
    return _user_dict(user)


# ---------------- 微信网页授权（内网穿透域名下测 openid） ----------------
@router.get("/wechat/authorize-url")
def wechat_authorize_url():
    """返回微信 OAuth 授权跳转地址。回调域名须与公众号后台"网页授权域名"一致。"""
    if not settings.WX_APPID or not settings.WX_OAUTH_REDIRECT:
        raise HTTPException(400, "未配置 WX_APPID / WX_OAUTH_REDIRECT")
    redirect_uri = quote(settings.WX_OAUTH_REDIRECT, safe="")
    return {
        "url": (
            "https://open.weixin.qq.com/connect/oauth2/authorize"
            f"?appid={settings.WX_APPID}&redirect_uri={redirect_uri}"
            "&response_type=code&scope=snsapi_base&state=hpe2027#wechat_redirect"
        )
    }


class CodeIn(BaseModel):
    code: str


@router.post("/wechat/exchange")
def wechat_exchange(body: CodeIn, user: H5User = Depends(get_current_user), db: Session = Depends(get_db)):
    """用授权回调带回的 code 换 openid，写入当前登录用户。"""
    if not settings.WX_APPID or not settings.WX_APP_SECRET:
        raise HTTPException(400, "未配置 WX_APPID / WX_APP_SECRET")
    resp = requests.get(
        "https://api.weixin.qq.com/sns/oauth2/access_token",
        params={
            "appid": settings.WX_APPID,
            "secret": settings.WX_APP_SECRET,
            "code": body.code,
            "grant_type": "authorization_code",
        },
        timeout=10,
    )
    data = resp.json()
    openid = data.get("openid")
    if not openid:
        logger.warning("wechat oauth exchange failed user=%s resp=%s", user.id, data)
        raise HTTPException(400, f"微信授权失败：{data.get('errmsg') or data}")
    # 不限制同一微信绑定多个账号（方便测试：一个微信可登录多个 EID 账号）
    user.openid = openid
    user.openid_appid = settings.WX_APPID   # 记录该 openid 属于哪个公众号
    db.commit()
    logger.info("wechat openid bound: user=%s openid=%s", user.id, openid)
    return {"openid": openid, "openid_appid": settings.WX_APPID}
