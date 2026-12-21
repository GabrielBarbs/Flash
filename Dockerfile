FROM node:22-alpine AS frontend-build

WORKDIR /frontend

COPY frontend/package*.json ./
RUN npm install

COPY frontend ./
# A VM compila o dashboard interno; a Vercel continua compilando o app do cliente.
ARG FRONTEND_BUILD_VERSION=2026-12-21-internal-dashboard
ARG VITE_INTERNAL_BUILD=true
ENV VITE_INTERNAL_BUILD=${VITE_INTERNAL_BUILD}
RUN echo "Building internal frontend ${FRONTEND_BUILD_VERSION}" && npm run build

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
