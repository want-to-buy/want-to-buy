# Хочу Купить — доска объявлений покупателей

SPA на React 18 + TypeScript + Vite 6 + Tailwind CSS 4. Позволяет публиковать
объявления о покупке товаров и услуг, фильтровать по категориям, искать по
тексту и отмечать найденное.

## Стек

- **React 18.3** + React DOM
- **TypeScript 5.7** (`strict: true`)
- **Vite 6** — сборка и dev-сервер
- **Tailwind CSS 4** — через `@tailwindcss/vite`
- **Framer Motion** — анимации карточек и модалок
- **Lucide React** — иконки
- **date-fns** — работа с датами
- **uuid** — генерация ID (в планах — замена на `crypto.randomUUID()`)

## Скрипты

```bash
npm run dev         # dev-сервер на http://localhost:3000
npm run build       # продакшен-сборка в dist/
npm run preview     # локальный предпросмотр dist/
npm run typecheck   # проверка типов (tsc --noEmit)
```

## Структура

```
src/
  components/       # UI-компоненты
  utils/            # утилиты (localStorage)
  types.ts          # типы и константы домена
  App.tsx           # корневой компонент
  main.tsx          # точка входа
  index.css         # Tailwind + базовые стили
```

## Данные

Хранятся в `localStorage` под ключом `want-to-buy-ads`. При первом запуске
подгружаются примеры объявлений.

## План улучшений

- [x] Инициализация репозитория и базовые конфиги
- [ ] Фикс кодировки `index.html` (mojibake в `<title>`)
- [ ] Обновление зависимостей и `vite.config` → `.ts`
- [ ] ESLint + Prettier
- [ ] Vitest + React Testing Library
- [ ] Husky + lint-staged + CI
- [ ] A11y модалок и рефакторинг (`useState` lazy init, safe `JSON.parse`, отказ от `uuid`)
