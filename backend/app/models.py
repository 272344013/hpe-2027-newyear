from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base


class AdminUser(Base):
    __tablename__ = "admin_users"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(50), unique=True)
    password_hash: Mapped[str] = mapped_column(String(200))
    created_at: Mapped["DateTime | None"] = mapped_column(DateTime, server_default=func.now())


class H5User(Base):
    """活动用户：后台导入/新增，H5 端凭 EID+邮箱 登录（后续微信授权版回填 openid）。"""
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    eid: Mapped[str] = mapped_column(String(32), default="")
    email: Mapped[str] = mapped_column(String(100), default="")
    nickname: Mapped[str] = mapped_column(String(50), default="")  # H5 登录页填写的昵称
    # 后台名单导入专用字段（与 H5 自填收件信息完全隔离）
    roster_name: Mapped[str] = mapped_column(String(50), default="")   # 名单导入：姓名
    roster_region: Mapped[str] = mapped_column(String(100), default="")  # 名单导入：所属地区（地区统计口径）
    name: Mapped[str] = mapped_column(String(50), default="")  # H5 自填：收件人
    phone: Mapped[str] = mapped_column(String(20), default="")
    province: Mapped[str] = mapped_column(String(50), default="")  # 个人信息：省
    city: Mapped[str] = mapped_column(String(50), default="")      # 个人信息：市
    district: Mapped[str] = mapped_column(String(50), default="")  # 个人信息：区县
    address: Mapped[str] = mapped_column(String(200), default="")  # 个人信息：详细地址
    dept: Mapped[str] = mapped_column(String(100), default="")
    openid: Mapped[str] = mapped_column(String(64), default="")  # 微信授权后回填
    openid_appid: Mapped[str] = mapped_column(String(64), default="")  # 该 openid 所属公众号 AppID
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_login_at: Mapped["datetime | None"] = mapped_column(DateTime, nullable=True)  # 最近一次登录 H5 的时间
    created_at: Mapped["DateTime | None"] = mapped_column(DateTime, server_default=func.now())


class LoginLog(Base):
    """H5 登录日志：登录页登录必记；自动登录（本地 token）按规则去重——
    当天没记过记一条，当天记过但距最近一条超过 1 小时再记，1 小时内不重复记。
    is_first 在插入时判定：本次登录前 user.last_login_at 为空 = 该用户第一次登录 H5。
    """
    __tablename__ = "login_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    is_first: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, index=True)


class GameScore(Base):
    __tablename__ = "game_scores"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    score: Mapped[int] = mapped_column(Integer)
    # 每局唯一 ID：同一局重复提交只更新本条，不新增（B06 重试）
    round_id: Mapped[str] = mapped_column(String(36), default="", index=True)
    # 是否计入排行榜：按结算时间是否在游戏时间窗内判定（截止后当局可玩但不计榜）
    counted: Mapped[bool] = mapped_column(Boolean, default=True)
    # 该用户首次达到其个人最佳分的时间（用于同分排序：先达到者在前）
    first_reached_at: Mapped["datetime | None"] = mapped_column(DateTime, nullable=True)
    created_at: Mapped["DateTime | None"] = mapped_column(DateTime, server_default=func.now())
    # 本局有效游戏时长（秒，前端上报，用于展示与防作弊校验）
    duration_sec: Mapped[int] = mapped_column(Integer, default=0)
    # 本局投放次数（前端上报，用于防作弊校验）
    drops: Mapped[int] = mapped_column(Integer, default=0)


class GameRound(Base):
    """开局登记：记录每局 round_id 的服务器开始时间，提交成绩时校验对局时长是否虚报。"""
    __tablename__ = "game_rounds"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    round_id: Mapped[str] = mapped_column(String(36), default="", index=True)
    started_at: Mapped["datetime | None"] = mapped_column(DateTime, server_default=func.now())


class GameReject(Base):
    """被拦截的成绩提交记录：得分/时长/投放/拦截原因，供后台查看。"""
    __tablename__ = "game_rejects"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    round_id: Mapped[str] = mapped_column(String(36), default="")
    score: Mapped[int] = mapped_column(Integer, default=0)
    duration_sec: Mapped[int] = mapped_column(Integer, default=0)
    drops: Mapped[int] = mapped_column(Integer, default=0)
    reason: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped["DateTime | None"] = mapped_column(DateTime, server_default=func.now())


