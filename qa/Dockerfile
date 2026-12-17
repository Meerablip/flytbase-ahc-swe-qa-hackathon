# Google Chrome rather than the bundled Chromium, so drone video (H.264) plays.
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci && npx playwright-core install --with-deps chrome webkit && npm cache clean --force
COPY tsconfig.json ./
COPY src ./src
EXPOSE 4200
CMD ["npm", "start"]
