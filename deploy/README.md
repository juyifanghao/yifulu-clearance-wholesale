# 易富路 B2B 平台阿里云生产化部署与上云核对清单

本目录提供易富路尾货与批发 B2B 平台在**阿里云生产环境**部署所需的容器镜像构建、双实例编排与 Nginx/CDN/OSS 网关配置模板。遵循总体规划（`master-plan.md` 阶段 5）：**2 台应用实例 + 托管 RDS MySQL 8.0 + 托管 Tair/Redis + OSS 公私双桶 + CDN + 短信服务 + SLB/Nginx（不上 K8s）**。

---

## 1. 部署资产清单

| 文件 | 用途 | 核心安全基线 |
| --- | --- | --- |
| `deploy/Dockerfile` | 多阶段构建（Maven/JDK 17 编译 + JRE 17 运行） | 非 root 用户 `yifulu`（UID/GID `10001`）、`JAVA_TOOL_OPTIONS` `-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError`、`-Duser.timezone=UTC`、`SIGTERM` 优雅停机、`/api/health` 健康检查 |
| `deploy/docker-compose.prod.yml` | 双实例 `app-1`/`app-2` + `nginx` 生产编排模板 | 全部敏感密钥强制 `${VAR:?must be set}` 注入，**零明文默认密码**、`user: "10001:10001"`、`cap_drop: [ALL]`、`pids_limit: 256`、`noexec,nosuid,nodev` tmpfs、只读根文件系统、`no-new-privileges` |
| `deploy/nginx-cdn-oss.conf` | TLS 终止、严格 CSP、API 反代与 OSS WebP 透传 | TLS 1.2+/1.3、HSTS、零 `'unsafe-inline'` 脚本 CSP、`limit_req_zone`、`/api/` 透传追踪头、公有图 WebP + `Vary: Accept` |

---

## 2. 阿里云上云前置核对清单（上线前逐项打勾）

### 2.1 合规与域名（人工审批强前置）
- [ ] 在阿里云完成企业主体 **ICP 备案**，获得正式备案号并写入环境变量 `YIFULU_ICP_FILING_NO`（例如 `浙ICP备2026XXXXXX号-1`）。
- [ ] 为主站域名（如 `market.example.com`）与公共图片 CDN 域名（如 `cdn.example.com`）申请并托管受信任 HTTPS 证书（开启自动续期告警）。
- [ ] 核对小程序后台合法 `request` / `downloadFile` 域名全部为 HTTPS 备案域名。

### 2.2 计算与负载均衡（ECS + SLB）
- [ ] 在同一 VPC 不同可用区部署 2 台应用节点（或通过双实例容器 + SLB 7 层转发），开放内网 `8080` 端口供 SLB/Nginx 转发，禁止 `8080` 与 `/actuator` 暴露公网。
- [ ] 将 `deploy/nginx-cdn-oss.conf` 中的占位域名（`market.example.com`、`cdn.example.com`、`oss-public-bucket.oss-cn-hangzhou-internal.aliyuncs.com`）替换为真实生产域名与内网 OSS Endpoint。
- [ ] 验证优雅停机：执行 `docker compose -f deploy/docker-compose.prod.yml stop app-1` 时，确认在途 HTTP 请求在 `30s` 内平滑完成，无 `502` 抖动。

### 2.3 托管数据库（阿里云 RDS MySQL 8.0）
- [ ] 仅启用 **VPC 内网连接地址**，关闭公网地址，白名单仅放行应用所在安全组。
- [ ] `DB_JDBC_URL` 必须显式携带 `serverTimezone=UTC&useUnicode=true&characterEncoding=utf8mb4&useSSL=true`（与 JVM `-Duser.timezone=UTC` 对齐）。
- [ ] 数据库业务账号遵循最小权限（仅业务库 DML/DDL，禁用 `SUPER` / `FILE`），口令长度 ≥ 16 位高熵随机字符，托管于阿里云 KMS。
- [ ] 开启自动物理备份 + Binlog 日志备份，上线前至少完成一次“备份恢复到临时库并校验数据一致性”演练。

### 2.4 托管缓存与分布式限流（阿里云 Tair / Redis）
- [ ] 仅启用 VPC 内网访问并强制开启密码鉴权（`REDIS_PASSWORD`）。
- [ ] 在业务接入层按风险等级显式选择 `FixedWindowRedisRateLimiter.FailureMode`：
  - 登录、短信验证码、支付下单、退款复核等安全关键接口：默认强制 `FAIL_CLOSED`（Redis 失联时拒绝放行，严禁静默降级绕过风控）；
  - 商品公开列表等非敏感只读浏览接口：可按需选择 `FAIL_OPEN` 并保留 Nginx 边缘 `limit_req_zone` 兜底。

