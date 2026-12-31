# 生产部署、环境变量与运维手册

> 权威文档总索引：[docs/README.md](../README.md) · 架构全景：[七模块 DDD 全景架构](../architecture/01-ddd-7module-architecture.md) · 微信资金红线：[微信接入与资金边界](../微信接入与资金边界.md) · Nginx 模板：[deploy/README.md](../../deploy/README.md)
>
> **对齐基线与线上部署进展**：本文档对齐 `main @ 94013507`（2026-12-31，含 `#612`–`#860`、`V1`–`V12` 44 表迁移、7 表 7 列 PII 加密、17 页旗舰小程序、Caffeine+Redisson 两级缓存与 Pub/Sub 失效总线、Resilience4j `2.4.0` 三域独立熔断与单层抖动死锁重试、`MarketAsyncConfig` 优雅停机异步线程池、`Argon2id` 登录无感口令升级、微信支付 `/v3/certificates` 动态证书自动轮换与 `#813` 移除收费手机号按钮）。当前阿里云生产单机拓扑（`https://mall.juyifanghao.com`，`2C2G` + 本机 MySQL 8.0 + `compose.prod.yaml` + `compose.2c2g.yaml`（宿主机本地资源覆写文件，未入库） + ZeroSSL 自动续期）已上线并跑通真机微信 `0.01 元` 实付与原路退款（2026-12-26）、生产加密备份与隔离临时库恢复演练；第 5.3 节保留尚未完成的业务/备案/扩容待办项。

---

## 1. 唯一生产镜像与生产编排拓扑

本仓库仅维护**一份生产构建镜像定义**与**一份生产编排文件**（已彻底清理历史冗余构建与旧迁移）：

- **唯一生产镜像**：根目录 [Dockerfile](../../Dockerfile)（多阶段构建：`node:22-alpine` 校验并构建 `clients/admin-web` → `maven:3.9.9-eclipse-temurin-17` 打包 `market-app-2.1.0-candidate.jar` → `eclipse-temurin:17-jre` 最小运行镜像）。
  - 默认运行参数：`LIVE_MODE=true`、`STORE_BACKEND=mysql-v2`、`TEST_PAYMENTS_ENABLED=false`、`WECHAT_PAY_SIMULATOR_ENABLED=false`、`WECHAT_SHIPPING_SIMULATOR_ENABLED=false`；
  - 容器加固：非特权用户 `yifulu`（`10001:10001`）、`JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError"`、`STOPSIGNAL SIGTERM`；
  - 就绪探针：`HEALTHCHECK`（`timeout: 5s`）探测 `http://127.0.0.1:${PORT}/actuator/health/readiness`。
- **唯一生产编排**：根目录 [compose.prod.yaml](../../compose.prod.yaml)（配合 [.env.prod.example](../../.env.prod.example) 与独立备份模板 [.env.backup.example](../../.env.backup.example)）。
  - 容器级防御：`read_only: true`、`cap_drop: [ALL]`、`pids_limit: 256`、`mem_limit: 1536m`、`security_opt: [no-new-privileges:true]`、`tmpfs: /tmp:rw,noexec,nosuid,nodev,size=64m`；
  - 网络边界与拓扑现状：当前 `compose.prod.yaml` 为**单实例部署**，应用端口仅绑定 `127.0.0.1:${APP_PORT:-8080}:8080`，外部流量须经前置 TLS 反向代理（Nginx / SLB，参考 [deploy/nginx-cdn-oss.conf](../../deploy/nginx-cdn-oss.conf)）接入。注：`deploy/nginx-cdn-oss.conf` 示例中的双上游（`app-1`/`app-2`）属于多机演进目标模板，详见 §5。

```text
终端（微信小程序 / PC 浏览器 / 管理后台）
  │ HTTPS (TLS 1.2+/1.3, HSTS, 严格 CSP)
  ▼
Nginx / 云 SLB（deploy/nginx-cdn-oss.conf，已对齐路由与单 CSP）
  ├── 公开商品图片 ──► CDN ──► OSS 公有桶（WebP 转换 + HTTPS CDN 源）
  └── /api/* & /console/* ──► compose.prod.yaml 生产应用容器 (127.0.0.1:8080, mysql-v2)
                                ├── 托管 RDS MySQL 8.0/8.4（VPC 内网 + RDS TDE + 44 表 V1–V12）
                                ├── 可选云托管 Redis（REDIS_ENABLED=true 时启用 Caffeine+Redisson 两级缓存/Token/Lua 限流与 Resilience4j 三域熔断）
                                ├── 对象存储（STORAGE_BACKEND=s3 公私双桶 + <=60s 预签名，compose.prod.yaml 已透传）
                                └── 微信支付 APIv3（wechatpay-java）/ 通用 HTTP_JSON 物流网关
```

