# AGENTS.md

Краткие правила для Codex и разработчиков frontend-проекта Figurzilla.

Подробности вынесены в:

- `docs/README.md` — индекс документации.

## Проект

Figurzilla — frontend marketplace-приложения для коллекционных фигурок и связанных товаров. Пользователь может быть покупателем и продавцом.

Репозиторий содержит только frontend. Backend разрабатывается отдельно, поэтому нельзя придумывать поля, endpoint behavior, статусы, query params или структуру БД без подтверждения в коде, документации или контракте.

## Стек

- Next.js App Router
- React
- TypeScript strict mode
- Material UI и кастомная MUI-тема
- TanStack Query
- Zustand
- React Hook Form
- Axios
- Playwright
- npm

## Структура

```txt
app/       Next.js routes, layouts, errors, metadata, route handlers
src/app/   internal app layer: providers, layouts, config, analytics
src/widgets/
src/features/
src/entities/
src/shared/
tests/
docs/
```

Корневой `app/` — файловая маршрутизация Next.js.  
`src/app/` — FSD app layer для инфраструктуры приложения.

## FSD

Направление зависимостей:

```txt
app -> widgets -> features -> entities -> shared
```

Правила:

- `shared` не импортирует верхние слои.
- `entities` импортируют только `shared`.
- `features` импортируют `entities` и `shared`.
- `widgets` импортируют `features`, `entities`, `shared`.
- `app` собирает все слои.
- Не импортировать верхний слой в нижний.
- Между слайсами использовать public API через `index.ts`, если он есть.
- Не делать cross-feature зависимости без сильной причины и существующего паттерна.
- После архитектурных изменений запускать `npm run architecture:check`.

## Импорты

Алиасы из `tsconfig.json`:

```json
{
  "@/shared/hooks": ["./src/shared/lib/hooks"],
  "@/shared/types": ["./src/shared/model"],
  "@/*": ["./src/*"]
}
```

Правила:

- Для импортов из `src/` предпочитать `@/...`.
- Не добавлять и не менять aliases без отдельного решения.
- Внутри одного слайса допустимы короткие относительные импорты.
- Не deep-import internal files из чужого слайса, если есть public API.

## API и состояние

- Axios clients находятся в `src/shared/api`.
- Использовать существующие `publicClient` и `authClient`.
- Не создавать второй HTTP client.
- Защищенные запросы должны идти через `authClient`.
- API-типы и query hooks держать рядом с доменной сущностью, если они доменные.
- Server state хранить в TanStack Query.
- Zustand использовать только для клиентского состояния, не дублировать query data.
- Ошибки API не проглатывать.
- Для API-зависимого UI обрабатывать loading, error, empty и success states.

Подробнее: `docs/api-and-auth.md`.

## Формы

- Для нетривиальных форм использовать React Hook Form.
- Form state и validation держать рядом со сценарием.
- Не придумывать backend validation rules.
- Не менять имена полей и payload shape без подтвержденного контракта.
- Submit должен учитывать loading/error states.

## UI

- Использовать Material UI и существующую тему.
- Не добавлять новый UI-kit, Tailwind, SCSS или CSS Modules без явной задачи.
- Сначала проверять `src/shared/ui`.
- `shared/ui` не должен содержать бизнес-логику и API-вызовы.
- Entity-specific UI держать в `entities`.
- Scenario-specific UI держать в `features`.
- Композицию страниц и крупных блоков держать в `widgets`.
- Самостоятельные интерактивные элементы должны иметь touch target не меньше
  `44×44 px`; inline-текстовые ссылки являются исключением.
- Icon-only actions должны иметь явное accessible name. Кастомные
  интерактивные элементы должны использовать нативную keyboard-семантику и
  видимый `focus-visible`, без вложенных кнопок.

## Команды

Доступные команды:

