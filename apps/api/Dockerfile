# The API as one image. Build from the repository root:
#   docker build -f apps/api/Dockerfile -t rms-api .
FROM node:22-slim
WORKDIR /repo
RUN npm install -g pnpm@11.6.0

# Packages first, so a change to the code does not install them again.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter api...

COPY apps/api apps/api
RUN pnpm --filter api build

WORKDIR /repo/apps/api
ENV NODE_ENV=production
# Runs as an ordinary user, not as root.
RUN mkdir -p storage && chown -R node:node /repo/apps/api/storage
USER node
EXPOSE 4000
# Migrations are run before this by the host (see railway.json), never here:
# two copies starting together must not both migrate.
CMD ["node", "dist/main.js"]
