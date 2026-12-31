package com.yifulu.market.app.cloud;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.spring.BrowserSecurityFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/**
 * 生产部署资产（根目录 {@code Dockerfile}、{@code compose.prod.yaml} 与 {@code deploy/**}）安全静态扫描门禁测试。
 *
 * <p>验证容器构建、生产编排与 Nginx/CDN 配置模板中：
 * <ul>
 *   <li>零明文密码、零阿里云 AK/SK、零敏感变量默认回退值；</li>
 *   <li>全部敏感环境变量均强制使用 {@code ${VAR:?must be set}} 注入；</li>
 *   <li>根目录 Dockerfile 满足多阶段构建、{@code STORE_BACKEND=mysql-v2}、非 root {@code USER yifulu}、{@code JAVA_TOOL_OPTIONS}（70% 内存上限 + OOM 快速退出 + UTC 时区）、{@code SIGTERM} 与 {@code /actuator/health/readiness} 探针；</li>
 *   <li>已退役的 {@code deploy/Dockerfile} 与 {@code db/migration/} 目录保持物理删除；</li>
 *   <li>生产 Compose 模板满足 {@code cap_drop: [ALL]}、{@code pids_limit: 256}、{@code noexec,nosuid,nodev} tmpfs 与显式 {@code user: "10001:10001"} 容器加固；</li>
 *   <li>Nginx 强制 TLS 1.2+/1.3、HSTS、零 {@code 'unsafe-inline'} 脚本 CSP、{@code limit_req_zone}、API 反代与 OSS WebP 透传。</li>
 * </ul>
 */
class DeployArtifactsSecurityTest {

    private static final List<String> REQUIRED_DEPLOY_FILES = List.of(
            "compose.prod.yaml",
            "Dockerfile",
            "deploy/nginx-cdn-oss.conf",
            "deploy/prometheus-alerts.yml",
            "deploy/README.md");

    private static final List<String> MANDATORY_COMPOSE_SECRET_VARS = List.of(
            "JDBC_URL",
            "DB_USER",
            "DB_PASSWORD",
            "PICKUP_SECRET",
            "PII_KEYS",
            "PII_ACTIVE_KEY_ID",
            "PII_BLIND_INDEX_KEY",
            "TRUSTED_PROXY_CIDRS",
            "FUNDS_APPROVAL_REF",
            "CATEGORY_APPROVAL_REF");

    private static final Pattern ALIYUN_AK_LITERAL = Pattern.compile("LTAI[A-Za-z0-9]{12,}");
    private static final Pattern FALLBACK_ENV_DEFAULT = Pattern.compile("\\$\\{([A-Z0-9_]+):-[^}]+\\}");
    private static final Set<String> ALLOWED_NON_SECRET_FALLBACK_VARS = Set.of(
            "APP_IMAGE",
            "APP_PORT",
            "RUNTIME_DATA_DIR",
            "JAVA_TOOL_OPTIONS",
            "FLYWAY_ENABLED",
            "LOGISTICS_TRACKING_PROVIDER",
            "WAYBILL_PROVIDER",
            "DB_POOL_MAX",
            "DB_POOL_MIN_IDLE",
            "DB_CONN_TIMEOUT_MS",
            "DISK_MIN_FREE_BYTES",
            "PII_ALLOW_PLAINTEXT_READ",
            "ENABLED_SCENES",
            "ALLOWED_SELLER_TYPES",
            "PC_STOREFRONT_ENABLED",
            "ALLOWED_CATEGORIES",
            "RESERVATION_MINUTES",
            "BANK_RESERVATION_TTL_MINUTES",
            "BANK_VOUCHER_UPLOAD_TTL_MINUTES",
            "STORAGE_BACKEND",
            "S3_PATH_STYLE_ACCESS",
            "S3_MAX_PRESIGN_TTL_SECONDS",
            "S3_MAX_OBJECT_BYTES",
            "BANK_TRANSFER_ENABLED",
            "BANK_DUAL_CHECK_THRESHOLD_CENTS",
            "WECHAT_PAY_ENABLED",
            "WECHAT_SHIPPING_UPLOAD_ENABLED",
            "WECHAT_SUBSCRIBE_NOTIFY_ENABLED",
            "REDIS_ENABLED",
            "REDIS_PORT",
            "REDIS_DATABASE",
            "REDIS_SSL",
            "REDIS_KEY_PREFIX",
            "REDIS_TIMEOUT_MS",
            "REDIS_POOL_MAX");
    private static final Pattern CSP_HEADER_PATTERN = Pattern.compile("Content-Security-Policy\\s+\"([^\"]+)\"");
    private static final String AUTH_STRICT_LOCATION_HEADER = "location ~ ^/api/(auth/|wechat/((native-)?prepay|close|refund)) {";
    private static final String TRADE_OPS_LOCATION_HEADER = "location ~ ^/api/(wechat/query|commands/(payment|aftersales|refund)\\.) {";