```bash
npm run dev
npm run build
npm run start
npm run lint
npm run typecheck
npm run architecture:check
npm run test:smoke
npm run test:e2e
npm run test:e2e:ui
```

Минимум для большинства code changes:

```bash
npm run lint
npm run typecheck
npm run architecture:check
```

Для user-facing изменений дополнительно рассмотреть:

```bash
npm run build
npm run test:smoke
npm run test:e2e
```

Подробнее: `docs/testing.md`.

## Нельзя

- Менять routing structure без явной задачи.
- Делать массовые рефакторы вне scope.
- Придумывать backend-контракты.
- Создавать новый HTTP client.
- Класть business logic в `shared/ui`.
- Дублировать server state в Zustand.
- Добавлять зависимости без согласования.
- Менять public API слайсов без необходимости.
- Оставлять API-зависимый UI без состояний загрузки/ошибки/пустого результата.
- Коммитить или пушить без прямой просьбы пользователя.

## Документация проекта

- Один источник истины для каждой области, см. `docs/README.md`. Обновлять существующий тематический документ вместе с изменением, не создавать отдельный постоянный отчёт после каждой задачи.
- Удалять устаревшие утверждения, а не дописывать рядом противоречия. Не дублировать историю Git в документации. Сохранять уникальные технические гарантии и доказательства с версией/ограничениями.
- Backend-требования, дефекты, предложения и неподтверждённые гарантии — единый `docs/backend-backlog.md`; frontend-задачи и долг — `docs/frontend-backlog.md`. Release gates — `docs/production-readiness.md`.
- Подтверждённые API/DTO/ограничения — `docs/backend-integration-contracts.md`; session/cache/recovery — `docs/api-and-auth.md`; сценарии — `docs/core-flows.md`. При изменении backend-версии актуализировать только затронутые контракты/статусы по доказательствам, не описывать предложения как реализованное поведение.
- При изменениях структуры/FSD, public API, imports/aliases, routing/layout, DTO/query keys/backend, auth/state, форм/validation/UI states, testing/CI, scripts/build/env/local setup обновлять соответствующие Architecture/API/Auth/Contracts/Core Flows/Testing/Deployment и при необходимости правила AGENTS.md. Локальные детали без изменения публичного поведения/правил в документацию не добавлять.
- Ссылаться на документ-владелец факта. В итоговом ответе указать, какие документы обновлены либо почему актуализация не понадобилась.

## Scope, проверки и завершение

- Перед реализацией определить scope и конечные критерии приёмки. Не расширять scope без необходимости и согласования.
- Выбирать проверки по сложности и риску. Не повторять успешно пройденные проверки, если соответствующий код и условия не изменились; не запускать полный regression suite после каждого локального исправления без обоснования.
- Различать подтверждённые дефекты, потенциальные риски и ограничения окружения. Проверять реальные сценарии и фактические результаты; похожего теста недостаточно для утверждения о закрытии дефекта.
- Не проводить бесконечные циклы самопроверок и ревью. Смежные проблемы переносить в соответствующий backlog, если они не препятствуют приёмке текущей задачи. Допускается обоснованная приёмка с известными ограничениями; явно обозначать непройденные/неподтверждённые условия.
- После выполнения согласованных критериев завершать задачу. Documentation-only: diff, внутренние ссылки (включая заголовки), сохранность требований, соответствие коду и scope; полный test suite, build, lint, typecheck и реальные интеграционные проверки не нужны, если код/конфиги не менялись.

## Definition of Done

- Diff ограничен задачей; FSD и TypeScript strict сохранены, backend-контракты подтверждены.
- API-зависимый UI обрабатывает loading/error/empty/success.
- Релевантные проверки выполнены либо объяснено, почему не нужны/не выполнены. Подтверждённые результаты, ограничения и смежные вопросы отражены явно.
- Изменённые файлы и решения кратко описаны. Документация актуализирована согласно затронутому поведению; несвязанных изменений нет.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
