# One image serving the API and the built UI (architecture.md). linux/amd64 only.
FROM oven/bun:1.4 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM oven/bun:1.4 AS runtime
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY --from=build /app/tsconfig.json ./
COPY --from=build /app/src/server ./src/server
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/dist ./dist
ENV PORT=3000 DATA_DIR=/app/data NODE_ENV=production
RUN mkdir -p /app/data && chown bun:bun /app/data
VOLUME /app/data
USER bun
EXPOSE 3000
CMD ["bun", "run", "start"]
