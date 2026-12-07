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

        assertTrue(dockerfile.contains("AS builder"), "Dockerfile 必须使用多阶段构建");
        assertTrue(dockerfile.contains("AS runtime"), "Dockerfile 必须分离精简运行镜像阶段");
        assertTrue(dockerfile.contains("USER yifulu"), "Dockerfile 必须以非 root 用户 yifulu 运行");
        assertTrue(dockerfile.contains("-XX:MaxRAMPercentage=75.0"), "Dockerfile 必须配置容器内存 75% 上限");
        assertTrue(dockerfile.contains("-Duser.timezone=UTC"), "Dockerfile 必须强制 JVM UTC 时区");
        assertTrue(dockerfile.contains("SIGTERM"), "Dockerfile 必须声明 SIGTERM 优雅停机信号");
        assertTrue(dockerfile.contains("HEALTHCHECK"), "Dockerfile 必须配置 HEALTHCHECK");
        assertTrue(dockerfile.contains("/api/health"), "Dockerfile HEALTHCHECK 必须探测 /api/health");
        assertFalse(dockerfile.contains("-DskipTests"), "Dockerfile 严禁跳过测试");
    }

    @Test
    void nginxConfigEnforcesTls12StrictCspProxyHeadersRateLimitAndOssWebp() throws IOException {
        Path repoRoot = resolveRepoRoot();
        String nginx = Files.readString(repoRoot.resolve("deploy/nginx-cdn-oss.conf"), StandardCharsets.UTF_8);

        assertTrue(nginx.contains("ssl_protocols TLSv1.2 TLSv1.3;"), "Nginx 必须强制 TLS 1.2+");
        assertFalse(nginx.contains("TLSv1 ") || nginx.contains("TLSv1.1"), "Nginx 禁止启用 TLS 1.0/1.1");
        assertTrue(nginx.contains("Strict-Transport-Security"), "Nginx 必须配置 HSTS");
        assertTrue(nginx.contains("limit_req_zone"), "Nginx 必须配置 limit_req_zone 边缘限流");
        assertTrue(nginx.contains("location /api/"), "Nginx 必须配置 /api/ 反向代理");
        assertTrue(nginx.contains("X-Request-Id"), "Nginx 必须透传 X-Request-Id");
        assertTrue(nginx.contains("X-Real-IP"), "Nginx 必须透传 X-Real-IP");
        assertTrue(nginx.contains("X-Forwarded-Proto"), "Nginx 必须透传 X-Forwarded-Proto");
        assertTrue(nginx.contains("x-oss-process=image/format,webp"), "Nginx 必须包含 OSS WebP 透传配置示例");
        assertTrue(nginx.contains("Vary \"Accept\""), "Nginx OSS WebP 缓存必须输出 Vary: Accept");

        Matcher cspMatcher = CSP_HEADER_PATTERN.matcher(nginx);
        assertTrue(cspMatcher.find(), "Nginx 必须配置严格 Content-Security-Policy");
        do {
            String cspValue = cspMatcher.group(1);
            assertTrue(cspValue.contains("script-src 'self'"), "CSP 必须限制 script-src 'self'");
            assertFalse(cspValue.contains("unsafe-inline"), "严格 CSP 严禁包含 unsafe-inline");
            assertFalse(cspValue.contains("unsafe-eval"), "严格 CSP 严禁包含 unsafe-eval");
        } while (cspMatcher.find());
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