---

## 2. 生产环境变量权威清单

所有真实生产密钥文件必须存放于 Git 仓库与 Docker 构建上下文之外（如 `/etc/yifulu/app.env` 与 `/etc/yifulu/backup.env`，权限 `chmod 600`），严禁提交进 Git。`BACKUP_ENCRYPTION_KEY` **严禁注入在线应用容器**。

### 2.1 数据库与 RDS TDE（必填，Fail-Fast）

| 变量 | 说明与安全约束 |
|---|---|
| `STORE_BACKEND` | 固定 `mysql-v2`（唯一受支持的持久化引擎） |
| `LIVE_MODE` | 固定 `true`（强制禁用测试支付、微信支付/发货/订阅模拟器，开启严格校验） |
| `JDBC_URL` | 生产独立 MySQL 8.0/8.4 连接串，必须启用 TLS（如 `sslMode=VERIFY_IDENTITY`）与 `serverTimezone=UTC` |
| `DB_USER` / `DB_PASSWORD` | 最小权限业务库账号（仅授业务库 DML 及受控迁移权限，**严禁授予 `DROP` 权限**） |
| `FLYWAY_ENABLED` | 默认 `true`；启动期由 `MarketFlywayMigrator` 执行 `classpath:db/migration-v2`（44 张业务表，当前包含 **`V1`～`V12`** 共 12 份脚本：`V1__baseline.sql` .. `V12__perf_virtual_columns_and_covering_indexes.sql`） |
| `TRUSTED_PROXY_CIDRS` | 必填；仅填写前置 TLS 反代实际连接容器的源 IP/CIDR（默认 `compose.prod.yaml` 桥接网关为 `172.30.0.1/32`），防止 `X-Forwarded-For` 伪造绕过限流 |

> **落盘加密策略**：数据库整库静态落盘加密交由云 **RDS TDE** 承担；应用层不重复加密非敏感列。

### 2.2 应用层 3 类 PII 敏感字段密钥环与在线轮换（必填，Fail-Fast）

应用层 AES-256-GCM 仅加密 3 类强敏感信息（**7 张表 7 列**：`trade_order.phone_enc`、`fulfillment_dispatch.phone_enc`、`buyer_address.phone_enc`、`user_account.phone_enc`、`invoice_profile.bank_account_enc`、`invoice_request.bank_account_enc`、`shipment.pickup_code_enc`）：

| 变量 | 说明与安全约束 |
|---|---|
| `PII_KEYS` | 必填；AES-256-GCM 密钥环，格式 `<kid>:<64-hex-or-base64>`，支持逗号分隔多版本（如 `k1:<key1>,k2:<key2>`）；严禁与 `PII_BLIND_INDEX_KEY` 或 `BACKUP_ENCRYPTION_KEY` 复用 |
| `PII_ACTIVE_KEY_ID` | 必填；当前写入使用的活跃密钥 ID（如 `k2`），必须存在于 `PII_KEYS` 中 |
| `PII_BLIND_INDEX_KEY` | 必填；独立 256-bit HMAC-SHA256 盲索引密钥（用于 `phone_bidx`、`bank_account_bidx`），禁止与 `PII_KEYS` / `BACKUP_ENCRYPTION_KEY` 重合 |
| `PII_ALLOW_PLAINTEXT_READ` | 生产默认 `false`（Fail-Closed：若启动时检测到 `unencryptedCount > 0` 直接拒绝启动，错误码 `PII_PLAINTEXT_FORBIDDEN`） |
| `PICKUP_SECRET` | 必填高熵随机串（`>= 32` 字符）；注：P0-4 后门店自提 8 位码核销已改用随机码 + `shipment.pickup_code_hash` 索引，**不再受 `PICKUP_SECRET` 轮换影响** |

**PII 密钥在线轮换（`k1 → k2`）标准步骤**（平台超级管理员可在平台设置页 `SettingsPage` 的 `PiiEncryptionPanel` 面板或通过下列受权 HTTP 接口直接操作）：
1. 在 `/etc/yifulu/app.env` 追加新密钥并切换活跃 ID：`PII_KEYS=k1:<旧密钥>,k2:<新密钥>`、`PII_ACTIVE_KEY_ID=k2`，滚动重启应用；
2. 平台超级管理员调用 `POST /api/admin/reencrypt-pii` 分批重加密旧密文（`MyBatisPiiRotationService` 仅操作 `PiiEncryptedColumn` 编译期白名单，并保持历史 `updated_at` 不被篡改）；
3. 调用 `GET /api/admin/pii-encryption-status` 核验 `unencryptedCount == 0`、`staleKeyCount == 0`、`fullyEncrypted == true`、`allowPlaintextRead == false`；
4. 确认全量切换完毕后，再在下一窗口从 `PII_KEYS` 中摘除旧密钥 `k1`。

