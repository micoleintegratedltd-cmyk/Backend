# Builds the AskMico API image that runs on the VPS. No secrets are baked in: at startup the API fetches them
# from the secrets Worker and keeps them in memory (src/boot.ts).
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
COPY scripts/api-docs ./scripts/api-docs
RUN npx prisma generate && npx tsc -p tsconfig.build.json && npx tsx scripts/api-docs/build.ts && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/prisma.config.ts ./
USER node
EXPOSE 8080
CMD ["node", "dist/boot.js"]