### 2.5 对象存储与 CDN（阿里云 OSS 公私双桶物理隔离）
- [ ] 创建两个独立 Bucket，**严禁同名**：
  - **公有媒体桶（`OSS_PUBLIC_BUCKET`）**：仅存放商品公开实拍图（`PRODUCT`），绑定阿里云 CDN（`OSS_PUBLIC_CDN_BASE_URL`，强制 HTTPS），开启 `x-oss-process=image/format,webp` 图片处理与 `Vary: Accept` 缓存键。
  - **私有敏感桶（`OSS_PRIVATE_BUCKET`）**：设置为**私有读写**，关闭公开访问与公共 CDN 回源，强制承接银行水单、资质证明、电子发票、售后举证与仓库入库单；所有下载必须经服务端鉴权后签发有效期 `<= 60` 秒（`OSS_PRESIGN_MAX_TTL_SECONDS=60`）的预签名 URL。
- [ ] 为应用创建最小权限 RAM 子账号，仅授予目标两桶的对象读写权限，严禁使用阿里云主账号 AK/SK。

### 2.6 阿里云短信服务（ACS3-HMAC-SHA256）
- [ ] 在阿里云短信控制台完成企业签名（`ALIYUN_SMS_SIGN_NAME`）及登录/找回密码模板审核。
- [ ] 配置独立最小权限 RAM 凭证（仅授予 `dysms:SendSms`），生产端点固定为 `https://dysmsapi.aliyuncs.com`（严禁开启 `allowInsecureLocalHttp`）。
- [ ] 验证日志审计：所有短信发送回执与异常日志仅允许输出前 3 后 4 掩码手机号（如 `138****5678`），严禁打印明文手机号、验证码或 `AccessKeySecret`。

### 2.7 微信支付普通商户号 V3
- [ ] 将商户私钥（`apiclient_key.pem`）与微信支付平台公钥文件放在宿主机受限目录（权限 `0400`，属主 UID `10001`），通过 `WECHAT_CERT_HOST_DIR` 只读挂载至容器 `/app/certs:ro`。
- [ ] 确认 `ALLOW_TEST_PAY=false` 且 `PAYMENT_CHANNEL=WECHAT_PAY_V3`，上线前由财务配合完成 0.01 元实单支付、退款与次日账单对账闭环。

---

## 3. 生产启动 Fail-Fast 安全核查（8 大红线）

应用启动期在 `APP_PROFILE=prod` 下必须先执行 `ProdConfigFailFastGuard.verifyOrThrow(System.getenv())`，任一违规即拒绝启动且仅输出违规键名（绝不打印敏感配置值）：

1. 禁止启用 `DEV_MODE=true`、`ALLOW_TEST_PAY=true`、测试/模拟支付通道或内存/H2/本地文件存储模式；
2. MySQL JDBC URL 必须显式包含 `serverTimezone=UTC` 且非 H2；
3. 数据库密码非空、长度 ≥ 16 且未命中弱口令黑名单；
4. `PII_MASTER_KEY` 与 `BLIND_INDEX_PEPPER` 解码后 ≥ 32 字节（256 bit）、不含 `dev`/`test`/`default` 占位字样且二者互不相同；
5. 阿里云 OSS 端点与 CDN 必须 HTTPS、公私双桶不同名且 `OSS_PRESIGN_MAX_TTL_SECONDS` 在 `1..60` 秒范围内；
6. `CORS_ALLOWED_ORIGINS` 严禁包含通配符 `*` 且每项为合法 HTTPS 源；
7. 会话 Cookie 必须同时开启 `SESSION_COOKIE_SECURE=true` 与 `SESSION_COOKIE_HTTP_ONLY=true`；
8. 必须配置真实合规的阿里云 ICP 备案号 `YIFULU_ICP_FILING_NO`。

---

## 4. 构建与发布命令示例

```bash
# 1. 构建镜像（请在 CI 通过全部门禁后执行）
docker build -f deploy/Dockerfile -t registry.cn-hangzhou.aliyuncs.com/<namespace>/yifulu-market:<git-sha> .

# 2. 通过 KMS/部署系统将生产变量导出至当前 Shell（严禁把真实密钥写入仓库）
# export YIFULU_APP_IMAGE=registry.cn-hangzhou.aliyuncs.com/<namespace>/yifulu-market:<git-sha>
# export DB_JDBC_URL=... DB_USERNAME=... DB_PASSWORD=... ...

# 3. 校验编排变量完整性（缺失任意必填项会立即报错）
docker compose -f deploy/docker-compose.prod.yml config > /dev/null

# 4. 启动 / 滚动更新
docker compose -f deploy/docker-compose.prod.yml up -d
```