### 2.3 对象存储公私分桶（`STORAGE_BACKEND=s3`）与严格 CSP

Java 后端（`RelationalEngineFactory` + `S3ObjectStorageAdapter` 基于 AWS SDK v2 S3 `2.60.1`，兼容阿里云 OSS S3 协议端点与 MinIO）已支持公私双桶对象存储；`BrowserSecurityFilter` 会自动读取 `CDN_PUBLIC_ORIGIN` / `S3_PUBLIC_CDN_BASE_URL` / `S3_PUBLIC_BASE_URL` 中严格校验通过的 `https://host[:port]` 追加到 `Content-Security-Policy` 的 `img-src`，同时将 `S3_ENDPOINT`、上述源以及（`S3_PATH_STYLE_ACCESS=false` 时的）公私桶 Virtual-Host HTTPS 源安全追加到 `connect-src`。

> **生产编排校验（已随 `#723` 合入 `main`）**：`compose.prod.yaml`、`.env.prod.example` 与 `tools/check_prod_env.py` 已完整透传并预检下表环境变量；启用 `STORAGE_BACKEND=s3` 时若缺少任一必填项，`check_prod_env.py` 会在发布前直接阻断。

| 变量（后端 `MarketConfiguration` / `RelationalEngineFactory` 支持） | 说明与安全约束 |
|---|---|
| `STORAGE_BACKEND` | 设为 `s3` 启用对象存储（未设置或 `local` 时退回单机 `LocalBlobStore`） |
| `S3_ENDPOINT` | 必填；生产模式（`LIVE_MODE=true`）强制 `https://`，拒绝明文 `http://` |
| `S3_REGION` | 必填；S3/OSS 区域标识（如 `oss-cn-hangzhou`） |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | 必填；最小权限 RAM/IAM 访问凭据（`S3StorageConfig#toString()` 强制脱敏） |
| `S3_PUBLIC_BUCKET` / `S3_PRIVATE_BUCKET` | 必填；**严禁公私桶同名**（同名启动即报错），公有桶放商品图/店铺 Logo，私有桶放银行水单、资质、发票与售后凭证 |
| `CDN_PUBLIC_ORIGIN` / `S3_PUBLIC_CDN_BASE_URL` | 公开商品图 CDN 域名（生产强制 `https://`）；`compose.prod.yaml` 与 `.env.prod.example` 仅透传此两项。`BrowserSecurityFilter` 仅提取安全源追加至 `img-src`，同时**永久锁死 `default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`**（`S3_PUBLIC_BASE_URL` 仅由后端 `MarketConfiguration` / `RelationalEngineFactory` / `BrowserSecurityFilter` 兼容读取，且 `check_prod_env.py` 若检测到该变量亦执行 `https://` 校验） |
| `S3_WEBP_TRANSFORM_QUERY` | 可选；默认 `x-oss-process=image/format,webp` |
| `S3_MAX_PRESIGN_TTL_SECONDS` | 可选；私有桶预签名 URL 最大有效期，硬上限 **`<= 60` 秒** |
| `S3_MAX_OBJECT_BYTES` / `S3_PATH_STYLE_ACCESS` | 可选；单对象默认上限 10 MiB；阿里云 OSS 通常设 `false`（Virtual-Hosted Style） |

> 证据与图片上传统一经原生 Spring `MultipartFile` 端点 `POST /api/evidence/upload`（小程序 `wx.uploadFile` 与 Web 均直传 multipart，零 Base64 膨胀）。

### 2.4 审批引用、经营范围门禁、公告、银行复核与外部通道

