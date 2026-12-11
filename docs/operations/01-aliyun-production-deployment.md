> **⚠️ 历史快照 / 已被新版文档取代**：本文档记录早期 61 表阶段部署方案的历史快照，内容已过时。最新唯一 `Dockerfile`、`compose.prod.yaml`、42 表基线、OSS 公私分桶与严格 CSP 策略请阅读权威新版：**[生产部署、环境变量与运维手册](01-production-deployment-and-runbook.md)**。

# 阶段 5 阿里云生产化部署架构与上云安全基线

> 权威文档索引：[docs/README.md](../README.md) · 代码基准：`main@287b8528` · 部署模板目录：[deploy/README.md](../../deploy/README.md)

本文档为易富路 B2B 平台在**阿里云生产环境**的部署架构权威说明，遵循总体规划与 PR #407 减法重构后的现行主干约束：**应用容器实例（`compose.prod.yaml`）+ 托管 RDS MySQL 8.0/8.4（单一生产存储后端 `STORE_BACKEND=mysql-v2`）+ 阿里云 OSS 公私双桶（官方 AWS SDK v2 S3）+ CDN + 微信支付 APIv3（官方 `wechatpay-java`）+ SLB/Nginx（不上 K8s）**。所有未接线的早期云端自研原型均已清理退役，仅保留经官方 SDK 与自动化门禁验证的真实生产组件。

---

## 1. 生产拓扑与部署资产清单

```text
用户（小程序 / PC 浏览器 / 管理台）
  │ HTTPS (TLS 1.2+/1.3, HSTS, 严格 CSP)
  ▼
阿里云 SLB / Nginx (deploy/nginx-cdn-oss.conf)
  ├── 公有商品图片 ──► 阿里云 CDN ──► OSS 公有桶 (WebP + Vary: Accept)
  └── /api/* & /console/* ──► 生产应用容器 (根目录 compose.prod.yaml, STORE_BACKEND=mysql-v2)
                                ├── 托管 RDS MySQL 8.0/8.4 (VPC 内网, UTC, db/migration-v2/V1..V5 61 表)
                                ├── OSS / S3 私有桶 (可选 STORAGE_BACKEND=s3, AWS SDK v2 S3, <=60s 预签名 URL)
                                └── 微信支付 APIv3 (wechatpay-java) / 物流网关 (HTTPS 独立出网)
```

| 资产路径 | 职责 | 强制安全加固基线（由 `DeployArtifactsSecurityTest` 与 `check_delivery.py` 守护） |
|---|---|---|
| [compose.prod.yaml](../../compose.prod.yaml) / `.env.prod.example` / `.env.backup.example` | **仓库唯一生产 Compose 编排入口**（`LIVE_MODE=true` + `STORE_BACKEND=mysql-v2`）与宿主机环境模板 | 全必填敏感变量 `${VAR:?...}` 零默认值（含 `JDBC_URL`、`DB_USER`、`DB_PASSWORD`、`PICKUP_SECRET`、`PII_KEYS`、`PII_ACTIVE_KEY_ID`、`PII_BLIND_INDEX_KEY`、`TRUSTED_PROXY_CIDRS`、`FUNDS_APPROVAL_REF`、`CATEGORY_APPROVAL_REF`）、严禁向在线容器注入 `BACKUP_ENCRYPTION_KEY`、`user: "10001:10001"`、`cap_drop: [ALL]`、`pids_limit: 256`、`read_only: true`、`tmpfs` 强制 `rw,noexec,nosuid,nodev`、`no-new-privileges:true`、`/actuator/health/readiness` 就绪探针 |
| [Dockerfile](../../Dockerfile) | **仓库唯一多阶段构建入口**：Node 22 前端构建（`VITE_LIVE_MODE=true`）+ Maven/JDK 17 编译打包 + JRE 17 生产运行镜像（默认 `STORE_BACKEND=mysql-v2`） | 非 root 用户 `yifulu`（UID/GID `10001:10001`）、`JAVA_TOOL_OPTIONS` `-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError`、强制 UTC 时区与 UTF-8 编码、`/actuator/health/readiness` 健康检查、exec 数组 `ENTRYPOINT` 接收 `SIGTERM` 优雅停机 |
| [deploy/nginx-cdn-oss.conf](../../deploy/nginx-cdn-oss.conf) | TLS 终止、CSP、边缘限流、API 反代与 OSS WebP 透传 | TLS 1.2+/1.3、HSTS、零 `'unsafe-inline'` 脚本 CSP、`limit_req_zone`、`/api/` 透传链路追踪头、静态与商品图缓存策略 |

---

## 2. 已接入生产路径的官方 SDK 与云服务组件（`market-infrastructure`）

