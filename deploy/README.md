# 易富路 B2B 平台生产部署资产说明

生产环境统一使用仓库根目录的 [`compose.prod.yaml`](../compose.prod.yaml) 与 [`Dockerfile`](../Dockerfile) 作为唯一生产 Compose 编排与容器构建入口（配合独立宿主机环境文件 `.env.prod.example` / `.env.backup.example` 与 `python3 tools/check_prod_env.py` 启动前自检）。本目录保留 Nginx/CDN/OSS 边缘网关参考配置与上线核对清单。

---

## 1. 部署资产清单

| 文件 | 用途 | 核心安全基线 |
| --- | --- | --- |
| `compose.prod.yaml`（仓库根目录） | **唯一生产 Compose 编排入口**（`LIVE_MODE=true` + `STORE_BACKEND=mysql-v2`） | 敏感密钥强制 `${VAR:?...}` 注入（含 `JDBC_URL`、`DB_USER`、`DB_PASSWORD`、`PICKUP_SECRET`、`PII_KEYS`、`PII_ACTIVE_KEY_ID`、`PII_BLIND_INDEX_KEY`、`TRUSTED_PROXY_CIDRS`、`FUNDS_APPROVAL_REF`、`CATEGORY_APPROVAL_REF`）、透传 `STORAGE_BACKEND`/`S3_*`/`CDN_PUBLIC_ORIGIN` 与数据库连接池/TTL 运维参数（`S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` 仅允许空回退）、`PC_STOREFRONT_ENABLED=false` 默认收口、严禁注入 `BACKUP_ENCRYPTION_KEY`、`user: "10001:10001"`、`read_only: true`、`cap_drop: [ALL]`、`pids_limit: 256`、`noexec,nosuid,nodev` tmpfs、`no-new-privileges:true` |
| `Dockerfile`（仓库根目录） | **唯一多阶段生产构建入口**（Node 22 前端构建 + Maven/JDK 17 编译 + JRE 17 运行，默认 `STORE_BACKEND=mysql-v2`） | 非 root 用户 `yifulu`（UID/GID `10001`）、`JAVA_TOOL_OPTIONS` `-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError`、`-Duser.timezone=UTC`、`SIGTERM` 优雅停机、`/actuator/health/readiness` 健康检查 |
| `deploy/nginx-cdn-oss.conf` | TLS 终止、单层权威 CSP、边缘限流、`/console/` 与 `/api/` 反代及 OSS WebP 透传 | TLS 1.2+/1.3、HSTS、零 `'unsafe-inline'` 脚本 CSP（proxied 块 `proxy_hide_header Content-Security-Policy` 避免与 `BrowserSecurityFilter` 双头碰撞）、真实高敏路由 `5r/m` 限流（放行 `/api/wechat/notify/` 走常规 `/api/` 限流）、`/console/` 与 `/console/assets/` 对齐 `ConsoleController`、公有图 WebP + `Vary: Accept` |

---

## 2. 上线前核对清单

### 2.1 合规、域名与反向代理
- [ ] 完成企业主体 ICP 备案，为主站域名与公共图片 CDN 域名托管受信任 HTTPS 证书并开启自动续期。
- [ ] 核对微信小程序后台合法 `request` / `downloadFile` 域名全部为 HTTPS 备案域名（发版 CI 可加 `--strict-mini-program` 阻断占位域名）。
- [ ] 将 `deploy/nginx-cdn-oss.conf` 中的占位域名（`market.example.com`、`cdn.example.com`、`oss-public-bucket.oss-cn-hangzhou-internal.aliyuncs.com`）替换为真实生产域名与内网 OSS Endpoint，同步更新 `app.env` 中 `CDN_PUBLIC_ORIGIN` / `S3_PUBLIC_CDN_BASE_URL`，并将反代源网段写入 `TRUSTED_PROXY_CIDRS`。

### 2.2 托管数据库（MySQL 8.0/8.4 + `mysql-v2`）
- [ ] 仅启用 VPC 内网访问，关闭公网地址；`JDBC_URL` 显式携带 `serverTimezone=UTC&useUnicode=true&characterEncoding=utf8&sslMode=VERIFY_IDENTITY`。
- [ ] 业务账号遵循最小权限（禁用 `DROP` / `SUPER` / `FILE`），离机恢复演练使用独立最小权限账号与独立 `/etc/yifulu/backup.env`。
- [ ] 配置彼此独立的高熵 256-bit `PII_KEYS`、`PII_BLIND_INDEX_KEY` 与离机 `BACKUP_ENCRYPTION_KEY`，保持 `PII_ALLOW_PLAINTEXT_READ=false`。

### 2.3 对象存储（可选 `STORAGE_BACKEND=s3`）与微信支付 APIv3
- [ ] 启用 S3/OSS 公私双桶时确保 `S3_PUBLIC_BUCKET` 与 `S3_PRIVATE_BUCKET` 不同名、私有桶关闭公开读并限制预签名 TTL `<= 60` 秒、单对象上限 `<= 10485760` 字节。
- [ ] 微信支付开启前确认 `TEST_PAYMENTS_ENABLED=false`、`WECHAT_PAY_SIMULATOR_ENABLED=false`、`WECHAT_SHIPPING_SIMULATOR_ENABLED=false`、`WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED=false`、物流/电子面单非 `SIMULATOR`，商户私钥仅以只读方式挂载至 `/run/secrets:ro`，并由财务完成 0.01 元实单支付/退款/对账闭环。

---

## 3. 预检与发布命令示例

```bash
# 1. 预检宿主机生产与离机备份环境文件（不回显任何密钥值；小程序发版 CI 追加 --strict-mini-program）
python3 tools/check_prod_env.py --app-env /etc/yifulu/app.env --backup-env /etc/yifulu/backup.env

# 2. 校验唯一生产编排变量完整性（缺失任意必填项会立即报错）
docker compose -f compose.prod.yaml --env-file /etc/yifulu/app.env config > /dev/null

# 3. 启动 / 更新生产实例
docker compose -f compose.prod.yaml --env-file /etc/yifulu/app.env up -d
```
