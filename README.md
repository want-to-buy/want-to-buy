# Хочу Купить — доска объявлений покупателей

SPA на React 18 + TypeScript + Vite 6 + Tailwind CSS 4, с бэкендом на
Express 5 + Prisma + PostgreSQL. Позволяет публиковать объявления о покупке
товаров и услуг, фильтровать по категориям, искать по тексту, отмечать
найденное, регистрироваться/входить, оставлять отзывы о контрагентах и
администрировать пользователей.

## Стек

**Фронтенд**

- **React 18.3** + React DOM
- **TypeScript 5.9** (`strict: true`)
- **Vite 6** — сборка и dev-сервер
- **Tailwind CSS 4** — через `@tailwindcss/vite`
- **Framer Motion** — анимации карточек и модалок
- **Lucide React** — иконки
- **date-fns** — работа с датами

**Бэкенд** (`server/`)

- **Express 5**
- **Prisma 6** + **PostgreSQL**
- **jsonwebtoken** + **bcryptjs** — аутентификация
- **zod** — валидация входных данных
- **helmet**, **express-rate-limit**, настраиваемый CORS allowlist

## Архитектура и безопасность

- Аутентификация — JWT (`Authorization: Bearer <token>`), подписывается
  секретом из `JWT_SECRET` (обязателен, без небезопасного дефолта).
- Все мутирующие и приватные эндпоинты защищены middleware `requireAuth`;
  админские — дополнительно `requireAdmin`.
- Владение ресурсом (объявления, уведомления) проверяется на сервере:
  изменить/удалить объявление может только его автор или ADMIN.
- `authorId` для объявлений и отзывов всегда берётся из проверенного токена,
  а не из тела запроса, чтобы нельзя было создать запись «от чужого имени».
- Входные данные валидируются схемами `zod` (`server/src/validation.ts`).
- CORS ограничен списком `ALLOWED_ORIGINS`.
- Rate-limit на `/api/auth/*` (20 запросов / 15 минут с одного IP).
- Глобальный обработчик ошибок (`server/src/index.ts`) приводит известные
  ошибки Prisma к корректным HTTP-кодам (404/409) и не раскрывает внутренние
  детали в ответе.

## Скрипты

Фронтенд (корень репозитория):

```bash
npm run dev           # dev-сервер на http://localhost:3000 (проксирует /api на :3001)
npm run build          # продакшен-сборка в dist/
npm run preview        # локальный предпросмотр dist/
npm run typecheck      # проверка типов (tsc --noEmit)
npm run lint            # ESLint
npm run format:check    # проверка форматирования Prettier
npm test                # Vitest
npm run test:e2e        # Playwright e2e
```

Бэкенд (`server/`):

```bash
npm run dev     # tsx watch src/index.ts, на http://localhost:3001
npm run build   # сборка в server/dist (tsc)
```

## Переменные окружения

Бэкенд (`server/.env`, см. `server/.env.example`):

| Переменная        | Назначение                                                                            |
| ----------------- | ------------------------------------------------------------------------------------- |
| `DATABASE_URL`    | Строка подключения к PostgreSQL                                                       |
| `JWT_SECRET`      | Секрет для подписи JWT, случайная строка ≥32 символов. Сервер не запустится без него. |
| `PORT`            | Порт API-сервера (по умолчанию 3001)                                                  |
| `ALLOWED_ORIGINS` | Список разрешённых CORS-origin через запятую                                          |

`.env` не коммитится (см. `.gitignore`); никогда не используйте значения из
`.env.example` в проде — сгенерируйте собственный `JWT_SECRET`, например:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
```

## Локальный запуск

1. Поднимите PostgreSQL (пример через Docker):
   ```bash
   docker run --name wtb-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 -d postgres:16
   ```
2. `server/.env` — скопируйте из `server/.env.example` и задайте `DATABASE_URL`/`JWT_SECRET`.
3. ```bash
   cd server
   npm install
   npx prisma migrate dev --name init
   npm run dev
   ```
4. В корне проекта:
   ```bash
   npm install
   npm run dev
   ```
5. Откройте `http://localhost:3000`.

