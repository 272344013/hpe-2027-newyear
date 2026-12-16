"""微信现金红包发放与状态查询（商户平台 API v2）。

发红包接口：https://api.mch.weixin.qq.com/mmpaymkttransfers/sendredpack
查询接口：  https://api.mch.weixin.qq.com/mmpaymkttransfers/gethbinfo
流程（对应客户 PDF 四步截图）：
  后端调用发放接口打款（返回 SUCCESS = 微信已受理，钱已发出待领取）
  → 用户微信「服务通知」收到红包消息 → 点开红包封面
  → 「领取红包」按钮 → 金额入零钱（此时查询接口 status 才变 RECEIVED）
  → 24 小时未领取自动退回商户（RFUNDED）

mock 模式：不调微信，直接返回成功（体验/联调用）。
real 模式：需要 商户号+API密钥+AppID+apiclient_cert.p12 证书。

证书解析用 cryptography 库（pyOpenSSL 新版已移除 load_pkcs12）。
"""
import hashlib
import random
import tempfile
import xml.etree.ElementTree as ET
from datetime import datetime

import requests
from cryptography.hazmat.primitives.serialization import (
    Encoding,
    NoEncryption,
    PrivateFormat,
    pkcs12,
)

from .. import config
from .api_log import log_call

_SEND_URL = "https://api.mch.weixin.qq.com/mmpaymkttransfers/sendredpack"
_QUERY_URL = "https://api.mch.weixin.qq.com/mmpaymkttransfers/gethbinfo"


def _sign(params: dict, key: str) -> str:
    plain = "&".join(f"{k}={params[k]}" for k in sorted(params) if params[k] != "" and k != "sign")
    plain += f"&key={key}"
    return hashlib.md5(plain.encode("utf-8")).hexdigest().upper()


def _to_xml(params: dict) -> str:
    return "<xml>" + "".join(f"<{k}><![CDATA[{v}]]></{k}>" for k, v in params.items()) + "</xml>"


def _parse_xml(text: str) -> dict:
    root = ET.fromstring(text)
    return {child.tag: (child.text or "") for child in root}


def _p12_to_pem_files(p12_path: str, p12_password: str, tmpdir: str) -> tuple[str, str]:
    """把 .p12 证书拆成 临时 cert.pem / key.pem（requests 双向 SSL 需要 PEM 格式）。"""
    with open(p12_path, "rb") as f:
        key, cert, _extra = pkcs12.load_key_and_certificates(f.read(), p12_password.encode())
    if key is None or cert is None:
        raise ValueError("商户证书内容异常（无法解析出私钥/证书）")
    cert_pem = cert.public_bytes(Encoding.PEM)
    key_pem = key.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption())
    cert_file = tempfile.NamedTemporaryFile("wb", suffix=".pem", dir=tmpdir, delete=False)
    key_file = tempfile.NamedTemporaryFile("wb", suffix=".pem", dir=tmpdir, delete=False)
    cert_file.write(cert_pem)
    key_file.write(key_pem)
    cert_file.close()
    key_file.close()
    return cert_file.name, key_file.name


def _call_mch_api(url: str, params: dict, api: str = "") -> dict:
    """带证书请求微信商户接口，返回解析后的 dict；业务失败抛 ValueError（信息可直接展示）。"""
    s = config.settings
    req_log = dict(params)
    openid = req_log.get("re_openid", "")
    if len(openid) > 8:
        req_log["re_openid"] = openid[:4] + "***" + openid[-4:]
    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            cert_pem, key_pem = _p12_to_pem_files(s.REDPACK_CERT_P12, s.REDPACK_MCH_ID, tmpdir)
            resp = requests.post(url, data=_to_xml(params).encode("utf-8"),
                                 cert=(cert_pem, key_pem), timeout=30)
        if resp.status_code != 200:
            raise ValueError(f"微信接口 HTTP {resp.status_code}")
        data = _parse_xml(resp.text)
        log_call(api, req_log, data, ok=True, mch_billno=params.get("mch_billno", ""))
    except Exception as e:
        log_call(api, req_log, {}, ok=False, err_msg=str(e), mch_billno=params.get("mch_billno", ""))
        raise
    if data.get("return_code") != "SUCCESS":
        raise ValueError(f"通信失败：{data.get('return_msg', '')}")
    if data.get("result_code") != "SUCCESS":
        raise ValueError(f"接口失败[{data.get('err_code', '')}]：{data.get('err_code_des', '')}")
    return data


