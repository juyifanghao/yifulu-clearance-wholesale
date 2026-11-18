FROM maven:3.9.9-eclipse-temurin-17 AS build
WORKDIR /src
COPY . .
RUN mvn -B -ntp -s config/maven-mirror.xml clean verify && test -s /src/market-app/target/market-app-2.1.0-candidate.jar
FROM eclipse-temurin:17-jre
WORKDIR /app
RUN mkdir -p /app/runtime-data && chown 10001:10001 /app/runtime-data
COPY --from=build /src/market-app/target/market-app-2.1.0-candidate.jar /app/market.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java","-Dfile.encoding=UTF-8","-jar","/app/market.jar"]
