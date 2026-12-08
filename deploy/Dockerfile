# 易富路 B2B 平台阿里云生产化多阶段 Dockerfile
# 约束：
# 1. 构建阶段使用 JDK 17 + Maven，严格保持与项目 <java.version>17</java.version> 一致；
# 2. 运行阶段使用精简 JRE 17 镜像并以非 root 用户 yifulu 运行；
# 3. 强制 UTC 时区与容器内存自适应（JAVA_TOOL_OPTIONS -XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError，与根目录 Dockerfile 对齐），通过 exec 形式以 PID 1 直接接收 SIGTERM 实现优雅停机；
# 4. 严禁在镜像层中内置任何密钥、证书或明文密码（全部由运行时环境变量或只读密钥卷挂载注入）。

FROM maven:3.9.9-eclipse-temurin-17 AS builder
WORKDIR /workspace

# 先复制多模块 POM 以最大化依赖缓存命中率
COPY pom.xml ./
COPY market-types/pom.xml market-types/pom.xml
COPY market-api/pom.xml market-api/pom.xml
COPY market-domain/pom.xml market-domain/pom.xml
COPY market-case/pom.xml market-case/pom.xml
COPY market-infrastructure/pom.xml market-infrastructure/pom.xml
COPY market-trigger/pom.xml market-trigger/pom.xml
COPY market-app/pom.xml market-app/pom.xml

RUN mvn -B -ntp -pl market-app -am dependency:go-offline

# 复制各模块源码与数据库迁移脚本并执行打包（CI 流水线负责全量门禁，此处不禁用测试框架编译）
COPY config config
COPY db db
COPY verification/java verification/java
COPY market-types market-types
COPY market-api market-api
COPY market-domain market-domain
COPY market-case market-case
COPY market-infrastructure market-infrastructure
COPY market-trigger market-trigger
COPY market-app market-app

RUN mvn -B -ntp -pl market-app -am -Dtest=ArchitectureTest -Dsurefire.failIfNoSpecifiedTests=false package \
    && cp market-app/target/market-app-*.jar /workspace/app.jar \
    && test -s /workspace/app.jar

FROM eclipse-temurin:17-jre-jammy AS runtime

LABEL org.opencontainers.image.title="yifulu-clearance-wholesale" \
      org.opencontainers.image.description="易富路尾货与批发 B2B 平台生产运行镜像（JDK 17 / UTC / 非 root）"

# 安装最小健康探针依赖 curl 并创建固定 UID/GID 的非特权运行用户 yifulu
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 yifulu \
    && useradd --system --uid 10001 --gid yifulu --home-dir /app --shell /usr/sbin/nologin yifulu \
    && mkdir -p /app /app/certs /tmp \
    && chown -R yifulu:yifulu /app

WORKDIR /app
COPY --from=builder --chown=yifulu:yifulu /workspace/app.jar /app/app.jar

# 生产 JVM 基线：与根目录 Dockerfile 对齐，使用标准 JAVA_TOOL_OPTIONS 配置容器内存 70% 上限、OOM 快速退出、强制 UTC 时区与 UTF-8 编码
ENV PORT=8080 \
    TZ=UTC \
    APP_PROFILE=prod \
    SPRING_PROFILES_ACTIVE=prod \
    SHUTDOWN_TIMEOUT=30s \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError -Duser.timezone=UTC -Dfile.encoding=UTF-8 -Djava.security.egd=file:/dev/./urandom"

USER yifulu:yifulu

EXPOSE 8080

# 配合 Spring Boot server.shutdown=graceful 优雅处理容器编排器发出的 SIGTERM
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT}/api/health" || exit 1

# 使用 exec 数组形式让 java 进程直接作为 PID 1 接收 SIGTERM，并自动读取 JAVA_TOOL_OPTIONS
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
