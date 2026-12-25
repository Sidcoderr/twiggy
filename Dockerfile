# Single image: builds the React app and the API, serves both from one Node process.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev -w server && npm cache clean --force
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/src/db/schema.sql server/src/db/schema.sql
COPY --from=build /app/web/dist web/dist
COPY data data
EXPOSE 3000
CMD ["node", "server/dist/src/index.js"]