    @Test
    void deployFilesContainNoPlaintextSecretsOrFallbackDefaults() throws IOException {
        Path repoRoot = resolveRepoRoot();
        assertFalse(
                Files.exists(repoRoot.resolve("deploy/docker-compose.prod.yml")),
                "已统一使用根目录 compose.prod.yaml，不应保留脱节的 deploy/docker-compose.prod.yml");
        assertFalse(
                Files.exists(repoRoot.resolve("deploy/Dockerfile")),
                "已统一使用根目录 Dockerfile，不应保留已退役的冗余 deploy/Dockerfile");
        assertFalse(
                Files.exists(repoRoot.resolve("db/migration")),
                "已退役的 V1 迁移目录 db/migration/ 必须保持物理删除，仅保留 db/migration-v2/");
        for (String relativePath : REQUIRED_DEPLOY_FILES) {
            Path file = repoRoot.resolve(relativePath);
            assertTrue(Files.isRegularFile(file), "缺少生产部署模板文件: " + relativePath);
            String content = Files.readString(file, StandardCharsets.UTF_8);

            assertFalse(
                    ALIYUN_AK_LITERAL.matcher(content).find(),
                    relativePath + " 疑似包含明文阿里云 AccessKeyId");
            assertFalse(
                    content.contains("123456") || content.contains("MYSQL_PWD=1234"),
                    relativePath + " 不得包含弱口令或明文数据库密码");
        }

        String compose = Files.readString(repoRoot.resolve("compose.prod.yaml"), StandardCharsets.UTF_8);
        assertFalse(
                Pattern.compile("^\\s*BACKUP_ENCRYPTION_KEY\\s*:", Pattern.MULTILINE).matcher(compose).find(),
                "compose.prod.yaml 严禁向在线容器注入 BACKUP_ENCRYPTION_KEY");
        Matcher fallbackMatcher = FALLBACK_ENV_DEFAULT.matcher(compose);
        while (fallbackMatcher.find()) {
            String varName = fallbackMatcher.group(1);
            assertTrue(
                    ALLOWED_NON_SECRET_FALLBACK_VARS.contains(varName),
                    "compose.prod.yaml 严禁对敏感变量使用 ${VAR:-default} 明文回退值: " + varName);
        }
        for (String varName : MANDATORY_COMPOSE_SECRET_VARS) {
            assertTrue(
                    compose.contains("${" + varName + ":?"),
                    "compose.prod.yaml 必须强制校验必填环境变量: " + varName);
        }

        // S3 与 Redis 凭据绝不允许出现在 ALLOWED_NON_SECRET_FALLBACK_VARS 中，且仅允许空回退 ${VAR:-}
        for (String secretVar : List.of("S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "REDIS_PASSWORD")) {
            assertFalse(
                    ALLOWED_NON_SECRET_FALLBACK_VARS.contains(secretVar),
                    "密钥变量严禁加入非密钥默认回退白名单: " + secretVar);
            assertTrue(
                    compose.contains(secretVar + ": \"${" + secretVar + ":-}\""),
                    "compose.prod.yaml 对可选密钥只能声明空回退 ${" + secretVar + ":-}");
            Matcher nonEmptySecretFallback = FALLBACK_ENV_DEFAULT.matcher("${" + secretVar + ":-plaintext-secret}");
            assertTrue(nonEmptySecretFallback.find(), "安全扫描正则必须能检出非空默认值");
            assertFalse(
                    ALLOWED_NON_SECRET_FALLBACK_VARS.contains(nonEmptySecretFallback.group(1)),
                    "若配置非空密钥默认值必须被安全单测拦截");
        }

        for (String expectedPassthrough : List.of(
                "STORAGE_BACKEND: \"${STORAGE_BACKEND:-local}\"",
                "S3_ENDPOINT: \"${S3_ENDPOINT:-}\"",
                "S3_REGION: \"${S3_REGION:-}\"",
                "S3_PUBLIC_BUCKET: \"${S3_PUBLIC_BUCKET:-}\"",
                "S3_PRIVATE_BUCKET: \"${S3_PRIVATE_BUCKET:-}\"",
                "S3_PUBLIC_CDN_BASE_URL: \"${S3_PUBLIC_CDN_BASE_URL:-}\"",
                "CDN_PUBLIC_ORIGIN: \"${CDN_PUBLIC_ORIGIN:-}\"",
                "S3_WEBP_TRANSFORM_QUERY: \"${S3_WEBP_TRANSFORM_QUERY:-}\"",
                "S3_PATH_STYLE_ACCESS: \"${S3_PATH_STYLE_ACCESS:-false}\"",
                "S3_MAX_PRESIGN_TTL_SECONDS: \"${S3_MAX_PRESIGN_TTL_SECONDS:-60}\"",
                "S3_MAX_OBJECT_BYTES: \"${S3_MAX_OBJECT_BYTES:-10485760}\"",
                "DB_POOL_MAX: \"${DB_POOL_MAX:-20}\"",
                "DB_POOL_MIN_IDLE: \"${DB_POOL_MIN_IDLE:-4}\"",
                "DB_CONN_TIMEOUT_MS: \"${DB_CONN_TIMEOUT_MS:-5000}\"",
                "DISK_MIN_FREE_BYTES: \"${DISK_MIN_FREE_BYTES:-16777216}\"",
                "RESERVATION_MINUTES: \"${RESERVATION_MINUTES:-30}\"",
                "BANK_RESERVATION_TTL_MINUTES: \"${BANK_RESERVATION_TTL_MINUTES:-4320}\"",
                "BANK_VOUCHER_UPLOAD_TTL_MINUTES: \"${BANK_VOUCHER_UPLOAD_TTL_MINUTES:-1440}\"",
                "WECHAT_SUBSCRIBE_NOTIFY_ENABLED: \"${WECHAT_SUBSCRIBE_NOTIFY_ENABLED:-false}\"",
                "WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED: \"false\"",
                "REDIS_ENABLED: \"${REDIS_ENABLED:-false}\"",
                "REDIS_HOST: \"${REDIS_HOST:-}\"",
                "REDIS_PORT: \"${REDIS_PORT:-6379}\"",
                "REDIS_DATABASE: \"${REDIS_DATABASE:-0}\"",
                "REDIS_USERNAME: \"${REDIS_USERNAME:-}\"",
                "REDIS_PASSWORD: \"${REDIS_PASSWORD:-}\"",
                "REDIS_SSL: \"${REDIS_SSL:-true}\"",
                "REDIS_KEY_PREFIX: \"${REDIS_KEY_PREFIX:-yifulu:prod:}\"",
                "REDIS_TIMEOUT_MS: \"${REDIS_TIMEOUT_MS:-300}\"",
                "REDIS_POOL_MAX: \"${REDIS_POOL_MAX:-16}\"")) {
            assertTrue(
                    compose.contains(expectedPassthrough),
                    "compose.prod.yaml 缺少必需 S3/CDN 或运维透传环境变量: " + expectedPassthrough);
        }

        String prodEnvExample = Files.readString(repoRoot.resolve(".env.prod.example"), StandardCharsets.UTF_8);
        assertTrue(
                prodEnvExample.contains("PC_STOREFRONT_ENABLED=false"),
                ".env.prod.example 必须与 compose.prod.yaml 对齐默认关闭 PC_STOREFRONT_ENABLED");
        for (String expectedKey : List.of(
                "STORAGE_BACKEND=local",
                "S3_ENDPOINT=",
                "S3_REGION=",
                "S3_ACCESS_KEY_ID=",
                "S3_SECRET_ACCESS_KEY=",
                "S3_PUBLIC_BUCKET=",
                "S3_PRIVATE_BUCKET=",
                "S3_PUBLIC_CDN_BASE_URL=",
                "CDN_PUBLIC_ORIGIN=",
                "WECHAT_SUBSCRIBE_NOTIFY_ENABLED=false",
                "REDIS_ENABLED=false",
                "REDIS_HOST=",
                "REDIS_PASSWORD=",
                "REDIS_KEY_PREFIX=")) {
            assertTrue(
                    prodEnvExample.contains(expectedKey),
                    ".env.prod.example 缺少必需生产配置项: " + expectedKey);
        }
    }

    @Test
    void dockerfileEnforcesMultiStageNonRootUtcJvmAndHealthcheck() throws IOException {
        Path repoRoot = resolveRepoRoot();
        assertFalse(
                Files.exists(repoRoot.resolve("deploy/Dockerfile")),
                "已统一使用根目录 Dockerfile，不得回退引入 deploy/Dockerfile");
        assertFalse(
                Files.exists(repoRoot.resolve("db/migration")),
                "已退役的 V1 迁移目录 db/migration/ 不得回退存在");
        String dockerfile = Files.readString(repoRoot.resolve("Dockerfile"), StandardCharsets.UTF_8);

        assertFalse(dockerfile.contains("verification/java"),
                "Dockerfile 不得再复制已退役的 verification/java 目录");
        assertTrue(dockerfile.contains("test -s /src/market-app/target/market-app-"), "Dockerfile 必须校验产出的 fat-jar 非空");
        assertTrue(dockerfile.contains("AS web"), "Dockerfile 必须包含前端多阶段构建");
        assertTrue(dockerfile.contains("AS build"), "Dockerfile 必须使用多阶段构建");
        assertTrue(dockerfile.contains("AS runtime"), "Dockerfile 必须分离精简运行镜像阶段");
        assertTrue(dockerfile.contains("STORE_BACKEND=mysql-v2"), "Dockerfile 必须默认配置 STORE_BACKEND=mysql-v2");
        assertFalse(
                Pattern.compile("STORE_BACKEND=mysql(?![-\\w])").matcher(dockerfile).find(),
                "Dockerfile 不得漂移回已退役的 STORE_BACKEND=mysql (v1)");
        assertTrue(dockerfile.contains("USER yifulu"), "Dockerfile 必须以非 root 用户 yifulu 运行");
        assertTrue(dockerfile.contains("JAVA_TOOL_OPTIONS="), "Dockerfile 必须使用标准 JAVA_TOOL_OPTIONS 对齐根镜像");
        assertTrue(dockerfile.contains("-XX:MaxRAMPercentage=70.0"), "Dockerfile 必须配置容器内存 70% 上限");
        assertTrue(dockerfile.contains("-XX:+ExitOnOutOfMemoryError"), "Dockerfile 必须配置 OOM 快速退出");
        assertTrue(dockerfile.contains("-Xss512k"), "Dockerfile 必须配置 -Xss512k 线程栈大小");
        assertTrue(dockerfile.contains("-XX:+UseG1GC"), "Dockerfile 必须显式配置 G1GC");
        assertTrue(dockerfile.contains("-XX:MaxGCPauseMillis=100"), "Dockerfile 必须配置 MaxGCPauseMillis=100");
        assertFalse(dockerfile.contains("-Xss256k"), "Dockerfile 不得使用过小的 -Xss256k 线程栈");
        assertFalse(dockerfile.contains("JAVA_OPTS"), "Dockerfile 不得继续使用非标准 JAVA_OPTS 包装");
        assertFalse(dockerfile.contains("MaxRAMPercentage=75.0"), "Dockerfile 不得保留旧 75.0 内存上限");
        assertTrue(dockerfile.contains("-Duser.timezone=UTC"), "Dockerfile 必须强制 JVM UTC 时区");
        assertTrue(dockerfile.contains("SIGTERM"), "Dockerfile 必须声明 SIGTERM 优雅停机信号");
        assertTrue(dockerfile.contains("HEALTHCHECK"), "Dockerfile 必须配置 HEALTHCHECK");
        assertTrue(dockerfile.contains("/actuator/health/readiness"),
                "Dockerfile HEALTHCHECK 必须探测 /actuator/health/readiness");
        assertFalse(dockerfile.contains("-Dmaven.test.skip=true"), "Dockerfile 严禁跳过测试代码编译");
    }

    @Test
    void composeProdEnforcesContainerSecurityHardeningParity() throws IOException {
        Path repoRoot = resolveRepoRoot();
        String compose = Files.readString(repoRoot.resolve("compose.prod.yaml"), StandardCharsets.UTF_8);

        String appBlock = extractYamlSection(compose, "  app:", 2);
        assertTrue(appBlock.contains("LIVE_MODE: \"true\""), "compose.prod.yaml 必须开启 LIVE_MODE=true");
        assertTrue(appBlock.contains("STORE_BACKEND: \"mysql-v2\""), "compose.prod.yaml 必须默认使用 STORE_BACKEND=mysql-v2");
        assertTrue(appBlock.contains("TEST_PAYMENTS_ENABLED: \"false\""), "compose.prod.yaml 必须关闭测试支付");
        assertTrue(appBlock.contains("WECHAT_PAY_SIMULATOR_ENABLED: \"false\""), "compose.prod.yaml 必须关闭微信支付模拟器");
        assertTrue(
                appBlock.contains("WECHAT_SHIPPING_SIMULATOR_ENABLED: \"false\""),
                "compose.prod.yaml 必须关闭微信发货模拟器");
        assertTrue(
                appBlock.contains("JAVA_TOOL_OPTIONS:")
                        && appBlock.contains("${JAVA_TOOL_OPTIONS:-")
                        && appBlock.contains("-XX:MaxRAMPercentage=70.0")
                        && appBlock.contains("-XX:+ExitOnOutOfMemoryError")
                        && appBlock.contains("-Xss512k")
                        && appBlock.contains("-XX:+UseG1GC")
                        && appBlock.contains("-XX:MaxGCPauseMillis=100"),
                "compose.prod.yaml 必须通过可覆盖的 JAVA_TOOL_OPTIONS 对齐 70% 内存上限、OOM 快速退出、-Xss512k 与 G1GC");
        assertFalse(appBlock.contains("-Xss256k"), "compose.prod.yaml 不得使用过小的 -Xss256k 线程栈");

        assertHasCapDropAll(appBlock, "app");
        assertTrue(appBlock.contains("read_only: true"), "app 容器必须启用只读根文件系统");
        assertTrue(appBlock.contains("pids_limit: 256"), "app 容器必须限制 pids_limit: 256");
        assertTrue(appBlock.contains("user: \"10001:10001\""), "app 容器必须显式声明非特权 user: \"10001:10001\"");
        assertTrue(appBlock.contains("no-new-privileges:true"), "app 容器必须禁用提权 no-new-privileges:true");
        assertTmpfsHardened(appBlock, "app", List.of("/tmp"));
    }

    @Test
    void nginxConfigEnforcesTls12StrictCspProxyHeadersRateLimitAndOssWebp() throws IOException {
        Path repoRoot = resolveRepoRoot();
        String nginx = Files.readString(repoRoot.resolve("deploy/nginx-cdn-oss.conf"), StandardCharsets.UTF_8);

        assertTrue(nginx.contains("ssl_protocols TLSv1.2 TLSv1.3;"), "Nginx 必须强制 TLS 1.2+");
        assertFalse(nginx.contains("TLSv1 ") || nginx.contains("TLSv1.1"), "Nginx 禁止启用 TLS 1.0/1.1");
        assertTrue(nginx.contains("http2 on;"), "Nginx 1.27 应使用 http2 on; 避免旧指令弃用告警");
        assertFalse(nginx.contains("listen 443 ssl http2;"), "Nginx 不应使用已弃用的 listen ... http2 语法");
        assertTrue(nginx.contains("Strict-Transport-Security"), "Nginx 必须配置 HSTS");
        assertTrue(nginx.contains("limit_req_zone"), "Nginx 必须配置 limit_req_zone 边缘限流");
        assertTrue(nginx.contains("location /api/"), "Nginx 必须配置 /api/ 反向代理");
        assertTrue(nginx.contains("X-Request-Id"), "Nginx 必须透传 X-Request-Id");
        assertTrue(nginx.contains("X-Real-IP"), "Nginx 必须透传 X-Real-IP");
        assertTrue(nginx.contains("X-Forwarded-Proto"), "Nginx 必须透传 X-Forwarded-Proto");
        assertTrue(nginx.contains("x-oss-process=image/format,webp"), "Nginx 必须包含 OSS WebP 透传配置示例");
        assertTrue(nginx.contains("Vary \"Accept\""), "Nginx OSS WebP 缓存必须输出 Vary: Accept");

        assertFalse(
                nginx.contains("location ~ ^/api/(auth|sms|payments|refunds)/"),
                "Nginx 必须移除不存在的旧路径限流正则 /api/(auth|sms|payments|refunds)/");
        assertTrue(
                nginx.contains("CDN_PUBLIC_ORIGIN") && nginx.contains("S3_PUBLIC_CDN_BASE_URL"),
                "Nginx 模板必须提醒运维人员同步设置 app.env 中的 CDN_PUBLIC_ORIGIN / S3_PUBLIC_CDN_BASE_URL");

        String httpsServerBlock = extractBlock(nginx, "# --- 6.");
        assertLocationContainsAllHeaders(httpsServerBlock, "location ^~ /console/assets/ {");
        assertLocationContainsAllHeaders(httpsServerBlock, "location ^~ /console/ {");
        assertLocationContainsAllHeaders(httpsServerBlock, AUTH_STRICT_LOCATION_HEADER);
        assertLocationContainsAllHeaders(httpsServerBlock, TRADE_OPS_LOCATION_HEADER);
        assertLocationContainsAllHeaders(httpsServerBlock, "location /api/ {");

        for (String proxiedBlockHeader : List.of(
                "location ^~ /console/assets/ {",
                "location ^~ /console/ {",
                AUTH_STRICT_LOCATION_HEADER,
                TRADE_OPS_LOCATION_HEADER,
                "location /api/ {",
                "location / {")) {
            String block = extractBlock(httpsServerBlock, proxiedBlockHeader);
            assertTrue(
                    block.contains("proxy_hide_header Content-Security-Policy;"),
                    proxiedBlockHeader + " 必须隐藏上游 BrowserSecurityFilter 的 Content-Security-Policy 以避免双 CSP 冲突");
        }
        for (String consoleBlockHeader : List.of(
                "location ^~ /console/assets/ {",
                "location ^~ /console/ {")) {
            String block = extractBlock(httpsServerBlock, consoleBlockHeader);
            assertTrue(
                    block.contains("proxy_hide_header Cache-Control;"),
                    consoleBlockHeader + " 必须隐藏上游 MarketWebMvcConfig 的 Cache-Control 以避免重复/冲突缓存头");
        }

        String rootRedirectBlock = extractBlock(httpsServerBlock, "location = / {");
        assertTrue(rootRedirectBlock.contains("return 302 /console/;"), "根路径必须对齐 ConsoleController 重定向至 /console/");
        String consoleSlashRedirectBlock = extractBlock(httpsServerBlock, "location = /console {");
        assertTrue(
                consoleSlashRedirectBlock.contains("return 302 /console/;"),
                "/console 无尾斜杠必须重定向至 /console/");

        assertTrue(
                nginx.contains("zone=yifulu_auth_strict:10m rate=15r/m;"),
                "登录与支付创建接口应使用 yifulu_auth_strict (15r/m) 限流区");
        assertTrue(
                nginx.contains("zone=yifulu_trade_ops:10m rate=60r/m;"),
                "支付查单与财务/售后命令应使用独立 yifulu_trade_ops (60r/m) 限流区，避免共享 IP 与财务审单 429 误杀");
        assertFalse(
                nginx.contains("rate=5r/m;"),
                "禁止将共享 IP 查单/财务命令压在 5r/m 过严限流下");

        Pattern authStrictPattern = Pattern.compile("^/api/(auth/|wechat/((native-)?prepay|close|refund))");
        Pattern tradeOpsPattern = Pattern.compile("^/api/(wechat/query|commands/(payment|aftersales|refund)\\.)");
        for (String strictPath : List.of(
                "/api/auth/login",
                "/api/auth/register",
                "/api/auth/wechat",
                "/api/auth/logout",
                "/api/auth/change-password",
                "/api/auth/bind-credentials",
                "/api/auth/admin/reset-password",
                "/api/wechat/prepay",
                "/api/wechat/native-prepay",
                "/api/wechat/close",
                "/api/wechat/refund")) {
            assertTrue(
                    authStrictPattern.matcher(strictPath).find(),
                    "严格防爆破限流正则必须命中真实接口: " + strictPath);
        }
        for (String tradeOpsPath : List.of(
                "/api/wechat/query",
                "/api/commands/payment.create",
                "/api/commands/payment.voucher",
                "/api/commands/payment.verifyBank",
                "/api/commands/aftersales.open",
                "/api/commands/refund.request",
                "/api/commands/refund.confirm")) {
            assertFalse(
                    authStrictPattern.matcher(tradeOpsPath).find(),
                    "查单与财务/售后命令不得被 15r/m 严格登录限流误杀: " + tradeOpsPath);
            assertTrue(
                    tradeOpsPattern.matcher(tradeOpsPath).find(),
                    "查单与财务/售后命令必须命中 60r/m 交易操作限流正则: " + tradeOpsPath);
        }
        for (String nonSensitiveOrWebhookPath : List.of(
                "/api/wechat/notify/default",
                "/api/wechat/notify/merchant_a",
                "/api/catalog",
                "/api/health",
                "/api/commands/order.place")) {
            assertFalse(
                    authStrictPattern.matcher(nonSensitiveOrWebhookPath).find()
                            || tradeOpsPattern.matcher(nonSensitiveOrWebhookPath).find(),
                    "微信支付回调或常规接口不得被高敏限流误伤: " + nonSensitiveOrWebhookPath);
        }

        String mediaBlock = extractBlock(nginx, "location /media/public/ {");
        assertTrue(mediaBlock.contains("Strict-Transport-Security"), "/media/public/ 必须保留 HSTS 安全响应头");
        assertTrue(mediaBlock.contains("proxy_ssl_server_name on;"), "OSS HTTPS 反代必须启用 proxy_ssl_server_name on;");
        assertTrue(mediaBlock.contains("proxy_ssl_name "), "OSS HTTPS 反代应显式声明 proxy_ssl_name");
        assertTrue(
                mediaBlock.contains("rewrite ^/media/public/(.*)$ /public/$1?$oss_webp_process? break;"),
                "OSS WebP rewrite 必须以末尾 ? 防止重复拼接原始 $args");
        assertFalse(mediaBlock.contains("?$oss_query break;"), "OSS rewrite 禁止未封尾直接拼接 $oss_query");

        String publicMediaBlock = extractBlock(nginx, "location ~ ^/api/(media/[^/]+/[^/]+|shops/[^/]+/logo)$ {");
        assertTrue(publicMediaBlock.contains("Strict-Transport-Security"), "公开媒体 location 必须保留 HSTS");
        assertTrue(publicMediaBlock.contains("Content-Security-Policy"), "公开媒体 location 必须保留 CSP");
        assertFalse(publicMediaBlock.contains("proxy_hide_header Cache-Control;"),
                "公开媒体 location 不得剥离后端 Cache-Control");
        Pattern publicMediaPattern = Pattern.compile("^/api/(media/[^/]+/[^/]+|shops/[^/]+/logo)$");
        assertTrue(publicMediaPattern.matcher("/api/media/lst_1/ev_1").matches());
        assertTrue(publicMediaPattern.matcher("/api/shops/m_1/logo").matches());
        assertFalse(publicMediaPattern.matcher("/api/evidence/ev_1").matches(), "私密凭证绝不可命中公开媒体缓存 location");
        assertFalse(publicMediaPattern.matcher("/api/order-media/ord_1/ev_1").matches(), "订单私密图绝不可命中公开媒体缓存 location");

        Matcher cspMatcher = CSP_HEADER_PATTERN.matcher(nginx);
        assertTrue(cspMatcher.find(), "Nginx 必须配置严格 Content-Security-Policy");
        int cspHeaderCount = 0;
        do {
            cspHeaderCount++;
            assertStrictCspDirectives(cspMatcher.group(1));
        } while (cspMatcher.find());
        assertEquals(7, cspHeaderCount, "Nginx server 与各覆写 add_header 的 location 均须完整保留 CSP");

        String alerts = Files.readString(repoRoot.resolve("deploy/prometheus-alerts.yml"), StandardCharsets.UTF_8);
        assertTrue(alerts.contains("YifuluWechatShippingSyncDead"), "最小生产告警规则必须包含微信发货同步 DEAD 告警");
        assertTrue(alerts.contains("market_wechat_shipping_dead_transitions > 0"),
                "告警规则必须监控 market_wechat_shipping_dead_transitions");
        assertTrue(alerts.contains("market_health_storage == 0"), "告警规则必须监控数据库健康探针");
        assertTrue(alerts.contains("market_health_scheduler == 0"), "告警规则必须监控后台调度器心跳");
    }

    @Test
    void browserSecurityFilterMatchesStrictCspAndParserRejectsScriptUnsafeInline() {
        assertStrictCspDirectives(BrowserSecurityFilter.CONTENT_SECURITY_POLICY);

        assertThrows(
                AssertionError.class,
                () -> assertStrictCspDirectives(
                        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
                                + "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"),
                "script-src 出现 unsafe-inline 时必须立即阻断");
        assertThrows(
                AssertionError.class,
                () -> assertStrictCspDirectives(
                        "default-src 'self' 'unsafe-inline'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                                + "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"),
                "default-src 出现 unsafe-inline 时必须立即阻断");
        assertThrows(
                AssertionError.class,
                () -> assertStrictCspDirectives(
                        "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; "
                                + "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"),
                "任何指令出现 unsafe-eval 时必须立即阻断");
    }

    private static void assertStrictCspDirectives(String cspValue) {
        assertFalse(cspValue.contains("unsafe-eval"), "严格 CSP 任何指令均严禁包含 unsafe-eval");
        Map<String, String> directives = parseCspDirectives(cspValue);

        String defaultSrc = directives.get("default-src");
        assertNotNull(defaultSrc, "CSP 必须声明 default-src");
        assertEquals("'self'", defaultSrc, "CSP default-src 必须严格锁定为 'self'");
        assertFalse(defaultSrc.contains("unsafe-inline"), "CSP default-src 严禁包含 unsafe-inline");
        assertFalse(defaultSrc.contains("unsafe-eval"), "CSP default-src 严禁包含 unsafe-eval");

        String scriptSrc = directives.get("script-src");
        assertNotNull(scriptSrc, "CSP 必须声明 script-src");
        assertEquals("'self'", scriptSrc, "CSP script-src 必须严格锁定为 'self'");
        assertFalse(scriptSrc.contains("unsafe-inline"), "CSP script-src 严禁包含 unsafe-inline");
        assertFalse(scriptSrc.contains("unsafe-eval"), "CSP script-src 严禁包含 unsafe-eval");

        assertEquals("'none'", directives.get("object-src"), "CSP 必须锁定 object-src 'none'");
        assertEquals("'self'", directives.get("base-uri"), "CSP 必须锁定 base-uri 'self'");
        assertEquals("'none'", directives.get("frame-ancestors"), "CSP 必须锁定 frame-ancestors 'none'");
        assertEquals(
                "'self' 'unsafe-inline'",
                directives.get("style-src"),
                "CSP style-src 必须显式收敛为 'self' 'unsafe-inline'");

        for (Map.Entry<String, String> entry : directives.entrySet()) {
            if (!"style-src".equals(entry.getKey())) {
                assertFalse(
                        entry.getValue().contains("unsafe-inline"),
                        "CSP 除 style-src 外严禁任何指令包含 unsafe-inline: " + entry.getKey());
            }
        }
    }

    private static Map<String, String> parseCspDirectives(String cspValue) {
        Map<String, String> directives = new LinkedHashMap<>();
        for (String segment : cspValue.split(";")) {
            String trimmed = segment.trim();
            if (trimmed.isEmpty()) {
                continue;
            }
            String[] parts = trimmed.split("\\s+", 2);
            String directive = parts[0].toLowerCase(Locale.ROOT);
            String value = parts.length > 1 ? parts[1].trim() : "";
            assertFalse(directives.containsKey(directive), "CSP 不得重复声明同名指令: " + directive);
            directives.put(directive, value);
        }
        return directives;
    }

    private static void assertLocationContainsAllHeaders(String nginx, String blockHeader) {
        String block = extractBlock(nginx, blockHeader);
        for (String requiredHeader : List.of(
                "Strict-Transport-Security",
                "Content-Security-Policy",
                "X-Content-Type-Options",
                "X-Frame-Options",
                "Referrer-Policy",
                "Permissions-Policy",
                "X-Request-Id $resolved_request_id")) {
            assertTrue(
                    block.contains("add_header " + requiredHeader),
                    blockHeader + " 存在 add_header 覆写，必须完整保留安全头: " + requiredHeader);
        }
    }

    private static String extractBlock(String content, String blockHeader) {
        int start = content.indexOf(blockHeader);
        assertTrue(start >= 0, "未找到配置块: " + blockHeader);
        int braceStart = content.indexOf('{', start);
        int depth = 0;
        for (int i = braceStart; i < content.length(); i++) {
            char ch = content.charAt(i);
            if (ch == '{') {
                depth++;
            } else if (ch == '}') {
                depth--;
                if (depth == 0) {
                    return content.substring(braceStart, i + 1);
                }
            }
        }
        throw new IllegalStateException("配置块花括号未闭合: " + blockHeader);
    }

    private static void assertHasCapDropAll(String yamlBlock, String label) {
        List<String> items = extractYamlListItems(yamlBlock, "cap_drop:");
        assertTrue(items.contains("ALL"), label + " 必须配置 cap_drop: [ALL]");
    }

    private static void assertTmpfsHardened(String yamlBlock, String label, List<String> requiredMounts) {
        List<String> mounts = extractYamlListItems(yamlBlock, "tmpfs:");
        assertFalse(mounts.isEmpty(), label + " 必须声明 tmpfs 挂载项");
        for (String mount : mounts) {
            for (String requiredOption : List.of("noexec", "nosuid", "nodev")) {
                assertTrue(
                        mount.contains(requiredOption),
                        label + " 的 tmpfs 挂载缺少 " + requiredOption + " 加固选项: " + mount);
            }
        }
        for (String requiredMount : requiredMounts) {
            assertTrue(
                    mounts.stream().anyMatch(entry -> entry.startsWith(requiredMount + ":")),
                    label + " 缺少必需的加固 tmpfs 挂载: " + requiredMount);
        }
    }

    private static List<String> extractYamlListItems(String yamlBlock, String keyHeader) {
        String[] lines = yamlBlock.split("\\R");
        int keyLineIdx = -1;
        int keyIndent = -1;
        for (int i = 0; i < lines.length; i++) {
            String trimmed = lines[i].stripLeading();
            if (trimmed.equals(keyHeader) || trimmed.startsWith(keyHeader + " ")) {
                keyLineIdx = i;
                keyIndent = lines[i].length() - trimmed.length();
                break;
            }
        }
        if (keyLineIdx < 0) {
            return List.of();
        }
        // 兼容行内流式数组语法，例如 cap_drop: [ALL]
        String remainder = lines[keyLineIdx].stripLeading().substring(keyHeader.length()).trim();
        if (remainder.startsWith("[") && remainder.endsWith("]")) {
            String inner = remainder.substring(1, remainder.length() - 1).trim();
            if (inner.isEmpty()) {
                return List.of();
            }
            return java.util.Arrays.stream(inner.split(","))
                    .map(s -> s.trim().replace("\"", "").replace("'", ""))
                    .filter(s -> !s.isEmpty())
                    .toList();
        }
        var items = new java.util.ArrayList<String>();
        for (int i = keyLineIdx + 1; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.strip();
            if (trimmed.isEmpty() || trimmed.startsWith("#")) {
                continue;
            }
            int indent = line.length() - line.stripLeading().length();
            if (indent <= keyIndent) {
                break;
            }
            if (trimmed.startsWith("- ")) {
                items.add(trimmed.substring(2).trim().replace("\"", "").replace("'", ""));
            }
        }
        return items;
    }

    private static String extractYamlSection(String yaml, String headerPrefix, int expectedIndent) {
        String[] lines = yaml.split("\\R");
        int startIdx = -1;
        for (int i = 0; i < lines.length; i++) {
            if (lines[i].startsWith(headerPrefix)) {
                startIdx = i;
                break;
            }
        }
        assertTrue(startIdx >= 0, "未找到 YAML 配置段: " + headerPrefix);
        var section = new StringBuilder();
        section.append(lines[startIdx]).append('\n');
        for (int i = startIdx + 1; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.strip();
            if (!trimmed.isEmpty() && !trimmed.startsWith("#")) {
                int indent = line.length() - line.stripLeading().length();
                if (indent <= expectedIndent) {
                    break;
                }
            }
            section.append(line).append('\n');
        }
        return section.toString();
    }

    private static Path resolveRepoRoot() {
        Path current = Path.of("").toAbsolutePath().normalize();
        while (current != null) {
            if (Files.isDirectory(current.resolve("deploy")) && Files.isRegularFile(current.resolve("pom.xml"))) {
                return current;
            }
            current = current.getParent();
        }
        throw new IllegalStateException("无法定位仓库根目录下的 deploy/ 目录");
    }
}
