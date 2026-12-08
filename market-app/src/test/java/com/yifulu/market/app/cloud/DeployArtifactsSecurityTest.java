package com.yifulu.market.app.cloud;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/**
 * 生产部署资产（{@code deploy/**}）安全静态扫描门禁测试。
 *
 * <p>验证容器构建、生产编排与 Nginx/CDN 配置模板中：
 * <ul>
 *   <li>零明文密码、零阿里云 AK/SK、零敏感变量默认回退值；</li>
 *   <li>全部敏感环境变量均强制使用 {@code ${VAR:?must be set}} 注入；</li>
 *   <li>Dockerfile 满足多阶段构建、非 root {@code USER}、{@code -Duser.timezone=UTC}、内存上限、{@code SIGTERM} 与 {@code /api/health} 探针；</li>
 *   <li>Nginx 强制 TLS 1.2+/1.3、HSTS、零 {@code 'unsafe-inline'} 脚本 CSP、{@code limit_req_zone}、API 反代与 OSS WebP 透传。</li>
 * </ul>
 */
class DeployArtifactsSecurityTest {

    private static final List<String> REQUIRED_DEPLOY_FILES = List.of(
            "deploy/Dockerfile",
            "deploy/docker-compose.prod.yml",
            "deploy/nginx-cdn-oss.conf",
            "deploy/README.md");

    private static final List<String> MANDATORY_COMPOSE_SECRET_VARS = List.of(
            "YIFULU_ICP_FILING_NO",
            "CORS_ALLOWED_ORIGINS",
            "DB_JDBC_URL",
            "DB_USERNAME",
            "DB_PASSWORD",
            "PII_MASTER_KEY",
            "BLIND_INDEX_PEPPER",
            "REDIS_HOST",
            "REDIS_PASSWORD",
            "OSS_ENDPOINT",
            "OSS_ACCESS_KEY_ID",
            "OSS_ACCESS_KEY_SECRET",
            "OSS_PUBLIC_BUCKET",
            "OSS_PRIVATE_BUCKET",
            "OSS_PRESIGN_MAX_TTL_SECONDS",
            "ALIYUN_SMS_ACCESS_KEY_ID",
            "ALIYUN_SMS_ACCESS_KEY_SECRET",
            "WECHAT_MCH_ID",
            "WECHAT_API_V3_KEY",
            "WECHAT_PRIVATE_KEY_PATH",
            "WECHAT_CERT_HOST_DIR");

    private static final Pattern ALIYUN_AK_LITERAL = Pattern.compile("LTAI[A-Za-z0-9]{12,}");
    private static final Pattern FALLBACK_ENV_DEFAULT = Pattern.compile("\\$\\{[A-Z0-9_]+:-[^}]+\\}");
    private static final Pattern CSP_HEADER_PATTERN = Pattern.compile("Content-Security-Policy\\s+\"([^\"]+)\"");

    @Test
    void deployFilesContainNoPlaintextSecretsOrFallbackDefaults() throws IOException {
        Path repoRoot = resolveRepoRoot();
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

        String compose = Files.readString(repoRoot.resolve("deploy/docker-compose.prod.yml"), StandardCharsets.UTF_8);
        assertFalse(
                FALLBACK_ENV_DEFAULT.matcher(compose).find(),
                "docker-compose.prod.yml 严禁对敏感变量使用 ${VAR:-default} 明文回退值");
        for (String varName : MANDATORY_COMPOSE_SECRET_VARS) {
            assertTrue(
                    compose.contains("${" + varName + ":?"),
                    "docker-compose.prod.yml 必须强制校验必填环境变量: " + varName);
        }
    }

    @Test
    void dockerfileEnforcesMultiStageNonRootUtcJvmAndHealthcheck() throws IOException {
        Path repoRoot = resolveRepoRoot();
        String dockerfile = Files.readString(repoRoot.resolve("deploy/Dockerfile"), StandardCharsets.UTF_8);

        assertTrue(dockerfile.contains("COPY verification/java verification/java"),
                "Dockerfile 必须复制 verification/java 以满足 market-app test-compile 依赖");
        assertTrue(dockerfile.contains("test -s /workspace/app.jar"), "Dockerfile 必须校验产出的 fat-jar 非空");
        assertTrue(dockerfile.contains("AS builder"), "Dockerfile 必须使用多阶段构建");
        assertTrue(dockerfile.contains("AS runtime"), "Dockerfile 必须分离精简运行镜像阶段");
        assertTrue(dockerfile.contains("USER yifulu"), "Dockerfile 必须以非 root 用户 yifulu 运行");
        assertTrue(dockerfile.contains("-XX:MaxRAMPercentage=75.0"), "Dockerfile 必须配置容器内存 75% 上限");
        assertTrue(dockerfile.contains("-Duser.timezone=UTC"), "Dockerfile 必须强制 JVM UTC 时区");
        assertTrue(dockerfile.contains("SIGTERM"), "Dockerfile 必须声明 SIGTERM 优雅停机信号");
        assertTrue(dockerfile.contains("HEALTHCHECK"), "Dockerfile 必须配置 HEALTHCHECK");
        assertTrue(dockerfile.contains("/api/health"), "Dockerfile HEALTHCHECK 必须探测 /api/health");
        assertFalse(dockerfile.contains("-DskipTests"), "Dockerfile 严禁跳过测试");

        String compose = Files.readString(repoRoot.resolve("deploy/docker-compose.prod.yml"), StandardCharsets.UTF_8);
        assertTrue(compose.contains("/run:size=16m"), "只读 Nginx 容器必须挂载 /run tmpfs 以支持 /run/nginx.pid");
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

        assertLocationContainsAllHeaders(nginx, "location ~ ^/api/(auth|sms|payments|refunds)/ {");
        assertLocationContainsAllHeaders(nginx, "location /api/ {");

        String mediaBlock = extractBlock(nginx, "location /media/public/ {");
        assertTrue(mediaBlock.contains("Strict-Transport-Security"), "/media/public/ 必须保留 HSTS 安全响应头");
        assertTrue(mediaBlock.contains("proxy_ssl_server_name on;"), "OSS HTTPS 反代必须启用 proxy_ssl_server_name on;");
        assertTrue(mediaBlock.contains("proxy_ssl_name "), "OSS HTTPS 反代应显式声明 proxy_ssl_name");
        assertTrue(
                mediaBlock.contains("rewrite ^/media/public/(.*)$ /public/$1?$oss_webp_process? break;"),
                "OSS WebP rewrite 必须以末尾 ? 防止重复拼接原始 $args");
        assertFalse(mediaBlock.contains("?$oss_query break;"), "OSS rewrite 禁止未封尾直接拼接 $oss_query");

        Matcher cspMatcher = CSP_HEADER_PATTERN.matcher(nginx);
        assertTrue(cspMatcher.find(), "Nginx 必须配置严格 Content-Security-Policy");
        do {
            String cspValue = cspMatcher.group(1);
            assertTrue(cspValue.contains("script-src 'self'"), "CSP 必须限制 script-src 'self'");
            assertFalse(cspValue.contains("unsafe-inline"), "严格 CSP 严禁包含 unsafe-inline");
            assertFalse(cspValue.contains("unsafe-eval"), "严格 CSP 严禁包含 unsafe-eval");
        } while (cspMatcher.find());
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
