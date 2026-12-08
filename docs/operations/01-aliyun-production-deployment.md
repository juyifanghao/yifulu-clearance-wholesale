# 阶段 5 阿里云生产化部署架构与上云安全基线

> 权威文档索引：[docs/README.md](../README.md) · 代码基准：`main@ee9ffd85` · 部署模板目录：[deploy/README.md](../../deploy/README.md)

本文档为易富路 B2B 平台在**阿里云生产环境**的部署架构权威说明，遵循总体规划已拍板约束：**2 台应用实例 + 托管 RDS MySQL 8.0 + 托管 Tair/Redis + 阿里云 OSS 公私双桶 + CDN + 阿里云短信 + SLB/Nginx（不上 K8s）**，代码侧对对象存储统一走标准 S3 SigV4 协议、短信封装独立端口，保留跨云迁移弹性。

---

## 1. 生产拓扑与部署资产清单

```text
用户（小程序 / PC 浏览器 / 管理台）
  │ HTTPS (TLS 1.2+/1.3, HSTS, 严格 CSP)
  ▼
阿里云 SLB / Nginx (deploy/nginx-cdn-oss.conf)
  ├── 公有商品图片 ──► 阿里云 CDN ──► OSS 公有桶 (WebP + Vary: Accept)
  └── /api/* & /console/* ──► ECS 双实例 app-1 / app-2 (deploy/docker-compose.prod.yml)
                                ├── 托管 RDS MySQL 8.0 (VPC 内网, UTC, V2 61 表)
                                ├── 托管 Tair / Redis (VPC 内网, 分布式限流与缓存)
                                ├── OSS 私有桶 (水单/资质/发票/举证, <=60s 预签名 URL)
                                ├── 阿里云短信 API (ACS3-HMAC-SHA256)
                                └── 微信支付 APIv3 / 物流网关 (HTTPS 独立出网)
```

| 资产路径 | 职责 | 强制安全加固基线（由 `DeployArtifactsSecurityTest` 与 `check_delivery.py` 守护） |
|---|---|---|
| [deploy/Dockerfile](../../deploy/Dockerfile) | Maven/JDK 17 多阶段构建 + JRE 17 运行镜像 | 非 root `yifulu`（UID/GID `10001`）、`JAVA_TOOL_OPTIONS` `-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError -Duser.timezone=UTC`、数组 `ENTRYPOINT`、`SIGTERM` 优雅停机、`/api/health` 探活 |
| [deploy/docker-compose.prod.yml](../../deploy/docker-compose.prod.yml) | 双实例 `app-1`/`app-2` + `nginx` 生产编排模板 | 全敏感变量 `${VAR:?must be set}` 零默认值、`user: "10001:10001"`、`cap_drop: [ALL]`、`pids_limit: 256`、`read_only: true`、`tmpfs` 强制 `rw,noexec,nosuid,nodev`、`no-new-privileges` |
| [deploy/nginx-cdn-oss.conf](../../deploy/nginx-cdn-oss.conf) | TLS 终止、CSP、边缘限流、API 反代与 OSS WebP 透传 | TLS 1.2+/1.3、HSTS、零 `'unsafe-inline'` 脚本 CSP、`limit_req_zone`、`/api/` 透传链路追踪头、静态与商品图缓存策略 |
| `compose.prod.yaml` / `.env.prod.example` / `.env.backup.example` | 单机隔离生产验收编排与环境变量模板 | 严禁将 `BACKUP_ENCRYPTION_KEY` 注入在线应用容器；所有 `.env` / `.env.*`（除 `*.example`）由 `.gitignore` 与 `.dockerignore` 双重忽略 |

---

## 2. 云服务接入代码组件（`market-infrastructure`）

