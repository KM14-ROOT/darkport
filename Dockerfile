FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /app
COPY . .
RUN mvn -q -DskipTests package

FROM eclipse-temurin:17-jre
COPY --from=build /app/target/km-messenger.war /app.war
ENV PORT=8080 DATA_DIR=/data UPLOAD_DIR=/data/uploads
VOLUME /data
EXPOSE 8080
CMD ["java","-jar","/app.war"]
