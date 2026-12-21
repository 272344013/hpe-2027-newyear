"""配置：环境变量优先，其次读同目录/项目根目录 .env（标准库实现，不引额外依赖）。"""
import os
from pathlib import Path

_BACKEND_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv() -> None:
    for path in (_BACKEND_DIR / ".env", _BACKEND_DIR.parent / ".env"):
        if not path.exists():
            continue
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip())


_load_dotenv()


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


class Settings:
    DATABASE_URL: str = os.environ.get(
        "DATABASE_URL", "postgresql+psycopg2://hpe:hpe2027_pwd@localhost:5450/hpe2027"
    )
    JWT_SECRET: str = os.environ.get("JWT_SECRET", "change-me-to-a-long-random-string-before-prod")
    JWT_EXPIRE_HOURS: int = _int("JWT_EXPIRE_HOURS", 168)  # 7 天免登录
    ADMIN_USERNAME: str = os.environ.get("ADMIN_USERNAME", "admin")
    ADMIN_PASSWORD: str = os.environ.get("ADMIN_PASSWORD", "admin123")

    # ---- 红包 ----
    REDPACK_MODE: str = os.environ.get("REDPACK_MODE", "mock")  # mock | real
    REDPACK_AMOUNT_FEN: int = _int("REDPACK_AMOUNT_FEN", 166)
    # 测试期真实打款金额（分）：>0 时真实转账按此金额，分配/库存/记录仍按抽档金额。0=按分配金额打款。
    REDPACK_TEST_TRANSFER_FEN: int = _int("REDPACK_TEST_TRANSFER_FEN", 0)
    REDPACK_SEND_NAME: str = os.environ.get("REDPACK_SEND_NAME", "HPE")
    REDPACK_WISHING: str = os.environ.get("REDPACK_WISHING", "祝您E马当先，骥遇新篇！")
    REDPACK_ACT_NAME: str = os.environ.get("REDPACK_ACT_NAME", "2027 HPE新年活动")
    REDPACK_REMARK: str = os.environ.get("REDPACK_REMARK", "好运合合乐游戏奖励")
    # real 模式专用
    REDPACK_MCH_ID: str = os.environ.get("REDPACK_MCH_ID", "")
    REDPACK_MCH_KEY: str = os.environ.get("REDPACK_MCH_KEY", "")
    REDPACK_WXAPPID: str = os.environ.get("REDPACK_WXAPPID", "")
    REDPACK_CERT_P12: str = os.environ.get("REDPACK_CERT_P12", "/app/cert/apiclient_cert.p12")
    REDPACK_CLIENT_IP: str = os.environ.get("REDPACK_CLIENT_IP", "")

    # ---- 商家转账（APIv3，REDPACK_PROVIDER=transfer 时启用）----
    # cash=老现金红包(APIv2) / transfer=商家转账(APIv3)
    REDPACK_PROVIDER: str = os.environ.get("REDPACK_PROVIDER", "cash")
    TRANSFER_SCENE_ID: str = os.environ.get("TRANSFER_SCENE_ID", "1000")
    TRANSFER_CERT_PEM: str = os.environ.get("TRANSFER_CERT_PEM", "/app/cert/apiclient_cert.pem")
    TRANSFER_KEY_PEM: str = os.environ.get("TRANSFER_KEY_PEM", "/app/cert/apiclient_key.pem")
    TRANSFER_REMARK: str = os.environ.get("TRANSFER_REMARK", "喜气洋洋，福运满堂！")
    TRANSFER_ACT_NAME: str = os.environ.get("TRANSFER_ACT_NAME", "2027 HPE新年活动")
    TRANSFER_REWARD_DESC: str = os.environ.get("TRANSFER_REWARD_DESC", "参与新年活动游戏奖励")

    # ---- 微信公众号（网页授权拿 openid）----
    WX_APPID: str = os.environ.get("WX_APPID", "")
    WX_APP_SECRET: str = os.environ.get("WX_APP_SECRET", "")
    # 网页授权回调地址：内网穿透域名下的 H5 路径，如 https://xxxx.natappfree.cc/hpe
    # 必须与公众号后台"网页授权域名"一致
    WX_OAUTH_REDIRECT: str = os.environ.get("WX_OAUTH_REDIRECT", "")


settings = Settings()
