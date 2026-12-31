# syntax=docker/dockerfile:1
FROM node:22-alpine AS web
WORKDIR /src/clients/admin-web
COPY clients/admin-web/package.json clients/admin-web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY clients/admin-web/ ./
RUN npm run lint && VITE_LIVE_MODE=true npm run build

FROM maven:3.9.9-eclipse-temurin-17 AS build
ARG MAVEN_SETTINGS_ARG=""
WORKDIR /src
COPY . .
COPY --from=web /src/clients/admin-web/dist ./market-app/src/main/resources/static/console
RUN --mount=type=cache,target=/root/.m2 mvn -B -ntp ${MAVEN_SETTINGS_ARG} -T 1C package -DskipTests && test -s /src/market-app/target/market-app-2.1.0-candidate.jar
FROM eclipse-temurin:17-jre AS runtime
WORKDIR /app
ENV PORT=8080 TZ=UTC LIVE_MODE=true STORE_BACKEND=mysql-v2 TEST_PAYMENTS_ENABLED=false WECHAT_PAY_SIMULATOR_ENABLED=false WECHAT_SHIPPING_SIMULATOR_ENABLED=false LOGISTICS_TRACKING_PROVIDER=NONE WAYBILL_PROVIDER=NONE
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError -Xss512k -XX:+UseG1GC -XX:MaxGCPauseMillis=100"
RUN command -v curl >/dev/null \
    && groupadd --system --gid 10001 yifulu \
    && useradd --system --uid 10001 --gid yifulu --home-dir /app --shell /usr/sbin/nologin yifulu \
    && mkdir -p /app/runtime-data \
    && chown 10001:10001 /app/runtime-data
COPY --from=build /src/market-app/target/market-app-2.1.0-candidate.jar /app/market.jar
USER yifulu:yifulu
EXPOSE 8080
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT}/actuator/health/readiness" >/dev/null || exit 1
ENTRYPOINT ["java","-Dfile.encoding=UTF-8","-Duser.timezone=UTC","-jar","/app/market.jar"]
