# Figurzilla

Frontend marketplace для коллекционных фигурок и товаров 3D-печати. Next.js 16 App Router, React, TypeScript strict, FSD, Material UI, TanStack Query, Zustand. Backend находится в другом репозитории.

Текущая версия в `package.json` — 1.29.0, готовится v1.30.0. Публикация тестового стенда и запуск с реальными пользователями имеют разные критерии. [Готовность к production](./docs/production-readiness.md).

## Быстрый старт

Node.js 26.13.0 LTS (26.x, см. `.nvmrc`), npm 11.20.0 или совместимая 11.x версия из engines.

```bash
nvm use
npm ci
npm run dev
```

Создайте `.env.local` по `.env.example` и задайте адреса совместимого API. Например:

```dotenv
CLIENT_API_BASE_URL=https://api.example.com
NEXT_PUBLIC_API_URL=https://api.example.com
API_BASE_URL=http://backend:8081
ALLOW_LOCAL_API_URL=false
```

Приложение: http://localhost:3000. Browser runtime URL возвращает `/api/config`, SSR может обращаться по отдельному внутреннему URL. Локальные API/MinIO в production-like сборке требуют явного opt-in. Подробности и Docker — [Deployment](./docs/deployment.md).

Локальный backend stack находится в родительской папке и запускается отдельно (`docker compose -f ../docker-compose.yml up -d`). Отдельный clone frontend его не содержит.

## Проверки

```bash
npm run lint
npm run typecheck
npm run architecture:check
```

Выбирать дополнительные проверки по риску: `npm run test:smoke` (запущенное приложение), `npm run test:e2e`, `npm run build`, `npm run test:standalone`. Real DEV — отдельный opt-in. Полный список и условия — [Testing](./docs/testing.md).

## Документация

- [Индекс документации](./docs/README.md)
- [Правила проекта](./AGENTS.md)
- [История релизов](./CHANGELOG.md)
