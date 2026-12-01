FROM node:20-alpine

WORKDIR /app

RUN apk add --no-cache --virtual .build-deps python3 make g++ \
  && apk add --no-cache libstdc++

COPY package*.json ./
RUN npm ci && apk del .build-deps

COPY tsconfig.json vitest.config.ts ./
COPY src ./src
RUN npm run build

EXPOSE 4000

CMD ["node", "dist/index.js"]
