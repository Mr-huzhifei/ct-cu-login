# ------------------------------------------------------------------
# Stage 1: 前端静态资源准备（若上下文中已有 web/dist 则直接复用，秒级构建；
#          若缺失或传了 --build-arg REBUILD_WEB=1 则在容器内编译）
# ------------------------------------------------------------------
FROM node:20-alpine AS web-builder
ARG REBUILD_WEB=0
WORKDIR /build/web
COPY web/ ./
RUN if [ "$REBUILD_WEB" = "1" ] || [ ! -f dist/index.html ]; then \
      npm config set registry https://registry.npmmirror.com && \
      npm install --no-audit --no-fund && \
      npm run build; \
    fi

# ------------------------------------------------------------------
# Stage 2: 生产运行镜像（零第三方依赖，仅 Node 内置模块）
# ------------------------------------------------------------------
FROM node:20-alpine
WORKDIR /app

ENV NODE_ENV=production \
    TZ=Asia/Shanghai \
    DUMATE_ADMIN_HOST=0.0.0.0 \
    DUMATE_ADMIN_PORT=9112 \
    DUMATE_ADMIN_DATA=/app/data \
    DUMATE_TRUST_PROXY=1

COPY package.json ./
COPY src/ ./src/
COPY scripts/ ./scripts/
COPY --from=web-builder /build/web/dist ./web/dist

RUN mkdir -p /app/data && chmod 700 /app/data

EXPOSE 9112

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:9112/api/admin/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/admin/server.js"]