class ActivityConfig(Base):
    """活动时间配置（后台可编辑）：活动 / 游戏 / 红包领取三组起止。
    时间字符串格式 YYYY-MM-DD HH:MM:SS，空串表示不限制。"""
    __tablename__ = "activity_config"
    id: Mapped[int] = mapped_column(primary_key=True)
    activity_start: Mapped[str] = mapped_column(String(19), default="")
    activity_end: Mapped[str] = mapped_column(String(19), default="")
    game_start: Mapped[str] = mapped_column(String(19), default="")
    game_end: Mapped[str] = mapped_column(String(19), default="")
    redpack_start: Mapped[str] = mapped_column(String(19), default="")
    redpack_end: Mapped[str] = mapped_column(String(19), default="")
    updated_at: Mapped["DateTime | None"] = mapped_column(DateTime, server_default=func.now())


class RedPacket(Base):
    """红包发放记录（每人限领一次，唯一约束兜底）。

    status（本系统状态）:
      pending   发放处理中
      succeeded 已发放，等待用户领取（微信受理成功）
      received  用户已领取入零钱（终态）
      refunded  24小时未领取已退回商户（终态）
      failed    发放失败
    wx_status: 微信查询接口原始状态（SENDING/SENT/RECEIVED/FAILED/RFUNDED）
    """
    __tablename__ = "red_packets"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True)
    amount_fen: Mapped[int] = mapped_column(Integer)  # 分配金额（抽档金额，用于展示/库存/统计）
    # 分配时占用的档位 id：后台改档位金额/恢复默认后，删除/退回仍能按原档位回退名额
    tier_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    actual_amount_fen: Mapped[int] = mapped_column(Integer, default=0)  # 实际打款金额（测试期固定额）；0=历史记录，按分配金额
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    wx_status: Mapped[str] = mapped_column(String(32), default="")
    mch_billno: Mapped[str] = mapped_column(String(64), default="")
    # 商家转账：创建转账单返回的 package_info，用于重新拉起微信收款确认页
    package_info: Mapped[str] = mapped_column(Text, default="")
    err_msg: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped["DateTime | None"] = mapped_column(DateTime, server_default=func.now())
    # 解绑标记：解绑后记录保留（后台可见、库存不回退），但不再占用「一人一条」名额，用户可重新领取
    unbound: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))

    # 部分唯一索引：仅未解绑记录保证一人一条；解绑记录可多条共存
    __table_args__ = (
        Index("uq_redpack_user_once", "user_id", unique=True, postgresql_where=text("unbound = false")),
    )


class RedpackTier(Base):
    """红包档位库存：各档金额 / 概率 / 个数上限 / 已发放 / 预占。
    抽档按各档设置的「概率」加权（与剩余数量无关），个数用完的档位不再抽中；
    剩余档位按各自概率比例自动分摊（权重归一化）。
    """
    __tablename__ = "redpack_tiers"
    id: Mapped[int] = mapped_column(primary_key=True)
    amount_fen: Mapped[int] = mapped_column(Integer)          # 1188 / 1288 / 1688 / 1888
    prob: Mapped[int] = mapped_column(Integer, default=0)     # 抽中概率百分比（整数 0-100）
    limit_count: Mapped[int] = mapped_column(Integer)         # 100 / 200 / 300 / 400
    issued_count: Mapped[int] = mapped_column(Integer, default=0)
    reserved_count: Mapped[int] = mapped_column(Integer, default=0)


class WxApiLog(Base):
    """微信接口调用日志：完整记录每次请求/响应，便于排查。"""
    __tablename__ = "wx_api_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    api: Mapped[str] = mapped_column(String(40), default="")           # create_transfer / query_transfer / send_redpack / query_redpack
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    mch_billno: Mapped[str] = mapped_column(String(64), default="")
    request: Mapped[str] = mapped_column(Text, default="")             # 请求参数 JSON
    response: Mapped[str] = mapped_column(Text, default="")            # 响应原文/解析后 JSON
    ok: Mapped[bool] = mapped_column(Boolean, default=True)
    err_msg: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped["DateTime | None"] = mapped_column(DateTime, server_default=func.now())