| 变量 | 说明与约束 |
|---|---|
| `BOOTSTRAP_ADMIN_LOGIN` / `BOOTSTRAP_ADMIN_PASSWORD` | 首次启动引导初始管理员；正式管理员创建完毕后，必须在 `app.env` 中将两项置空关闭引导 |
| `FUNDS_APPROVAL_REF` / `CATEGORY_APPROVAL_REF` | 必填；对应资金与品类业务审批单编号 |
| `ENABLED_SCENES` / `ALLOWED_SELLER_TYPES` / `ALLOWED_CATEGORIES` | `compose.prod.yaml` 与 `.env.prod.example` 默认保守收敛为 `WHOLESALE`、`SELF_OPERATED`、`GENERAL,EQUIPMENT,PACKAGING`（若完全省略环境变量，`MarketRuntimeConfig` 默认为 `CLEARANCE,WHOLESALE` / `SELF_OPERATED,FACTORY,MERCHANT`） |
| `PC_STOREFRONT_ENABLED` | `compose.prod.yaml` 与 `.env.prod.example` 默认均为 `false`（Mode-A Fail-Closed；若完全省略环境变量，`MarketRuntimeConfig` 兜底回退为 `true`）；仅在明确开放 PC 商城时显式设为 `true` |
| `SITE_NOTICE` | 可选；全站公告横幅文案（留空不展示），通过 `/api/health` 下发至 PC 商城与微信小程序首页 |
| `BANK_TRANSFER_ENABLED` / `BANK_ACCOUNT_NAME` / `BANK_OPEN_BRANCH` / `BANK_ACCOUNT_NO` | 对公转账默认 `false`；仅限 `SELF_OPERATED` 自营订单使用，水单上传不等于到账，须由 `FINANCE` 人工核对真实银行流水后放行 |
| `BANK_DUAL_CHECK_THRESHOLD_CENTS` | 大额对公银行转账双人盲输复核阈值（单位：分，默认 **`500000` 即 ¥5,000**）；达到或超过该金额时，水单核验（`payment.verifyBank`）与银行无水单认领（`payment.claimBank`）强制要求初审与另一名 `FINANCE` 复核员盲输二次核验 |
| `WECHAT_PAY_ENABLED` / `WECHAT_APP_ID` / `WECHAT_APP_SECRET` / `WECHAT_PAY_ACCOUNTS_FILE` / `WX_MERCHANT_API_V3_KEY` / `WECHAT_API_V3_KEY` | 默认关闭；后端基于官方 `wechatpay-java` `0.2.17` 支持 `DIRECT`（直连普通商户）与 `PARTNER`（普通服务商）模式，兼容 `PUB_KEY_ID` 静态公钥与 `/v3/certificates` 动态平台证书池自动轮换（`#858`）；启用时通过 `/run/secrets:ro` 只读挂载商户证书与账号配置 |
| `WECHAT_SHIPPING_UPLOAD_ENABLED` | 微信支付发货信息录入同步开关（默认 `false`） |
| `WECHAT_SUBSCRIBE_NOTIFY_ENABLED` / `WECHAT_TPL_*` | 微信订阅消息网关开关（默认 `false`）；已接入 `ConfigurableWechatSubscriptionNotifier` 真实微信 `cgi-bin/stable_token` 与 `cgi-bin/message/subscribe/send` HTTP 投递（未配置真实 AppID/模板 ID 时按受控降级处理，非生产环境可开启 `WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED=true` 走模拟器） |
| `LOGISTICS_TRACKING_*` / `WAYBILL_*` | 仅支持通用 `HTTP_JSON` 网关或默认 `NONE`（未配置网关时 fail-closed 返回 `503`） |

> **PC 商城与微信资金关键边界**：
> 1. PC 商城已支持**微信 Native 扫码支付**（通过 `POST /api/wechat/native-prepay` 生成扫码二维码，并结合订单读取与低频主动查单同步到账状态；H5 支付暂未实现），同时保留对公银行转账（自营订单开启时）与微信小程序支付；
> 2. 当前**未实现微信平台收付通、自动分账或自动提现**；普通商户号不得未经法务/合规审批默认代收所有第三方商家货款（详见 [微信接入与资金边界](../微信接入与资金边界.md)）。

### 2.5 可选云托管 Redis / Redisson 分布式状态（`REDIS_*`）

`compose.prod.yaml` 与 `.env.prod.example` 均已透传全部 10 项 `REDIS_*` 环境变量（当前单机生产默认 `REDIS_ENABLED=false`）。启用 `REDIS_ENABLED=true` 时，[tools/check_prod_env.py](../../tools/check_prod_env.py) 会在发布前执行以下强校验：

