FROM node:22-alpine AS web
WORKDIR /src/clients/admin-web
COPY clients/admin-web/package.json clients/admin-web/package-lock.json ./
RUN npm ci
COPY clients/admin-web/ ./
RUN npm run lint && VITE_LIVE_MODE=true npm run build

FROM maven:3.9.9-eclipse-temurin-17 AS build
ARG MAVEN_SETTINGS_ARG=""
WORKDIR /src
COPY . .
COPY --from=web /src/clients/admin-web/dist ./market-app/src/main/resources/static/console
RUN mvn -B -ntp ${MAVEN_SETTINGS_ARG} clean package -DskipTests && test -s /src/market-app/target/market-app-2.1.0-candidate.jar
FROM eclipse-temurin:17-jre
WORKDIR /app
ENV LIVE_MODE=true STORE_BACKEND=mysql TEST_PAYMENTS_ENABLED=false WECHAT_PAY_SIMULATOR_ENABLED=false WECHAT_SHIPPING_SIMULATOR_ENABLED=false LOGISTICS_TRACKING_PROVIDER=NONE WAYBILL_PROVIDER=NONE
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError"
RUN command -v curl >/dev/null && mkdir -p /app/runtime-data && chown 10001:10001 /app/runtime-data
COPY --from=build /src/market-app/target/market-app-2.1.0-candidate.jar /app/market.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java","-Dfile.encoding=UTF-8","-jar","/app/market.jar"]
