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
  └── /api/* & /console/* ──► 生产应用容器 (compose.prod.yaml, STORE_BACKEND=mysql-v2)
                                ├── 托管 RDS MySQL 8.0 (VPC 内网, UTC, V2 61 表)
                                ├── OSS / S3 私有桶 (可选 STORAGE_BACKEND=s3, <=60s 预签名 URL)
                                └── 微信支付 APIv3 / 物流网关 (HTTPS 独立出网)
```

| 资产路径 | 职责 | 强制安全加固基线（由 `DeployArtifactsSecurityTest` 与 `check_delivery.py` 守护） |
|---|---|---|
| [compose.prod.yaml](../../compose.prod.yaml) / `.env.prod.example` / `.env.backup.example` | **唯一生产 Compose 编排入口**（`LIVE_MODE=true` + `STORE_BACKEND=mysql-v2`）与环境变量模板 | 全必填敏感变量 `${VAR:?...}` 零默认值（含 `PII_KEYS`、`PII_ACTIVE_KEY_ID`、`PII_BLIND_INDEX_KEY`）、严禁注入 `BACKUP_ENCRYPTION_KEY`、`user: "10001:10001"`、`cap_drop: [ALL]`、`pids_limit: 256`、`read_only: true`、`tmpfs` 强制 `rw,noexec,nosuid,nodev`、`no-new-privileges:true` |
| [deploy/Dockerfile](../../deploy/Dockerfile) | Maven/JDK 17 多阶段构建 + JRE 17 运行镜像 | 非 root `yifulu`（UID/GID `10001`）、`JAVA_TOOL_OPTIONS` `-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError -Duser.timezone=UTC`、数组 `ENTRYPOINT`、`SIGTERM` 优雅停机、`/api/health` 探活 |
| [deploy/nginx-cdn-oss.conf](../../deploy/nginx-cdn-oss.conf) | TLS 终止、CSP、边缘限流、API 反代与 OSS WebP 透传 | TLS 1.2+/1.3、HSTS、零 `'unsafe-inline'` 脚本 CSP、`limit_req_zone`、`/api/` 透传链路追踪头、静态与商品图缓存策略 |

---

## 2. 已接入生产路径的云服务组件（`market-infrastructure`）

| 能力 | 生产实现类 | 关键安全与降级语义 |
|---|---|---|
| 对象存储（S3/OSS 公私双桶） | `S3ObjectStorageAdapter`、`S3SigV4Signer`、`S3ObjectKeyGuard`、`S3StorageConfig` | 遵循 AWS S3 Signature V4 兼容协议（通过 `STORAGE_BACKEND=s3` 装配）；强制公有桶（仅商品实拍图 + CDN HTTPS）与私有桶（水单/资质/发票/售后举证/入库单）**物理分桶且禁止同名**；私有下载经服务端鉴权后签发 `<= 60` 秒预签名 URL；`S3ObjectKeyGuard` 拦截路径穿越与非法键名 |
| 微信登录与支付 APIv3 | `WechatIdentityAdapter`、`WechatV3Gateway`、`WechatV3Crypto` | 默认全部关闭；开启前须完成合规审批与小额 0.01 元实单联调，详见 [微信接入与资金边界](../微信接入与资金边界.md) |

---

## 3. 生产启动 Fail-Fast 安全核查

生产启动前应先执行 `python3 tools/check_prod_env.py --app-env /etc/yifulu/app.env --backup-env /etc/yifulu/backup.env`，应用启动期由 `MarketConfiguration`、`RelationalEngineFactory` 与 `RuntimeWiring` 强制校验（任一违规立即拒绝启动）：

1. `LIVE_MODE=true` 禁止开启 `TEST_PAYMENTS_ENABLED=true`、`WECHAT_PAY_SIMULATOR_ENABLED=true` 或本地文件存储后端；
2. `STORE_BACKEND=mysql-v2` 强制 MySQL JDBC URL 携带 `serverTimezone=UTC`；
3. `PICKUP_SECRET` 长度 ≥ 32 字符；
4. `PII_KEYS`、`PII_ACTIVE_KEY_ID` 与 `PII_BLIND_INDEX_KEY` 必须为合法高熵 256-bit 密钥、禁止开发派生或全常量弱密钥，且与离机 `BACKUP_ENCRYPTION_KEY` 严格隔离；
5. 启用 `STORAGE_BACKEND=s3` 时，公私双桶不同名、`LIVE_MODE=true` 强制 HTTPS 且预签名 TTL `<= 60` 秒；
6. `PII_ALLOW_PLAINTEXT_READ` 默认 `false`（存在未加密明文敏感行即阻断启动）；
7. `TRUSTED_PROXY_CIDRS` 显式限定可信反向代理网段，禁止盲信 `X-Forwarded-For`。

---

## 4. 上云前置人工审批与上线核对边界

以下环节无法由自动化代码替代，须由经营方/法务/运维逐项书面签收后方可切换至 `LIVE_MODE=true`（完整逐条勾选清单见 [deploy/README.md](../../deploy/README.md) 与 [SDD-013 部署验证回滚及上线门槛](../sdd/SDD-013-部署验证回滚及上线门槛.md)）：

- **合规与域名**：企业主体阿里云 ICP 备案、HTTPS 证书与自动续期、微信小程序合法 `request` / `downloadFile` 域名配置与提审通过；
- **云资源与密钥托管**：ECS 双可用区节点、RDS MySQL 8.0 VPC 内网白名单与自动物理+Binlog 备份、Tair/Redis 鉴权、OSS 最小权限 RAM 子账号、KMS 密钥托管；
- **资金与外部通道实测**：微信普通商户号 APIv3 证书只读挂载（`0400` 属主 UID `10001`）、0.01 元真实付款/退款/次日账单对账闭环、真实物流服务商联调；
- **诚实状态声明**：当前仓库中 `compose.prod.yaml`、`deploy/` 容器安全模板与 `check_prod_env.py` 均已通过单元测试与静态门禁，但**尚未执行云端真实阿里云主机部署、多实例压测与真实资金 0.01 元联调**。