| 变量 | 默认值（`compose.prod.yaml`） | `check_prod_env.py` 与运行期约束 |
|---|---|---|
| `REDIS_ENABLED` | `false` | 仅允许 `true` / `false`；设为 `true` 时同时启用只读目录缓存、`RedissonWechatTokenStore` 与 `RedissonRateLimitBackend` |
| `REDIS_HOST` | 空 | 启用时必填；仅允许 `[A-Za-z0-9._:\[\]-]{1,255}`，**禁止**本地或占位域名（`localhost` / `127.0.0.1` / `::1` / `example.com`） |
| `REDIS_PORT` | `6379` | 整数，范围 `1`–`65535` |
| `REDIS_DATABASE` | `0` | 整数，范围 `0`–`15` |
| `REDIS_USERNAME` | 空 | 可选（云 Redis ACL 用户名） |
| `REDIS_PASSWORD` | 空 | 启用时在生产环境（`LIVE_MODE=true`）必填非空 |
| `REDIS_TIMEOUT_MS` | `300` | 整数，范围 `50`–`10000`（连接与命令超时毫秒数） |
| `REDIS_SSL` | `true` | 仅允许 `true` / `false`；生产跨网络访问托管 Redis 非 `true` 时输出 `[WARN]` 提示（若不经 `compose.prod.yaml` 直接裸跑 `application.yml`，代码默认回退 `false`） |
| `REDIS_KEY_PREFIX` | `yifulu:prod:` | 仅允许 `[A-Za-z0-9._:-]{1,64}`（本地 `compose.yaml` 默认 `yifulu:dev:`；`application.yml` 裸跑默认 `yifulu:cache:`） |
| `REDIS_POOL_MAX` | `16` | 整数，范围 `2`–`256`（Redisson 线程池收敛至 4，适配容器 `pids_limit: 256`） |

---

## 3. 定时任务运行与运维观察（`market-trigger/job/` · 4 个 `@Scheduled` 任务 + `SchedulerHeartbeat`）

全部后台调度均统一收口于 `com.yifulu.market.trigger.job` 并受 ArchUnit 守卫（共 **5 个组件**：4 个 `@Scheduled` 触发器 + 1 个心跳器 `SchedulerHeartbeat`）。所有写任务均由 `JobLeaseCoordinator` 基于 `scheduler_lease` 表抢占 60 秒 TTL 分布式租约并持续续约围栏（失锁立即中止）：

| 任务 / 组件 | 默认调度周期（可配置属性） | 租约与职责 | 运维观察要点 |
|---|---|---|---|
| `OrderExpirationJob` | 30 秒（`market.jobs.delay:30000`） | 扫描超时未支付订单、到期库存预占与超时未自提包裹并释放/关单 | 走 `shipment` / `trade_order` / `stock_reservation` 复合索引分页；关注超时释放堆积与死锁重试日志 |
| `WechatReconcileJob` | 30 秒（`market.jobs.wechat-reconcile-delay:30000`） | 补偿查询不确定状态的微信支付单与退款单，避免掉单或重复退款 | 走 `ix_payment_order_channel_state_id`、`ix_refund_order_state_id_payment` 索引；遇长期滞留 `CLOSING` / `ABNORMAL` 须人工向微信商户平台查单核实，**严禁直接改库放货** |
| `WechatShippingSyncJob` | 30 秒（`market.jobs.wechat-shipping-delay:30000`） | 将已发货订单状态同步至微信支付发货信息管理接口并处理退避重试 | 关注 `wechat_shipping_sync` 失败重试计数与外部 API 限流/超时日志；`access_token` 在 `REDIS_ENABLED=true` 时由 `RedissonWechatTokenStore`（`#826`/`#829` singleflight 修复）跨实例共享并支持本地快照 Fail-Open，`REDIS_ENABLED=false` 时使用进程内有界内存实现 |
| `RetentionCleanupJob` | 1 小时（`market.jobs.cleanup-delay:3600000`） | 租约 `job:retention.cleanup`；按 `LIMIT 500` 独立短事务循环清理过期 `user_session` 与超过 30 天的 `command_receipt`（单轮最多 100 批） | 关注结构化日志 `job.retention_cleanup.summary` 与 `job.retention_cleanup.lease_lost`；防止高频表无限增长 |
| `SchedulerHeartbeat` | 随任务周期更新 | 隔离捕获单任务异常并维护调度存活心跳，向 `MarketHealthMonitor` 暴露调度健康状态 | 通过 `GET /api/health` 与 `/actuator/health/readiness` 持续监控 |

