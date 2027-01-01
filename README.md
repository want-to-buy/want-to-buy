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
- **Session** + **bcryptjs** — аутентификация
- **zod** — валидация входных данных
- **helmet**, **express-rate-limit**

## Архитектура и безопасность

- Единственный способ входа — серверная сессия. В БД хранится SHA-256 случайного токена.
  Срок действия составляет семь суток без продления. При смене роли сессии отзываются.
- Закрытые операции проверяют сессию и права в одной транзакции с действием.
- Владение ресурсом (объявления, уведомления) проверяется на сервере:
  изменить/удалить объявление может только его автор или ADMIN.
- `authorId` для объявлений и отзывов всегда берётся из проверенной сессии,
  а не из тела запроса, чтобы нельзя было создать запись «от чужого имени».
- Входные данные валидируются схемами `zod` (`server/src/validation.ts`).
- SPA и API работают на одном origin. Для изменений обязательны точный Origin и `X-WTB-CSRF: 1`.
  API отклоняет любой Authorization, включая сочетание с cookie.
- За 15 минут на адрес разрешено 20 попыток входа и регистрации вместе, 60 выходов и 10 массовых выходов.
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
npm run dev     # требует подготовленного изолированного профиля
npm run build   # сборка в server/dist (tsc)
```

## Локальная проверка Session

Нужен Node.js 22.22.2 или новее в пределах 22.x. В чистой копии без .env и без внешнего DATABASE_URL выполните из корня:

```powershell
npm.cmd ci
npm.cmd ci --prefix server
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd run test:e2e -- --retries=0
```

Playwright запускает preview на http://127.0.0.1:4173 и API на 127.0.0.2:3002 с отдельной временной SQLite.
Для ручной проверки UI используйте `npm.cmd run test:e2e -- --debug` и открытую тестом страницу.
Для серверных проверок в отдельном PowerShell без подключённой БД:

```powershell
cd server
.\node_modules\.bin\prisma.cmd generate
npm.cmd run build
$env:NODE_ENV='test'
node ci/session-sqlite.mjs
```

Тестовые процессы сами задают DATABASE_URL, PORT, WTB_AUTH_MODE=session,
WTB_SESSION_ORIGIN и WTB_SESSION_HTTP=loopback. HTTP разрешён только на loopback,
с отдельной cookie wtb_test_session. WTB_E2E=1 применяется только точкой входа Playwright.
В CI используется одноразовая PostgreSQL с ограниченной ролью. Запуск с произвольной
локальной БД не поддерживается.

## Будущий production-профиль

До приёмки HTTPS в №12.8.3 запуск production заблокирован в коде. Переменной для обхода нет.
Пример в server/.env.example предназначен для справки. Передавайте настройки через окружение процесса.

- Обязательны NODE_ENV=production, WTB_AUTH_MODE=session, WTB_SESSION_ORIGIN
  с каноническим HTTPS-доменом без пути, порта и завершающего слеша, WTB_TRUSTED_PROXY=127.0.0.1
  и DATABASE_URL для PostgreSQL с ограниченной ролью приложения. PORT по умолчанию 3001.
- Не задавайте WTB_E2E, WTB_SESSION_HTTP, ALLOWED_ORIGIN или ALLOWED_ORIGINS.
  JWT_SECRET больше не используется. После переключения потребуется повторный вход.
- Один Nginx завершает TLS и передаёт /api на 127.0.0.1. Проверяйте SNI и Host,
  отклоняйте чужие домены, не допускайте обхода прокси другими локальными процессами.
  Nginx должен перезаписать Host каноническим доменом, X-Forwarded-For значением
  `$remote_addr` без добавления цепочки и X-Forwarded-Proto значением https только на TLS.
  Не доверяйте входящему real_ip. Удаляйте Forwarded, X-Real-IP и прочие X-Forwarded-*.
  Сохраняйте исходные Origin, Authorization, Cookie и X-WTB-CSRF для проверки API.
- Cookie __Host-wtb_session имеет Secure, HttpOnly, SameSite=Lax и Path=/ без Domain.
  Проверьте её в браузере через настоящий HTTPS до разрешения запуска.
- Лимиты в памяти процесса используют IPv4 или IPv6 /64. Для нескольких процессов
  потребуется общий счётчик. Собирайте чистый dist, чтобы не оставлять старые модули.

## Структура

```
src/
  components/       # UI-компоненты
  context/          # AuthContext (Session + пользователь)
  hooks/            # кастомные хуки (a11y диалогов и т.д.)
  utils/storage.ts  # клиент для REST API бэкенда
  types.ts          # типы и константы домена
  App.tsx           # корневой компонент
  main.tsx          # точка входа
  index.css         # Tailwind + базовые стили
server/
  src/
    index.ts        # Express-приложение, все REST-роуты
    services/session.ts # транзакции сессий
    config.ts       # загрузка и валидация переменных окружения
    validation.ts   # zod-схемы запросов
    middleware/session.ts # HTTP, cookie, CSRF
    proxy.ts        # проверка заголовков прокси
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
- Проверка настоящего HTTPS через Nginx ожидает отдельной приёмки.

## План улучшений (история)

- [x] Инициализация репозитория и базовые конфиги
- [x] ESLint + Prettier
- [x] Vitest + React Testing Library
- [x] Husky + lint-staged + CI
- [x] Backend: Session-аутентификация, авторизация по владению, zod-валидация,
      CSRF, rate-limit, helmet, PostgreSQL
- [ ] Довести покрытие тестами модалок до порога из `vitest.config.ts`
- [x] Перейти на серверные сессии с HttpOnly cookie