Чтобы назначить администратора после регистрации:

```bash
cd server
npx tsx prisma/make-admin.ts user@example.com
```

## Деплой (чек-лист)

- [ ] Задать `JWT_SECRET` — уникальный случайный секрет для прод-окружения.
- [ ] Задать `DATABASE_URL` на управляемый PostgreSQL (не SQLite).
- [ ] Задать `ALLOWED_ORIGINS` на реальный домен фронтенда.
- [ ] Выполнить `npx prisma migrate deploy` при разворачивании новой версии.
- [ ] Собрать бэкенд (`npm run build` в `server/`) и запускать `node dist/index.js`,
      либо `tsx src/index.ts` за процесс-менеджером (pm2/systemd).
- [ ] Собрать фронтенд (`npm run build` в корне) и раздавать статику `dist/`
      через CDN/веб-сервер с HTTPS; проксировать `/api` на бэкенд-сервис.
- [ ] Убедиться, что весь трафик идёт по HTTPS (JWT в `localStorage` иначе
      передаётся по незащищённому каналу).
- [ ] Прогнать `npm run lint && npm run typecheck && npm test && npm run build`
      и аналогичный `npm run build` в `server/` перед релизом (см. `.github/workflows/ci.yml`).

## Структура

```
src/
  components/       # UI-компоненты
  context/          # AuthContext (JWT + пользователь)
  hooks/            # кастомные хуки (a11y диалогов и т.д.)
  utils/storage.ts  # клиент для REST API бэкенда
  types.ts          # типы и константы домена
  App.tsx           # корневой компонент
  main.tsx          # точка входа
  index.css         # Tailwind + базовые стили
server/
  src/
    index.ts        # Express-приложение, все REST-роуты
    auth.ts         # /api/auth/register, /api/auth/login
    config.ts       # загрузка и валидация переменных окружения
    validation.ts   # zod-схемы запросов
    middleware/auth.ts  # requireAuth, requireAdmin
  prisma/
    schema.prisma   # модель данных (PostgreSQL)
    seed.ts         # наполнение тестовыми объявлениями
    make-admin.ts   # назначение ADMIN по email
```

## Известные ограничения / технический долг

- `npm audit` в `server/` показывает 4 high-severity уязвимости в транзитивных
  dev-зависимостях пакета `prisma` CLI (`deepmerge-ts`, `effect` через
  `@prisma/config`). Они используются только инструментами `prisma generate` /
  `migrate` / `db push` при разработке и сборке, не попадают в рантайм
  собранного сервера (`@prisma/client`), поэтому не угрожают продакшен-процессу
  напрямую. Исправление требует мажорного обновления `prisma`/`@prisma/client`
  с 6.19 до 7.x (новый формат `prisma.config.ts`, возможные изменения API) —
  запланируйте это отдельной задачей и прогоните полный набор тестов после
  обновления.
- Порог покрытия тестами в `vitest.config.ts` (85%/80%) не достигается —
  часть модалок (`AdminModal`, `AuthModal`, `ProfileModal`,
  `NotificationsModal`, `StarRating`) не имеет юнит-тестов. `npm test`
  (без `--coverage`) проходит и используется в CI; `npm run test:coverage`
  сейчас красный независимо от последних изменений — стоит либо дописать
  тесты, либо скорректировать пороги.
- JWT хранится в `localStorage` (а не httpOnly cookie) — осознанный выбор
  для простоты SPA без отдельного backend-for-frontend; при повышенных
  требованиях к защите от XSS стоит пересмотреть на httpOnly cookie-сессии.

## План улучшений (история)

- [x] Инициализация репозитория и базовые конфиги
- [x] ESLint + Prettier
- [x] Vitest + React Testing Library
- [x] Husky + lint-staged + CI
- [x] Backend: JWT-аутентификация, авторизация по владению, zod-валидация,
      CORS allowlist, rate-limit, helmet, PostgreSQL
- [ ] Довести покрытие тестами модалок до порога из `vitest.config.ts`
- [ ] Рассмотреть httpOnly cookie вместо localStorage для JWT
