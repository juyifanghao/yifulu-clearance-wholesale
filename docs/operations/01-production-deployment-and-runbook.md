# 生产部署、环境变量与运维手册

> 权威文档总索引：[docs/README.md](../README.md) · 架构全景：[七模块 DDD 全景架构](../architecture/01-ddd-7module-architecture.md) · 微信资金红线：[微信接入与资金边界](../微信接入与资金边界.md) · Nginx 模板：[deploy/README.md](../../deploy/README.md)

本文档为易富路 B2B 平台的唯一权威生产部署与日常运维手册，覆盖根目录生产镜像与编排、生产环境变量与安全红线、OSS 公私分桶与 CSP 策略、后台 5 个定时任务运维观察、发布前预检、加密备份恢复与应急回滚 SOP。

---

## 1. 唯一生产镜像与生产编排拓扑

本仓库仅维护**一份生产构建镜像定义**与**一份生产编排文件**（已彻底清理历史冗余构建与旧迁移）：

- **唯一生产镜像**：根目录 [Dockerfile](../../Dockerfile)（多阶段构建：`node:22-alpine` 校验并构建 `clients/admin-web` → `maven:3.9.9-eclipse-temurin-17` 打包 `market-app-2.1.0-candidate.jar` → `eclipse-temurin:17-jre` 最小运行镜像）。
  - 默认运行参数：`LIVE_MODE=true`、`STORE_BACKEND=mysql-v2`、`TEST_PAYMENTS_ENABLED=false`、`WECHAT_PAY_SIMULATOR_ENABLED=false`、`WECHAT_SHIPPING_SIMULATOR_ENABLED=false`；
  - 容器加固：非特权用户 `yifulu`（`10001:10001`）、`JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError"`、`STOPSIGNAL SIGTERM`；
  - 就绪探针：`HEALTHCHECK` 探测 `http://127.0.0.1:${PORT}/actuator/health/readiness`。
- **唯一生产编排**：根目录 [compose.prod.yaml](../../compose.prod.yaml)（配合 [.env.prod.example](../../.env.prod.example) 与独立备份模板 [.env.backup.example](../../.env.backup.example)）。
  - 容器级防御：`read_only: true`、`cap_drop: [ALL]`、`pids_limit: 256`、`mem_limit: 1536m`、`security_opt: [no-new-privileges:true]`、`tmpfs: /tmp:rw,noexec,nosuid,nodev,size=64m`；
  - 网络边界：应用端口仅绑定 `127.0.0.1:${APP_PORT:-8080}:8080`，外部流量须经前置 TLS 反向代理（Nginx / SLB，参考 [deploy/nginx-cdn-oss.conf](../../deploy/nginx-cdn-oss.conf)）接入。

```text
终端（微信小程序 / PC 浏览器 / 管理后台）
  │ HTTPS (TLS 1.2+/1.3, HSTS, 严格 CSP)
  ▼
Nginx / 云 SLB（deploy/nginx-cdn-oss.conf）
  ├── 公开商品图片 ──► CDN ──► OSS 公有桶（WebP 转换 + HTTPS CDN 源）
  └── /api/* & /console/* ──► compose.prod.yaml 生产应用容器 (127.0.0.1:8080, mysql-v2)
                                ├── 托管 RDS MySQL 8.0/8.4（VPC 内网 + RDS TDE + 42 表 V1__baseline.sql）
                                ├── 对象存储（STORAGE_BACKEND=s3 公私双桶 + <=60s 私有预签名）
                                └── 微信支付 APIv3（wechatpay-java）/ 外部物流网关（HTTPS）
```

---

## 2. 生产环境变量权威清单

所有真实生产密钥文件必须存放于 Git 仓库与 Docker 构建上下文之外（如 `/etc/yifulu/app.env` 与 `/etc/yifulu/backup.env`，权限 `chmod 600`），严禁提交进 Git。`BACKUP_ENCRYPTION_KEY` **严禁注入在线应用容器**。

### 2.1 数据库与 RDS TDE（必填，Fail-Fast）

