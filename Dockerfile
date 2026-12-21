FROM node:22-alpine AS frontend-build

WORKDIR /frontend

COPY frontend/package*.json ./
RUN npm install

COPY frontend ./
# Bump this marker when the client history query changes so the static bundle is rebuilt.
ARG FRONTEND_BUILD_VERSION=2026-12-21-history-fix
RUN echo "Building frontend $FRONTEND_BUILD_VERSION" && npm run build

FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src
COPY --from=frontend-build /frontend/dist ./public

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