| 能力 | 生产实现与官方 SDK | 关键安全与降级语义 |
|---|---|---|
| 对象存储（OSS / S3 公私双桶） | `S3ObjectStorageAdapter`、`S3ObjectKeyGuard`、`S3StorageConfig`（官方 AWS SDK v2 S3 `software.amazon.awssdk:s3:2.60.1`，`S3Client` + `S3Presigner`） | 通过 `STORAGE_BACKEND=s3` 兼容阿里云 OSS S3 端点与 MinIO（未启用时默认回退宿主机加密盘 `LocalBlobStore` `0700`/`0600`）；强制公有桶（仅商品实拍图 + CDN HTTPS）与私有桶（水单/资质/发票/售后举证）**物理分桶且禁止同名**；私有下载经服务端鉴权后签发 `<= 60` 秒预签名 URL；`S3ObjectKeyGuard` 拦截路径穿越与非法键名 |
| 微信登录、支付 APIv3 与发货同步 | `WechatIdentityAdapter`、`WechatV3Gateway`、`WechatV3Crypto`、`WechatShippingAdapter`（官方 `com.github.wechatpay-apiv3:wechatpay-java:0.2.17`） | 采用官方 `WechatPay2Credential` / `RSASigner` / `NonceUtil` 与 AES-256-GCM 回调验签解密；默认全部关闭（`WECHAT_PAY_ENABLED=false`），开启前须完成合规审批与小额 0.01 元实单联调，详见 [微信接入与资金边界](../微信接入与资金边界.md) |
| 严格 JSON 边界编解码 | `RecordJsonCodec`（官方 Jackson `jackson-bom` `2.21.9` `JsonMapper`） | 启用 `STRICT_DUPLICATE_DETECTION`、拒绝未知 DTO 字段、拒绝浮点数截断与超深嵌套，保障 HTTP 契约与回执快照严格类型安全 |

---

## 3. 生产启动 Fail-Fast 安全核查

生产启动前应先执行 `python3 tools/check_prod_env.py --app-env /etc/yifulu/app.env --backup-env /etc/yifulu/backup.env`；应用启动期由 `MarketPersistenceConfig`、`MarketRuntimeConfig`、`RelationalEngineFactory`、`AggregateEnvelopeCipher` 与 `S3StorageConfig` 强制执行 Fail-Fast 校验（任一违规立即拒绝启动）：

1. `LIVE_MODE=true` 禁止开启 `TEST_PAYMENTS_ENABLED=true`、`WECHAT_PAY_SIMULATOR_ENABLED=true`、`WECHAT_SHIPPING_SIMULATOR_ENABLED=true` 或自定义覆盖 `CatalogUnitOfWork`；
2. 唯一生产持久化后端为 `STORE_BACKEND=mysql-v2`（连接池 `yifulu-relational-v2-hikari`，Flyway 自动校验/执行 `classpath:db/migration-v2` `V1..V5`），强制 MySQL JDBC URL 携带 `serverTimezone=UTC`；
3. `PICKUP_SECRET` 长度 ≥ 32 字符；
4. `PII_KEYS`、`PII_ACTIVE_KEY_ID` 与 `PII_BLIND_INDEX_KEY` 必须为彼此独立的高熵 256-bit 密钥、禁止开发派生或全常量弱密钥，且与离机备份密钥 `BACKUP_ENCRYPTION_KEY` 物理隔离；
5. 启用 `STORAGE_BACKEND=s3` 时，公私双桶必须物理不同名，`LIVE_MODE=true` 强制 HTTPS 端点且预签名 URL TTL `<= 60` 秒；
6. `PII_ALLOW_PLAINTEXT_READ` 默认 `false`（启动期扫描发现未加密明文敏感行即阻断启动）；
7. `TRUSTED_PROXY_CIDRS` 显式限定可信反向代理网段，禁止盲信 `X-Forwarded-For`。

---

## 4. 上云前置人工审批与上线核对边界

以下环节无法由自动化代码替代，须由经营方/法务/运维逐项书面签收后方可切换至 `LIVE_MODE=true`（完整逐条勾选清单见 [deploy/README.md](../../deploy/README.md) 与 [SDD-013 部署验证回滚及上线门槛](../sdd/SDD-013-部署验证回滚及上线门槛.md)）：

- **合规与域名**：企业主体阿里云 ICP 备案、HTTPS 证书与自动续期、微信小程序合法 `request` / `downloadFile` 域名配置与提审通过；
- **云资源与密钥托管**：阿里云 ECS 节点与 Nginx/SLB 反代限流、RDS MySQL 8.0/8.4 VPC 内网白名单与自动物理+Binlog 备份、OSS 最小权限 RAM 子账号、KMS 密钥托管与加密云盘挂载（`/var/lib/yifulu/runtime-data` 属主 `10001:10001` 且权限 `0700`）；
- **资金与外部通道实测**：微信普通商户号 APIv3 证书只读挂载（`/run/secrets:ro`，`0400` 属主 UID `10001`）、0.01 元真实付款/退款/次日账单对账闭环、真实物流服务商联调；
- **诚实状态声明**：当前仓库中根目录 `compose.prod.yaml`、`Dockerfile`、`deploy/` 容器/网关安全模板与 `check_prod_env.py` 均已通过单元测试、CI `gate-docker-smoke` 与静态门禁，但**尚未执行云端真实阿里云主机部署、多实例压测与真实资金 0.01 元联调**。
