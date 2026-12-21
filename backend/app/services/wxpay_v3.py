"""微信支付 APIv3 商家转账（发到用户零钱，红包样式）。

与老版本"现金红包"(APIv2) 并存，通过 REDPACK_PROVIDER=transfer|cash 切换。

流程：
  1. 后端 POST /v3/fund-app/mch-transfer/transfer-bills 创建转账单
     → 返回 state=WAIT_USER_CONFIRM + package_info
  2. 前端 H5 用 WeixinJSBridge.invoke('requestMerchantTransfer', {mchId, appId, package})
     拉起微信官方确认收款页（红包样式），用户点确认 → 入零钱
  3. 后端主动查单 GET /v3/fund-app/mch-transfer/transfer-bills/out-bill-no/{no} 同步状态
     （不用回调通知，因此不需要 APIv3 密钥解密）

签名：WECHATPAY2-SHA256-RSA2048，用商户 API 私钥(apiclient_key.pem) 对
      HTTP方法\nURL路径\n时间戳\n随机串\n报文主体\n 做 RSA-SHA256 签名。
证书序列号从 apiclient_cert.pem 读取。
"""
import base64
import hashlib
import random
import string
import time
from datetime import datetime

import requests
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

from .. import config
from .api_log import log_call

_BASE = "https://api.mch.weixin.qq.com"
_CREATE_PATH = "/v3/fund-app/mch-transfer/transfer-bills"

# 微信侧状态 → 本系统状态
WX_STATE_MAP = {
    "ACCEPTED": "pending",
    "PROCESSING": "pending",
    "WAIT_USER_CONFIRM": "succeeded",  # 已发放，等待用户微信里确认收款
    "TRANSFERING": "succeeded",
    "SUCCESS": "received",             # 用户已确认收款入零钱（终态）
    "FAIL": "failed",                  # 终态
    "CANCELING": "refunded",
    "CANCELLED": "refunded",           # 撤销/退回（终态）
}

# 终态：不再重复查单
TERMINAL = ("received", "failed", "refunded")


def _nonce(length: int = 32) -> str:
    return "".join(random.choices(string.ascii_letters + string.digits, k=length))


def _load_key():
    with open(config.settings.TRANSFER_KEY_PEM, "rb") as f:
        return serialization.load_pem_private_key(f.read(), password=None)


def _serial_no() -> str:
    with open(config.settings.TRANSFER_CERT_PEM, "rb") as f:
        cert = x509.load_pem_x509_certificate(f.read())
    return format(cert.serial_number, "X")


def _authorization(method: str, url_path: str, body: str) -> str:
    s = config.settings
    timestamp = str(int(time.time()))
    nonce = _nonce()
    sign_str = f"{method}\n{url_path}\n{timestamp}\n{nonce}\n{body}\n"
    signature = _load_key().sign(
        sign_str.encode("utf-8"),
        padding.PKCS1v15(),
        hashes.SHA256(),
    )
    return (
        'WECHATPAY2-SHA256-RSA2048 '
        f'mchid="{s.REDPACK_MCH_ID}",'
        f'nonce_str="{nonce}",'
        f'signature="{base64.b64encode(signature).decode()}",'
        f'timestamp="{timestamp}",'
        f'serial_no="{_serial_no()}"'
    )


def _out_bill_no() -> str:
    """商户单号：仅数字+字母，内部唯一。"""
    return f"HPE{datetime.now().strftime('%Y%m%d%H%M%S')}{_nonce(8)}"