| 变量 | 说明与安全约束 |
|---|---|
| `STORE_BACKEND` | 固定 `mysql-v2`（唯一受支持的持久化引擎） |
| `LIVE_MODE` | 固定 `true`（强制禁用测试支付、微信支付/发货模拟器，开启严格校验） |
| `JDBC_URL` | 生产独立 MySQL 8.0/8.4 连接串，必须启用 TLS（如 `sslMode=VERIFY_IDENTITY`）与 `serverTimezone=UTC` |
| `DB_USER` / `DB_PASSWORD` | 最小权限业务库账号（仅授业务库 DML 及受控迁移权限，**严禁授予 `DROP` 权限**） |
| `FLYWAY_ENABLED` | 默认 `true`；启动期由 `MarketFlywayMigrator` 执行 `classpath:db/migration-v2`（42 表 `V1__baseline.sql`） |
| `TRUSTED_PROXY_CIDRS` | 必填；仅填写前置 TLS 反代实际连接容器的源 IP/CIDR（默认 `compose.prod.yaml` 桥接网关为 `172.30.0.1/32`），防止 `X-Forwarded-For` 伪造绕过限流 |

> **落盘加密策略**：数据库整库静态落盘加密交由云 **RDS TDE** 承担；应用层不重复加密非敏感列。

### 2.2 应用层 3 类 PII 敏感字段密钥环与在线轮换（必填，Fail-Fast）

应用层 AES-256-GCM 仅加密 3 类强敏感信息（5 张表 5 列：`trade_order.phone_enc`、`fulfillment_dispatch.phone_enc`、`invoice_profile.bank_account_enc`、`invoice_request.bank_account_enc`、`shipment.pickup_code_enc`）：

| 变量 | 说明与安全约束 |
|---|---|
| `PII_KEYS` | 必填；AES-256-GCM 密钥环，格式 `<kid>:<64-hex-or-base64>`，支持逗号分隔多版本（如 `k1:<key1>,k2:<key2>`）；严禁与 `PII_BLIND_INDEX_KEY` 或 `BACKUP_ENCRYPTION_KEY` 复用 |
| `PII_ACTIVE_KEY_ID` | 必填；当前写入使用的活跃密钥 ID（如 `k2`），必须存在于 `PII_KEYS` 中 |
| `PII_BLIND_INDEX_KEY` | 必填；独立 256-bit HMAC-SHA256 盲索引密钥（用于 `phone_bidx`、`bank_account_bidx`），禁止与 `PII_KEYS` / `BACKUP_ENCRYPTION_KEY` 重合 |
| `PII_ALLOW_PLAINTEXT_READ` | 生产默认 `false`（Fail-Closed：若启动时检测到 `unencryptedCount > 0` 直接拒绝启动，错误码 `PII_PLAINTEXT_FORBIDDEN`） |
| `PICKUP_SECRET` | 必填高熵随机串（`>= 32` 字符）；注：P0-4 后门店自提 8 位码核销已改用随机码 + `shipment.pickup_code_hash` 索引，**不再受 `PICKUP_SECRET` 轮换影响** |

**PII 密钥在线轮换（`k1 → k2`）标准步骤**：
1. 在 `/etc/yifulu/app.env` 追加新密钥并切换活跃 ID：`PII_KEYS=k1:<旧密钥>,k2:<新密钥>`、`PII_ACTIVE_KEY_ID=k2`，滚动重启应用；
2. 平台超级管理员调用 `POST /api/admin/reencrypt-pii` 分批重加密旧密文（`MyBatisPiiRotationService` 仅操作 `PiiEncryptedColumn` 编译期白名单，并保持历史 `updated_at` 不被篡改）；
3. 调用 `GET /api/admin/pii-encryption-status` 核验 `unencryptedCount == 0`、`staleKeyCount == 0`、`fullyEncrypted == true`、`allowPlaintextRead == false`；
4. 确认全量切换完毕后，再在下一窗口从 `PII_KEYS` 中摘除旧密钥 `k1`。

### 2.3 对象存储公私分桶（`STORAGE_BACKEND=s3`）与严格 CSP

生产多实例部署或云上部署必须配置 `STORAGE_BACKEND=s3`（基于官方 AWS SDK v2 S3 `2.60.1` 的 `S3ObjectStorageAdapter`，兼容阿里云 OSS S3 协议端点与 MinIO）：

