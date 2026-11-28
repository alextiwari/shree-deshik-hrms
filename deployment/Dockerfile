# Multi-stage build: shared libraries + NestJS API + static admin web, one image.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY payroll-engine/package.json payroll-engine/
COPY gps-services/package.json gps-services/
COPY notification-engine/package.json notification-engine/
COPY theme-builder/package.json theme-builder/
COPY audio-studio/package.json audio-studio/
COPY backend/package.json backend/
COPY admin-web/package.json admin-web/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:libs && npm run build -w backend && NEXT_TELEMETRY_DISABLED=1 npm run build -w admin-web && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=4000 STORAGE_DIR=/data/storage MIGRATIONS_DIR=/app/database/migrations WEB_DIR=/app/admin-web/out
WORKDIR /app
RUN useradd -r -u 10001 hrms && mkdir -p /data/storage && chown -R hrms /data
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/shared ./shared
COPY --from=build /app/payroll-engine ./payroll-engine
COPY --from=build /app/gps-services ./gps-services
COPY --from=build /app/notification-engine ./notification-engine
COPY --from=build /app/theme-builder ./theme-builder
COPY --from=build /app/audio-studio ./audio-studio
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/backend/assets ./backend/assets
COPY --from=build /app/backend/package.json ./backend/package.json
COPY --from=build /app/database ./database
COPY --from=build /app/admin-web/out ./admin-web/out
USER hrms
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "backend/dist/main.js"]
