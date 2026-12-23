# The web app as one image. Build from the repository root:
#   docker build -f apps/web/Dockerfile -t rms-web \
#     --build-arg NEXT_PUBLIC_API_URL=https://app.example \
#     --build-arg API_PROXY_TARGET=http://api.internal:4000 .
FROM node:22-slim
WORKDIR /repo
RUN npm install -g pnpm@11.6.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter web...

COPY apps/web apps/web

# Both are fixed when the app is built: the address the browser calls, and
# where the web server passes those calls on to (see next.config.ts).
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_APP_ENV=staging
ARG API_PROXY_TARGET
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_PUBLIC_APP_ENV=$NEXT_PUBLIC_APP_ENV API_PROXY_TARGET=$API_PROXY_TARGET
RUN pnpm --filter web build

WORKDIR /repo/apps/web
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["sh", "-c", "exec node_modules/.bin/next start -H 0.0.0.0 -p ${PORT:-3000}"]
