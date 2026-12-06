FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src ./src
RUN --mount=type=cache,id=minechat-maven,target=/root/.m2,sharing=locked \
    for attempt in 1 2 3; do \
      mvn -B -ntp -U package -DskipTests && exit 0; \
      if [ "$attempt" -eq 3 ]; then exit 1; fi; \
      echo "Maven build failed; retrying in 5 seconds (attempt $attempt of 3)."; \
      sleep 5; \
    done

FROM eclipse-temurin:21-jre
WORKDIR /app
RUN groupadd --system chat && useradd --system --gid chat chat
COPY --from=build /app/target/chat-backend-0.0.1-SNAPSHOT.jar app.jar
USER chat
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]
