# Тысяча (Thousand) - Карточная игра с онлайн-мультиплеером

## Описание проекта

Это реализация классической карточной игры "Тысяча" для браузера с онлайн-мультиплеером. Проект состоит из трех основных частей:

- **game-engine** - чисто функциональный движок игры (TypeScript)
- **backend** - серверная часть на NestJS + Socket.io + PostgreSQL
- **frontend** - клиентская часть на React + Vite + TailwindCSS

## Технологический стек

### Backend
- Node.js + TypeScript
- NestJS
- Socket.io (WebSocket для реального времени)
- PostgreSQL + Prisma ORM
- JWT авторизация

### Frontend
- React 18 + TypeScript
- Vite
- TailwindCSS
- Zustand (управление состоянием)
- Socket.io-client

### Game Engine
- Чистые функции
- Детерминированная логика
- Полное логирование для replay системы

## Структура проекта

```
thousand-game/
├── game-engine/          # Движок игры
│   ├── src/
│   │   ├── types.ts
│   │   ├── deck.ts
│   │   ├── trick.ts
│   │   ├── game-engine.ts
│   │   └── __tests__/
│   ├── package.json
│   └── tsconfig.json
├── backend/              # NestJS сервер
│   ├── src/
│   │   ├── auth/
│   │   ├── game/
│   │   ├── prisma/
│   │   └── app.gateway.ts
│   ├── package.json
│   └── prisma/
├── frontend/             # React клиент
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── hooks/
│   │   └── App.tsx
│   ├── package.json
│   └── vite.config.ts
├── docker-compose.yml
└── README.md
```

## Установка и запуск

### Предварительные требования
- Node.js 18+
- PostgreSQL
- Docker (опционально)

### Локальная разработка

1. **Установка зависимостей:**

```bash
# Game Engine
cd game-engine && npm install

# Backend
cd backend && npm install

# Frontend
cd frontend && npm install
```

2. **Настройка базы данных:**

Создайте файл `backend/.env`:
```
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/thousand?schema=public"
JWT_SECRET="your-super-secret-jwt-key"
```

Запустите PostgreSQL и выполните миграции:
```bash
cd backend
npx prisma migrate dev --name init
```

3. **Запуск в режиме разработки:**

```bash
# Terminal 1 - Backend
cd backend && npm run start:dev

# Terminal 2 - Frontend
cd frontend && npm run dev
```

Приложение будет доступно по адресу: http://localhost:3000

### Запуск через Docker

```bash
docker-compose up -d
```

## Основные функции

- ✅ Полная реализация правил игры "Тысяча"
- ✅ Поддержка 3 и 4 игроков
- ✅ Система торговли (биддинг)
- ✅ Марьяжи (хвалёнки)
- ✅ Бочка (880 очков)
- ✅ Болты и штрафы
- ✅ Золотой кон
- ✅ WebSocket для реального времени
- ✅ Система аутентификации
- ✅ Красивый UI с анимациями
- ✅ Replay система (через логи)

## Правила игры

Игра "Тысяча" ведется колодой из 24 карт (9, J, Q, K, 10, A). 
Цель - набрать 1000 очков (или 1005 по некоторым правилам).

### Основные этапы раздачи:
1. **Раздача** - каждому игроку по 7 карт + 3 в прикуп
2. **Торговля** - игроки делают заказ (минимум 100)
3. **Прикуп** - победитель торговли берет 3 карты
4. **Снос** - сброс 2 карт соперникам
5. **Розыгрыш** - 8 взяток
6. **Подсчет** - начисление очков

## API Endpoints

### Auth
- `POST /api/auth/register` - регистрация
- `POST /api/auth/login` - вход

### Games
- `POST /api/games/create` - создание игры
- `GET /api/games/:id` - получение состояния игры
- `POST /api/games/:id/join` - присоединение к игре
- `POST /api/games/:id/start` - начало раунда
- `GET /api/games/:id/logs` - получение логов

### WebSocket Events
- `join_game` - присоединение к игре
- `start_game` - начало игры
- `place_bid` - сделать заказ
- `pass_bid` - пас
- `play_card` - сыграть карту
- `game_state` - обновление состояния (от сервера)

## Тестирование

```bash
# Game Engine тесты
cd game-engine && npm run test

# Backend тесты
cd backend && npm run test
```

## Лицензия

MIT

## Авторы

Создано с помощью AI ассистента.