def create_transfer(openid: str, amount_fen: int, user_id: int | None = None) -> tuple[dict, str]:
    """创建转账单。返回 (结果dict, 错误信息)。

    结果dict（成功时）含 out_bill_no / transfer_bill_no / state / package_info，
    以及 raw_response（微信响应原文解析后的完整 dict）。
    """
    s = config.settings
    body_dict = {
        "appid": s.WX_APPID,
        "out_bill_no": _out_bill_no(),
        "transfer_scene_id": s.TRANSFER_SCENE_ID,
        "openid": openid,
        "transfer_amount": amount_fen,
        "transfer_remark": s.TRANSFER_REMARK,
        "user_recv_style": {"type": "RED_PACKET"},  # 红包样式（单笔≤200元）
        # 现金营销场景报备（必填）
        "transfer_scene_report_infos": [
            {"info_type": "活动名称", "info_content": s.TRANSFER_ACT_NAME},
            {"info_type": "奖励说明", "info_content": s.TRANSFER_REWARD_DESC},
        ],
    }
    import json
    # 写日志时去掉 openid 中间段，避免敏感信息完整落库（保留首尾便于核对）
    log_req = dict(body_dict)
    oid = log_req.get("openid", "")
    if len(oid) > 8:
        log_req["openid"] = oid[:4] + "***" + oid[-4:]

    body = json.dumps(body_dict, ensure_ascii=False, separators=(",", ":"))
    try:
        resp = requests.post(
            _BASE + _CREATE_PATH,
            data=body.encode("utf-8"),
            headers={
                "Authorization": _authorization("POST", _CREATE_PATH, body),
                "Accept": "application/json",
                "Content-Type": "application/json",
            },
            timeout=10,  # 原来 30s：单请求最坏阻塞线程 30s，收紧到 10s
        )
    except FileNotFoundError:
        err = "商户证书不存在（cert 目录缺 apiclient_key.pem / apiclient_cert.pem）"
        log_call("create_transfer", log_req, {}, ok=False, err_msg=err,
                 user_id=user_id, mch_billno=body_dict["out_bill_no"])
        return {"out_bill_no": body_dict["out_bill_no"]}, err
    except Exception as e:
        err = f"请求微信接口异常：{e}"
        log_call("create_transfer", log_req, {}, ok=False, err_msg=err,
                 user_id=user_id, mch_billno=body_dict["out_bill_no"])
        return {"out_bill_no": body_dict["out_bill_no"]}, err

    data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
    if resp.status_code != 200:
        err = f"微信接口[{resp.status_code}] {data.get('code', '')}: {data.get('message', '')}"
        log_call("create_transfer", log_req, data, ok=False, err_msg=err,
                 user_id=user_id, mch_billno=body_dict["out_bill_no"])
        return {"out_bill_no": body_dict["out_bill_no"]}, err
    state = data.get("state", "")
    # 注意：资金风险——不要用新单号盲目重试，失败时前端提示联系管理员
    result = {
        "out_bill_no": data.get("out_bill_no", body_dict["out_bill_no"]),
        "transfer_bill_no": data.get("transfer_bill_no", ""),
        "state": state,
        "package_info": data.get("package_info", ""),
        "raw_response": data,  # 微信响应原文解析后的完整信息
    }
    log_call("create_transfer", log_req, data, ok=(state != "FAIL"),
             err_msg=("转账失败（微信返回 FAIL）" if state == "FAIL" else ""),
             user_id=user_id, mch_billno=result["out_bill_no"])
    if state == "FAIL":
        return {"out_bill_no": result["out_bill_no"]}, "转账失败（微信返回 FAIL）"
    return result, ""


def query_transfer(out_bill_no: str, user_id: int | None = None) -> tuple[str, str, dict]:
    """查询转账单状态。返回 (微信侧状态, 错误信息, 完整响应dict)。

    注意：微信查单接口不返回 package_info，重新拉起收款页只能用创建时存的 package_info。
    """
    path = f"{_CREATE_PATH}/out-bill-no/{out_bill_no}"
    try:
        resp = requests.get(
            _BASE + path,
            headers={
                "Authorization": _authorization("GET", path, ""),
                "Accept": "application/json",
            },
            timeout=10,  # 原来 30s；H5 轮询查单已节流，单次超时收紧
        )
    except FileNotFoundError:
        err = "商户证书不存在"
        log_call("query_transfer", {"out_bill_no": out_bill_no}, {}, ok=False,
                 err_msg=err, user_id=user_id, mch_billno=out_bill_no)
        return "", err, {}
    except Exception as e:
        err = f"请求微信接口异常：{e}"
        log_call("query_transfer", {"out_bill_no": out_bill_no}, {}, ok=False,
                 err_msg=err, user_id=user_id, mch_billno=out_bill_no)
        return "", err, {}

    data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
    if resp.status_code != 200:
        err = f"微信接口[{resp.status_code}] {data.get('code', '')}: {data.get('message', '')}"
        log_call("query_transfer", {"out_bill_no": out_bill_no}, data, ok=False,
                 err_msg=err, user_id=user_id, mch_billno=out_bill_no)
        return "", err, data
    log_call("query_transfer", {"out_bill_no": out_bill_no}, data, ok=True,
             user_id=user_id, mch_billno=out_bill_no)
    return data.get("state", ""), "", data