> **调度与异步线程池说明**：
> - `@EnableScheduling` 触发器当前仍共用 Spring 默认单任务调度线程；如某个慢任务耗时拉长，将顺延同周期内其他任务执行，多实例/高吞吐阶段可按需拆分独立调度线程池；
> - 业务侧异步任务已于 `#857` 统一收口至 `MarketAsyncConfig` 声明的 2 个 Spring 托管 `ThreadPoolTaskExecutor`：`wechatSubscriptionNotifyExecutor`（`core=1/max=2/queue=256`，承接 `DefaultEventJournal` 微信订阅通知）与 `wechatCompensationExecutor`（`core=4/max=4/queue=64`，承接 `WechatCompensationJob` 并发查单补偿），统一配置 `waitForTasksToCompleteOnShutdown=true`（`awaitTerminationSeconds=15`）、SLF4J MDC 上下文透传与 Micrometer `ExecutorServiceMetrics` 线程池监控指标。

---

## 4. 发布前预检、加密备份恢复与应急回滚 SOP

### 4.1 发布前强制预检

在目标宿主机部署前，必须先执行离线环境自检（零外部依赖，且绝不回显密钥原值）与 Compose 配置语法核验：

```bash
# 1. 生产环境与独立备份配置预检（宿主机 Nginx 经回环反代时按需追加 --allow-loopback-proxy）
python3 tools/check_prod_env.py \
  --app-env /etc/yifulu/app.env \
  --backup-env /etc/yifulu/backup.env

# 2. 校验 compose.prod.yaml 渲染无缺失必填项
docker compose -f compose.prod.yaml --env-file /etc/yifulu/app.env config > /dev/null

# 3. 启动/滚动发布并验证就绪探针
docker compose -f compose.prod.yaml --env-file /etc/yifulu/app.env up -d
curl -fsS http://127.0.0.1:8080/actuator/health/readiness
```

### 4.2 离机加密备份与最小权限恢复演练

备份与恢复使用独立的 `/etc/yifulu/backup.env`（模板见 [.env.backup.example](../../.env.backup.example)，包含独立的 `BACKUP_ENCRYPTION_KEY` 与仅拥有 `yifulu_rv_%.*` 权限的 `RESTORE_VERIFY_*` 账号）：

```bash
# 1. 执行 mysqldump + 私有证据归档 + SHA-256 清单 + AES-256-GCM 流式分块加密备份
python3 tools/backup_market.py --out /var/backups/yifulu/market-$(date -u +%Y%m%dT%H%M%SZ).enc

# 2. 定期在隔离临时库（yifulu_rv_*_restore_verify_test）执行全量解密、清单校验与恢复演练
python3 tools/restore_verify.py --backup /var/backups/yifulu/market-<ts>.enc
```

> **DR 工具基线（已随 `#723` 合入 `main`）**：`tools/backup_market.py`、`tools/restore_verify.py` 与 `com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier` 已适配 `mysql-v2`、`LocalBlobStore` 分层目录及 `STORAGE_BACKEND=s3`；正式上线前仍须在真实云端环境完成一次加密备份与隔离恢复实操演练。

### 4.3 应急回滚准则

1. **应用层回滚**：保持上一版本不可变镜像标签（`APP_IMAGE=yifulu-clearance-wholesale:<prev-tag>`），切回镜像标签后重启容器，并通过 `/actuator/health/readiness` 确认摘流恢复；
2. **数据库迁移红线**：Flyway 迁移仅做前向兼容变更，**严禁在生产直接回删列或篡改已应用迁移**；若确需恢复至发布前数据点，须先停写摘流，基于最新加密备份与 RDS PITR 演练核验后切换；
3. **异常资金处置红线**：任何支付/退款处于 `UNKNOWN` / `CLOSING` / `ABNORMAL` 时，严禁通过 SQL 手工改状态放货或强行退库，须先在微信商户后台或银行对公网银核实真实资金事实，再走平台财务双人复核（Maker-Checker）闭环。

---

## 5. 真实代码差距盘点与上线前待验收边界（已对齐 `#723` 与 P1 商业化批次）

### 5.1 P0 上线硬阻断处置台账（已随 `#723` 合入 `main`）

以下三项前期盘点出的上线硬阻断已随 `#723`（`c66d1ed0`）完成代码与门禁落地：

1. **DR 备份与恢复脚本适配 `mysql-v2`、`LocalBlobStore` 分层目录与 S3（已落地）**：
   - `tools/backup_market.py`、`tools/restore_verify.py` 与 `RestoreIntegrityVerifier` 已适配 `mysql-v2` 全表清单、加密证据分层归档与 `STORAGE_BACKEND=s3`；