def send_redpack(openid: str, amount_fen: int) -> tuple[str, str]:
    """发放现金红包。返回 (商户单号, 错误信息)；成功时错误信息为空串。"""
    s = config.settings

    if s.REDPACK_MODE == "mock":
        billno = f"MOCK{datetime.now().strftime('%Y%m%d%H%M%S')}{random.randint(1000, 9999)}"
        return billno, ""

    # ---- real 模式 ----
    missing = [
        name for name, val in (
            ("商户号 REDPACK_MCH_ID", s.REDPACK_MCH_ID),
            ("API密钥 REDPACK_MCH_KEY", s.REDPACK_MCH_KEY),
            ("AppID REDPACK_WXAPPID", s.REDPACK_WXAPPID),
            ("客户端IP REDPACK_CLIENT_IP", s.REDPACK_CLIENT_IP),
        ) if not val
    ]
    if missing:
        return "", f"红包配置缺失：{', '.join(missing)}"

    billno = f"{s.REDPACK_MCH_ID[:10]}{datetime.now().strftime('%Y%m%d%H%M%S')}{random.randint(1000, 9999)}"
    params = {
        "nonce_str": hashlib.md5(str(random.random()).encode()).hexdigest(),
        "mch_billno": billno,
        "mch_id": s.REDPACK_MCH_ID,
        "wxappid": s.REDPACK_WXAPPID,
        "send_name": s.REDPACK_SEND_NAME,
        "re_openid": openid,
        "total_amount": str(amount_fen),
        "total_num": "1",
        "wishing": s.REDPACK_WISHING,
        "client_ip": s.REDPACK_CLIENT_IP,
        "act_name": s.REDPACK_ACT_NAME,
        "remark": s.REDPACK_REMARK,
    }
    params["sign"] = _sign(params, s.REDPACK_MCH_KEY)

    try:
        data = _call_mch_api(_SEND_URL, params, api="send_redpack")
    except FileNotFoundError:
        return "", f"商户证书不存在：{s.REDPACK_CERT_P12}"
    except ValueError as e:
        return "", str(e)
    except Exception as e:  # 网络/证书加载异常
        return "", f"请求微信接口异常：{e}"
    return data.get("mch_billno", billno), ""


# 微信侧状态 → 本系统红包状态 映射
WX_STATUS_MAP = {
    "SENDING": "pending",    # 发放中
    "SENT": "succeeded",     # 已发放，等待用户领取
    "RECEIVED": "received",  # 用户已领取入零钱
    "FAILED": "failed",      # 发放失败
    "RFUNDED": "refunded",   # 24小时未领取，已退回商户
}


def query_redpack(billno: str) -> tuple[str, str]:
    """查询红包领取状态。返回 (微信侧状态, 错误信息)。"""
    s = config.settings
    if s.REDPACK_MODE == "mock":
        return "", "mock模式无需查询"

    params = {
        "nonce_str": hashlib.md5(str(random.random()).encode()).hexdigest(),
        "mch_billno": billno,
        "mch_id": s.REDPACK_MCH_ID,
        "appid": s.REDPACK_WXAPPID,
    }
    params["sign"] = _sign(params, s.REDPACK_MCH_KEY)

    try:
        data = _call_mch_api(_QUERY_URL, params, api="query_redpack")
    except FileNotFoundError:
        return "", f"商户证书不存在：{s.REDPACK_CERT_P12}"
    except ValueError as e:
        return "", str(e)
    except Exception as e:
        return "", f"请求微信接口异常：{e}"
    return data.get("status", ""), ""
