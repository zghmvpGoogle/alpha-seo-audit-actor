# Official Apify Node.js 22 base image (minimal footprint for CheerioCrawler)
FROM apify/actor-node:22

# Enable pnpm via Corepack as root so shims are installed globally, then drop back to myuser
USER root
RUN corepack enable pnpm
USER myuser

# Copy dependency manifests first for optimal Docker layer caching
COPY --chown=myuser:myuser package.json pnpm-lock.yaml ./

# Install production dependencies only for minimal memory & fast Apify cloud builds
RUN pnpm install --frozen-lockfile --prod

# Copy actor source, curated industry profiles, and metadata
COPY --chown=myuser:myuser .actor ./.actor
COPY --chown=myuser:myuser src ./src
COPY --chown=myuser:myuser data/curated ./data/curated

ENV NODE_ENV=production

CMD ["node", "src/main.mjs"]