| 变量 | 说明与安全约束 |
|---|---|
| `STORAGE_BACKEND` | 设为 `s3` 启用对象存储（默认 `local` 仅适用于单机加密卷场景） |
| `S3_ENDPOINT` | 必填；生产模式（`LIVE_MODE=true`）强制 `https://`，拒绝明文 `http://` |
| `S3_REGION` | 必填；S3/OSS 区域标识（如 `oss-cn-hangzhou`） |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | 必填；最小权限 RAM/IAM 访问凭据（`S3StorageConfig#toString()` 强制脱敏） |
| `S3_PUBLIC_BUCKET` / `S3_PRIVATE_BUCKET` | 必填；**严禁公私桶同名**（同名启动即报错），公有桶放商品图/店铺 Logo，私有桶放银行水单、资质、发票与售后凭证 |
| `S3_PUBLIC_CDN_BASE_URL`（或 `CDN_PUBLIC_ORIGIN` / `S3_PUBLIC_BASE_URL`） | 公开商品图 CDN 域名（生产强制 `https://`）；`BrowserSecurityFilter` 自动提取严格校验后的 `https://host[:port]` 追加至响应头 `Content-Security-Policy` 的 `img-src`，同时**永久锁死 `default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`** |
| `S3_WEBP_TRANSFORM_QUERY` | 可选；默认 `x-oss-process=image/format,webp` |
| `S3_MAX_PRESIGN_TTL_SECONDS` | 可选；私有桶预签名 URL 最大有效期，硬上限 **`<= 60` 秒** |
| `S3_MAX_OBJECT_BYTES` / `S3_PATH_STYLE_ACCESS` | 可选；单对象默认上限 10 MiB；阿里云 OSS 通常设 `false`（Virtual-Hosted Style） |

> 证据与图片上传统一经原生 Spring `MultipartFile` 端点 `POST /api/evidence/upload`（小程序 `wx.uploadFile` 与 Web 均直传 multipart，零 Base64 膨胀）。

### 2.4 审批引用、经营范围门禁、微信支付 APIv3 与 PC 商城支付边界

| 变量 | 说明与约束 |
|---|---|
| `BOOTSTRAP_ADMIN_LOGIN` / `BOOTSTRAP_ADMIN_PASSWORD` | 首次启动引导初始管理员；正式管理员创建完毕后，必须在 `app.env` 中将两项置空关闭引导 |
| `FUNDS_APPROVAL_REF` / `CATEGORY_APPROVAL_REF` | 必填；对应资金与品类业务审批单编号 |
| `ENABLED_SCENES` / `ALLOWED_SELLER_TYPES` / `ALLOWED_CATEGORIES` | Mode-A 首发默认保守收敛为 `WHOLESALE`、`SELF_OPERATED`、`GENERAL,EQUIPMENT,PACKAGING` |
| `PC_STOREFRONT_ENABLED` | `compose.prod.yaml` 默认 `false`；仅在明确开放 PC 商城时显式开启 |
| `BANK_TRANSFER_ENABLED` / `BANK_ACCOUNT_NAME` / `BANK_OPEN_BRANCH` / `BANK_ACCOUNT_NO` | 对公转账默认关闭；开启后水单上传不等于到账，须由 `FINANCE` 人工核对真实银行流水后放行 |
| `WECHAT_PAY_ENABLED` / `WECHAT_APP_ID` / `WECHAT_APP_SECRET` / `WECHAT_PAY_ACCOUNTS_FILE` / `WX_MERCHANT_API_V3_KEY` / `WECHAT_API_V3_KEY` | 默认关闭；后端基于官方 `wechatpay-java` `0.2.17` 支持 `DIRECT`（直连普通商户）与 `PARTNER`（服务商）模式，启用时通过 `/run/secrets:ro` 只读挂载商户证书与账号配置 |
| `WECHAT_SHIPPING_UPLOAD_ENABLED` | 微信支付发货信息录入同步开关（默认 `false`） |
| `LOGISTICS_TRACKING_*` / `WAYBILL_*` | 外部物流轨迹与电子面单网关配置，默认 `NONE`（未配置网关时 fail-closed 返回 `503`） |

> **PC 商城与微信资金关键边界**：
> 1. 当前**未实现 PC 端微信 Native 扫码支付**，PC 商城仅支持在获批范围下浏览/议价/下单与对公转账（若开启）或引导至微信小程序完成微信支付；
> 2. 当前**未实现微信平台收付通、自动分账或自动提现**；普通商户号不得未经法务/合规审批默认代收所有第三方商家货款（详见 [微信接入与资金边界](../微信接入与资金边界.md)）。

---

## 3. 定时任务运行与运维观察（`market-trigger/job/` · 5 个组件）

全部后台调度均统一收口于 `com.yifulu.market.trigger.job` 并受 ArchUnit 守卫，所有写任务均由 `JobLeaseCoordinator` 基于 `scheduler_lease` 表抢占 60 秒 TTL 分布式租约并持续续约围栏（失锁立即中止）：

