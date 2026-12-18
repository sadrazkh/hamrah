FROM node:22-bookworm-slim AS web
WORKDIR /build
COPY web/package*.json ./
RUN npm ci
COPY web/index.html web/tsconfig.json ./
COPY web/public/ ./public/
COPY web/scripts/ ./scripts/
COPY web/src/ ./src/
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
WORKDIR /build
COPY server/Directory.Build.props server/Directory.Packages.props server/global.json ./
COPY server/src/ ./src/
RUN dotnet restore src/Hamrah.Host --locked-mode \
    && dotnet publish src/Hamrah.Host -c Release --no-restore -o /publish -p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:11.0
WORKDIR /app
COPY --from=build /publish/ ./
COPY --from=web /build/dist/ ./wwwroot/
COPY LICENSE ./
ENV PORT=8080
EXPOSE 8080
USER $APP_UID
CMD ["dotnet", "Hamrah.Host.dll"]
