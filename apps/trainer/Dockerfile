# syntax=docker/dockerfile:1
# DEP04: fixed private upstream, isolated pilot; no release promotion.
ARG NODE_BASE_IMAGE=node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7
FROM ${NODE_BASE_IMAGE} AS build
WORKDIR /workspace
ENV HUSKY=0 NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.18.0 --no-audit --no-fund
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --parents apps/*/package.json packages/*/package.json tooling/*/package.json ./
RUN pnpm --filter @ovranto/trainer... install --frozen-lockfile
COPY . .
ENV OVRANTO_TRAINER_STANDALONE=true OVRANTO_API_INTERNAL_URL=http://api:3000 GYM_API_INTERNAL_URL=http://api:3000
RUN test -f packages/domain/src/index.js \
    && pnpm --filter @ovranto/trainer build \
    && test -f apps/trainer/.next/standalone/apps/trainer/server.js \
    && mkdir -p apps/trainer/public

FROM ${NODE_BASE_IMAGE} AS runtime
# SEC02: exact Debian security package versions, no broad upgrade.
RUN --mount=type=bind,source=infra/release/runtime-security-refresh.sh,target=/tmp/runtime-security-refresh.sh \
    sh /tmp/runtime-security-refresh.sh --upgrade
# SEC01: build tooling is unnecessary in the final image.
RUN --mount=type=bind,source=infra/release/runtime-package-managers.sh,target=/tmp/runtime-package-managers.sh \
    sh /tmp/runtime-package-managers.sh --strip
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    OVRANTO_API_INTERNAL_URL=http://api:3000 GYM_API_INTERNAL_URL=http://api:3000
COPY --from=build --chown=node:node /workspace/apps/trainer/.next/standalone/ ./
COPY --from=build --chown=node:node /workspace/apps/trainer/.next/static/ ./apps/trainer/.next/static/
COPY --from=build --chown=node:node /workspace/apps/trainer/public/ ./apps/trainer/public/
USER node
EXPOSE 3000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/login',{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.status===200?0:1),()=>process.exit(1))"
# Rewrites are compiled at build time; SSR must use exactly the same origin.
CMD ["node", "-e", "if(process.env.OVRANTO_API_INTERNAL_URL!=='http://api:3000'||process.env.GYM_API_INTERNAL_URL!=='http://api:3000'){console.error('Invalid fixed API origin');process.exit(1)};import('./apps/trainer/server.js')"]