| 能力 | 生产实现类 | 关键安全与降级语义 |
|---|---|---|
| 对象存储（OSS 公私双桶） | `S3ObjectStorageAdapter`、`S3SigV4Signer`、`S3ObjectKeyGuard`、`S3StorageConfig` | 遵循 AWS S3 Signature V4 兼容协议；强制公有桶（仅商品实拍图 + CDN HTTPS）与私有桶（水单/资质/发票/售后举证/入库单）**物理分桶且禁止同名**；私有下载经服务端鉴权后签发 `<= 60` 秒预签名 URL；`S3ObjectKeyGuard` 拦截路径穿越与非法键名 |
| 阿里云短信服务 | `AliyunSmsAdapter`、`AliyunAcs3Signer`、`AliyunSmsConfig` | 采用阿里云 OpenAPI V3 `ACS3-HMAC-SHA256` 签名；生产端点固定 `https://dysmsapi.aliyuncs.com`；日志与异常严格脱敏手机号（前 3 后 4 掩码），禁止输出明文手机号、验证码或 `AccessKeySecret` |
| 分布式限流（Redis/Tair） | `FixedWindowRedisRateLimiter`、`MinimalRespClient`、`InMemorySlidingWindowRateLimiter` | 支持显式 `FailureMode`：登录、短信验证码、支付下单、退款复核等安全关键路径强制 `FAIL_CLOSED`（Redis 异常时拒绝放行，严禁静默绕过风控）；公开只读浏览按需配置 `FAIL_OPEN` 并由 Nginx `limit_req_zone` 兜底 |
| 微信登录与支付 APIv3 | `WechatIdentityAdapter`、`WechatV3Gateway`、`WechatV3Crypto` | 默认全部关闭；开启前须完成合规审批与小额 0.01 元实单联调，详见 [微信接入与资金边界](../微信接入与资金边界.md) |

---

## 3. 生产启动 Fail-Fast 8 大安全红线

当 `APP_PROFILE=prod` 时，启动阶段强制执行 `ProdConfigFailFastGuard.verifyOrThrow(System.getenv())`，任一违规立即拒绝启动且仅输出违规键名（绝不泄露密钥值）：

1. 严禁开启 `DEV_MODE=true`、`ALLOW_TEST_PAY=true`、任何测试/模拟支付通道或 `memory` / `h2` / `file` 存储后端；
2. `DB_JDBC_URL` 必须显式包含 `serverTimezone=UTC` 且不得为 H2；
3. 数据库口令非空、长度 ≥ 16 且不得命中弱口令黑名单；
4. `PII_MASTER_KEY` 与 `BLIND_INDEX_PEPPER` 解码后 ≥ 32 字节（256 bit）、不含 `dev`/`test`/`default` 占位字样且二者严格不等；
5. 阿里云 OSS 端点与 CDN 必须为 HTTPS、公私双桶不同名，且 `OSS_PRESIGN_MAX_TTL_SECONDS` 严格限定在 `1..60` 秒内；
6. `CORS_ALLOWED_ORIGINS` 禁止通配符 `*`，每项须为合法 HTTPS 源；
7. 会话 Cookie 必须同时启用 `SESSION_COOKIE_SECURE=true` 与 `SESSION_COOKIE_HTTP_ONLY=true`；
8. 必须配置真实合规的企业主体阿里云 ICP 备案号 `YIFULU_ICP_FILING_NO`。

---

## 4. 上云前置人工审批与上线核对边界

以下环节无法由自动化代码替代，须由经营方/法务/运维逐项书面签收后方可切换至 `LIVE_MODE=true`（完整逐条勾选清单见 [deploy/README.md](../../deploy/README.md) 与 [SDD-013 部署验证回滚及上线门槛](../sdd/SDD-013-部署验证回滚及上线门槛.md)）：

- **合规与域名**：企业主体阿里云 ICP 备案、HTTPS 证书与自动续期、微信小程序合法 `request` / `downloadFile` 域名配置与提审通过；
- **云资源与密钥托管**：ECS 双可用区节点、RDS MySQL 8.0 VPC 内网白名单与自动物理+Binlog 备份、Tair/Redis 鉴权、OSS 最小权限 RAM 子账号、KMS 密钥托管；
- **资金与外部通道实测**：微信普通商户号 APIv3 证书只读挂载（`0400` 属主 UID `10001`）、0.01 元真实付款/退款/次日账单对账闭环、真实物流服务商联调；
- **诚实状态声明**：当前仓库中容器安全模板与 `ProdConfigFailFastGuard` 均已通过单元测试与静态门禁，但**尚未执行云端真实阿里云主机部署、多实例压测与真实资金 0.01 元联调**。