2. **生产编排 S3/CDN 环境变量与 Nginx 路由 / CSP 对齐（已落地）**：
   - `compose.prod.yaml`、`.env.prod.example` 与 `tools/check_prod_env.py` 已补齐 `STORAGE_BACKEND`、`S3_*`、`CDN_PUBLIC_ORIGIN` 透传与防呆校验；
   - [deploy/nginx-cdn-oss.conf](../../deploy/nginx-cdn-oss.conf) 当前按三级 `limit_req_zone` 覆盖路由：`yifulu_auth_strict`（`15r/m, burst=20`）覆盖 `^/api/(auth/|wechat/((native-)?prepay|close|refund))`（刻意排除 `/api/wechat/notify/{accountKey}` 防腾讯回调 429）；`yifulu_trade_ops`（`60r/m, burst=30`）覆盖 `^/api/(wechat/query|commands/(payment|aftersales|refund)\.)`；`yifulu_api_general`（`30r/s, burst=60`）覆盖 `/api/` 与 `/`（`/api/pickup-code/lookup` 当前归入 `/api/` 常规限流，由应用层 `pickupActorFailures` / `pickupIpFailures` 滑动失败桶兜底）。各反代 `location` 均配置 `proxy_hide_header Content-Security-Policy` 等指令消除上游重复头，但模板本身在 `server` 与各 `location` 块仍保留静态 `Content-Security-Policy`（含 `https://cdn.example.com`），上线替换真实域名时须与 `/etc/yifulu/app.env` 的 `CDN_PUBLIC_ORIGIN` / `S3_PUBLIC_CDN_BASE_URL` 保持同步；
3. **S3 并发快速健康探针、Prometheus 指标与阻断式 Trivy 门禁（已落地）**：
   - `S3ObjectStorageAdapter.healthy()` 已改为 2s 级超时并发双桶探针，匹配 `compose.prod.yaml` `HEALTHCHECK` 5s 窗口；
   - `application.yml` 已暴露 `prometheus` 指标并配齐自定义健康 Gauge；仓库告警模板 [deploy/prometheus-alerts.yml](../../deploy/prometheus-alerts.yml) 当前包含 **6 条基础告警**（`YifuluServiceDown`、`YifuluStorageOrDiskUnhealthy`、`YifuluSchedulerStalled`、`YifuluWechatShippingSyncDead`、`YifuluHighHttp5xxRate`、`YifuluHighHttp429Burst`），后续在生产开启 `REDIS_ENABLED=true` 时建议增补 `market_cache_degraded_total` 降级告警；
   - `.github/workflows/security-gate.yml` 中 Trivy 扫描已启用 `--exit-code 1` 阻断；`httpcore5` 通过排除无用 `aws-sdk:apache5-client` 并在根 `pom.xml` 锁定 `5.4.4` 修复 `CVE-2026-54399`/`CVE-2026-54428`；Spring Framework `6.2.19`（OSS 末版）不可达 CVE（`CVE-2026-47884` XsltView / `CVE-2026-47890` SSE 视图片段 / `CVE-2026-47889` WebFlux+Jetty Cookie SameSite / `CVE-2026-59282` WebDataBinder `@ModelAttribute` / `CVE-2026-59313` `SseEmitter` SSE，共 5 条）通过 PURL+期限受控的 `.trivyignore.yaml` 配合 `--show-suppressed` 透明治理，待后续专项升级至 Spring Boot 4.x / Spring Framework 7.x 后移除。

### 5.2 P1 / P2 已知能力边界（后续演进与审批约束）

