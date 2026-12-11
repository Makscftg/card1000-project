FROM node:18-alpine AS builder

WORKDIR /app/

# Копируем исходники как в корне проекта
COPY game-engine ./game-engine/
COPY backend ./backend/

# Собираем game-engine (чтобы получить JS файлы)
WORKDIR /app/game-engine
RUN npm ci && npm run build

# Заменяем папку src на копию dist, чтобы импорты вида .../src/...js работали
RUN rm -rf src && cp -r dist src/

# Переходим к бэкенду
WORKDIR /app/backend/

# Устанавливаем зависимости бэкенда
COPY package*.json ./
RUN npm ci

# Собираем бэкенд
RUN npm run build

# Генерируем Prisma клиент
RUN npx prisma generate

# Удаляем dev-зависимости
RUN npm prune --omit=dev

FROM node:18-alpine

# Рабочая директория - корень, чтобы импорты вида ../../../game-engine/... работали
WORKDIR /app/

# Копируем билд бэкенда (dist и node_modules должны быть внутри backend/)
COPY --from=builder /app/backend/ ./backend/

# Копируем game-engine в корень (нужен для работы приложения)
COPY --from=builder /app/game-engine ./game-engine/

EXPOSE 3001

WORKDIR /app/backend/

CMD ["node", "dist/main.js"]