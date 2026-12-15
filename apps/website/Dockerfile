# syntax=docker/dockerfile:1
# DEP02: isolated, non-indexable container pilot; not a release image yet.
ARG NODE_BASE_IMAGE=node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7
FROM ${NODE_BASE_IMAGE} AS build
WORKDIR /workspace
ENV HUSKY=0 NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.18.0 --no-audit --no-fund
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --parents apps/*/package.json packages/*/package.json tooling/*/package.json ./
RUN pnpm --filter @ovranto/website... install --frozen-lockfile
COPY . .
ENV OVRANTO_WEBSITE_STANDALONE=true LANDING_ENABLE_I18N_ROUTES=true LANDING_ALLOW_INDEXING=false
RUN pnpm --filter @ovranto/website build \
    && test -f apps/website/.next/standalone/apps/website/server.js

FROM ${NODE_BASE_IMAGE} AS runtime
# SEC02: exact Debian security package versions, no broad upgrade.
RUN --mount=type=bind,source=infra/release/runtime-security-refresh.sh,target=/tmp/runtime-security-refresh.sh \
    sh /tmp/runtime-security-refresh.sh --upgrade
# SEC01: build tooling is unnecessary in the final image.
RUN --mount=type=bind,source=infra/release/runtime-package-managers.sh,target=/tmp/runtime-package-managers.sh \
    sh /tmp/runtime-package-managers.sh --strip
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    LANDING_ENABLE_I18N_ROUTES=true LANDING_ALLOW_INDEXING=false
COPY --from=build --chown=node:node /workspace/apps/website/.next/standalone/ ./
COPY --from=build --chown=node:node /workspace/apps/website/.next/static/ ./apps/website/.next/static/
COPY --from=build --chown=node:node /workspace/apps/website/public/ ./apps/website/public/
USER node
EXPOSE 3000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/uk',{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.status===200?0:1),()=>process.exit(1))"
CMD ["node", "apps/website/server.js"]
