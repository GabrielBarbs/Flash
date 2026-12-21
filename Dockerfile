FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src
# O backend serve apenas o sistema interno em public/.
# O app do cliente é compilado e publicado separadamente pela Vercel.
COPY public ./public

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