- **账号与身份**：已实现登录态自助修改密码（`POST /api/auth/change-password`）、管理员审计重置密码（`POST /api/auth/admin/reset-password`）及小程序 `wx_*` 账号与 PC 账密跨端绑定（`POST /api/auth/bind-credentials`）；`#858` 已升级为默认 `Argon2id` 口令哈希（`spring-security-crypto` + `bcprov-jdk18on 1.87`），登录时兼容存量 `pbkdf2-sha256$` 并无锁计算 + `FOR UPDATE` 原子无感升级；尚无短信验证码登录与短信自助找回密码；
- **支付、证书与对账**：PC 端已支持微信 Native 扫码付（暂无 H5 支付）；`#858` 已在 `WechatV3Gateway` 实现 `/v3/certificates` 动态平台证书池与自动轮换（Singleflight 防击穿、60s 刷新冷却、12h TTL、零 I/O 签名头预检，同时保持静态 `PUB_KEY_ID` 商户公钥模式兼容）；财务对账已支持平台级跨商家汇总对账（`merchantId: ""`）与单商家对账，仍无 `tradebill` / `fundflowbill` 自动拉取；无收付通/自动分账；
- **微信订阅消息与手机授权**：后端 `ConfigurableWechatSubscriptionNotifier` 已接入真实微信 `stable_token` + `subscribe/send` HTTP 网关，小程序已接入 `wx.requestSubscribeMessage` 订阅引导（需在生产配置正式小程序模板 ID 方可真发）；`V10` 加密手机号列与接口保留在后端，但 `#813` 已从小程序 UI 移除收费 `open-type="getPhoneNumber"` 按钮，改为纯 `wx.login` 一点即登 + 收货地址维护联系电话；
- **物流与面单**：仅提供通用 `HTTP_JSON` 协议适配器（无顺丰/中通/菜鸟/快递100 等主流快递公司原生适配器）；
- **Redisson 分布式状态与三域熔断隔离（已对齐 `#826`–`#859`）**：`REDIS_ENABLED=true` 时，`MarketCacheConfig` 同时启用三项共享能力并由 **`Resilience4j 2.4.0` 三域独立熔断器**隔离防级联雪崩——① `redis-catalog-cache`：公开只读目录/店铺/详情/类目 Caffeine L1 + Redisson L2 两级 Spring Cache（`#840`–`#850` Pub/Sub 异步失效、`lazyInitialization=true`、有界 LRU 容量、严格白名单 JSON 编解码，熔断或冷启动未就绪时自动走 `LocalOnlyFallbackCache`）；② `redis-wechat-token`：`RedissonWechatTokenStore`（`#826`/`#829` 微信 `stable_token` 多实例共享与 singleflight 强刷竞态修复）；③ `redis-rate-limiter`：`RedissonRateLimitBackend`（`#832` 覆盖 `ApiRateLimiters` 全部 **16 个**限流/防爆破桶的 Lua `RScript` 后端，所有业务键先经 **SHA-256 哈希**，Redis 与降级日志零明文 IP/账号，熔断时回退本地 `Bucket4j 8.24.0` + `Caffeine`）。三者遇 Redis 故障均独立 Fail-Open 无缝降级，上报 Counter `market.cache.degraded`（Prometheus `market_cache_degraded_total`）与 Resilience4j Micrometer 熔断指标，同时由 `MarketHealthMonitor` 暴露 Gauge `market.health.cache`（Prometheus `market_health_cache`），不阻断 `readiness` 探针。当前单机生产默认 `REDIS_ENABLED=false`，使用 Caffeine 与本地 Bucket4j 有界内存实现；`@EnableScheduling` 仍共用单线程池，双上游示例（`app-1`/`app-2`）须待开启托管 Redis 并完成调度线程池评估后再行切换。

### 5.3 生产已核验项与剩余开业前置清单

截至 2026-12-29，以下线上实境项已在生产环境（`https://mall.juyifanghao.com`）实测通过（真机实付验收日期为 2026-12-26），其余外部审批与扩容项如实保留待办：

- [x] **阿里云单机生产部署与每日加密灾备**：完成 `2C2G` 生产宿主机、最小权限 MySQL 8.0（`V1–V11`）、ZeroSSL 自动续期 Nginx 网关部署，实测跑通 `backup_market.py --out` + `restore_verify.py --backup` 隔离恢复演练并配置每日凌晨定时备份；
- [x] **真实微信实付与原路退款闭环（小程序 JSAPI）**：绑定正式普通商户号（`1003057122`，微信支付公钥模式 `PUB_KEY_ID`），真机跑通 `0.01 元` 实付、异步回调验签（HTTP 204）、真机 `wx.uploadFile` 传图售后、财务双人复核（Maker-Checker）及 `0.01 元` 原路退款到账；
- [x] **微信小程序真机体验版验证与上传**：17 页旗舰版 `v1.0.3`（主包 `1.0 MB` / 总包 `1.3 MB`，全量 PNG 离线图标）已上传微信后台（`wxf04b0b4fd86b4a1c`）；
- [ ] **管局小程序 ICP 备案过审与正式提审**：微信企业认证已完成，待管局备案审核通过后在微信后台将 `v1.0.3` 提交官方发版审核；
- [ ] **业务与法务书面签收及首批真货上架**：完成 [老板需求确认清单](../product/01-老板需求确认清单.md) 与 [第一阶段试点方案草案](../product/02-第一阶段试点方案草案.md)（D1–D9）正式签字（营业执照未增项「旧货销售」前仅开放自营批发），录入首批真实商品并按需在商户平台开通 PC `Native` 扫码支付权限；
- [ ] **后续规模演进项（v1.1+）**：托管 RDS TDE / OSS 公私双桶 + CDN 切换、容量压测及第三方真实物流/电子面单网关对接。
