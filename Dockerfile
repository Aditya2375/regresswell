FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENTRYPOINT ["node", "eval.mjs"]
CMD ["--config", "v1", "--out", "runs/v1.json"]