| 任务 / 组件 | 默认调度周期（可配置属性） | 租约与职责 | 运维观察要点 |
|---|---|---|---|
| `OrderExpirationJob` | 30 秒（`market.jobs.delay:30000`） | 扫描超时未支付订单、到期库存预占与超时未自提包裹并释放/关单 | 走 `shipment` / `trade_order` / `stock_reservation` 复合索引分页；关注超时释放堆积与死锁重试日志 |
| `WechatReconcileJob` | 30 秒（`market.jobs.wechat-reconcile-delay:30000`） | 补偿查询不确定状态的微信支付单与退款单，避免掉单或重复退款 | 走 `ix_payment_order_channel_state_id`、`ix_refund_order_state_id_payment` 索引；遇长期滞留 `CLOSING` / `ABNORMAL` 须人工向微信商户平台查单核实，**严禁直接改库放货** |
| `WechatShippingSyncJob` | 30 秒（`market.jobs.wechat-shipping-delay:30000`） | 将已发货订单状态同步至微信支付发货信息管理接口并处理退避重试 | 关注 `wechat_shipping_sync` 失败重试计数与外部 API 限流/超时日志 |
| `RetentionCleanupJob` | 1 小时（`market.jobs.cleanup-delay:3600000`） | 租约 `job:retention.cleanup`；按 `LIMIT 500` 独立短事务循环清理过期 `user_session` 与超过 30 天的 `command_receipt`（单轮最多 100 批） | 关注结构化日志 `job.retention_cleanup.summary` 与 `job.retention_cleanup.lease_lost`；防止高频表无限增长 |
| `SchedulerHeartbeat` | 随任务周期更新 | 隔离捕获单任务异常并维护调度存活心跳，向 `MarketHealthMonitor` 暴露调度健康状态 | 通过 `GET /api/health` 与 `/actuator/health/readiness` 持续监控 |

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
python3 tools/backup_market.py

# 2. 定期在隔离临时库（yifulu_rv_*_restore_verify_test）执行全量解密、清单校验与恢复演练
python3 tools/restore_verify.py
```

### 4.3 应急回滚准则

1. **应用层回滚**：保持上一版本不可变镜像标签（`APP_IMAGE=yifulu-clearance-wholesale:<prev-tag>`），切回镜像标签后重启容器，并通过 `/actuator/health/readiness` 确认摘流恢复；
2. **数据库迁移红线**：Flyway 迁移仅做前向兼容变更，**严禁在生产直接回删列或篡改已应用迁移**；若确需恢复至发布前数据点，须先停写摘流，基于最新加密备份与 RDS PITR 演练核验后切换；
3. **异常资金处置红线**：任何支付/退款处于 `UNKNOWN` / `CLOSING` / `ABNORMAL` 时，严禁通过 SQL 手工改状态放货或强行退库，须先在微信商户后台或银行对公网银核实真实资金事实，再走平台财务双人复核（Maker-Checker）闭环。

---

## 5. 上线前外部待验收清单（诚实未验证边界）

当前仓库已完成架构重构、CI Core 4 Gates、真实 MySQL 8.4 并发与 EXPLAIN 集成测试以及 5 条 Playwright 黄金主链路验证，但**以下外部实境项尚未执行，必须作为正式上线前必过签收项**：

- [ ] **业务与法务书面签收**：完成 [老板需求确认清单](../product/01-老板需求确认清单.md) 与 [第一阶段试点方案草案](../product/02-第一阶段试点方案草案.md)（D1–D9）拍板，落实 `FUNDS_APPROVAL_REF` 与 `CATEGORY_APPROVAL_REF`；
- [ ] **真实微信实付与对账闭环**：配置正式微信商户号与证书，完成 0.01 元真钱支付、微信回调验签解密、发货信息录入同步、原路退款与次日账单核对；
- [ ] **微信小程序真机与提审验收**：在微信开发者工具与 iOS/Android 真机验证全部 15 个页面、HTTPS 合法域名、`wx.uploadFile` 上传、隐私指引与类目提审；
- [ ] **云端真实生产拓扑与压测**：完成真实阿里云/云主机 RDS TDE、OSS 公私双桶 + CDN HTTPS、Nginx TLS/限流部署，并开展目标并发量级下的多实例容量压测、故障注入与加密备份恢复实操演练；
- [ ] **真实物流/电子面单网关对接**：接入真实承运商或聚合电子面单接口，完成取号与轨迹回传验收。
