# Testing

## C01-A — обращения и возврат чека

Адресные fixture-прогоны: `order-cases-model`, `order-cases`,
`order-payment-model`, `order-payment`, `customer-cancellation`,
`order-case-lifecycle`, `order-lifecycle`, ADMIN cases, private-data и
`orders.mobile`. Проверяются известные исторические чеки и причины по
событиям, повторные ID, изменившийся OPEN, отсутствие конфликтующего POST
и массового чтения историй, отказ контрольного GET и смена сессии.
CR-C01-01–04 проверяются предъявлением нового чека полной оплаты при двух
счетах в новой сессии, ошибками истории и реквизитов, конфликтом участников
в формах и информационных диалогах, известной более новой версией заказа,
а также неоднозначными ID и версиями исторических событий.

`npm run test:integration:real -- c01-a` — отдельная opt-in проверка
изолированного DEV v1.43 с синтетическим заказом и двумя ORDER-изображениями,
возвратом первого, принятием второго и запросом отмены. Использует существующие
проверки digest контейнера, участников и локального SMTP sink.
Для обычного продавца подтверждаются известные ограничения ADMIN
(404 агентского и 403 участнического маршрута) отдельно от успешного
чтения истории обеими сторонами заказа.

## F19 — жизненный цикл заказа

`order-lifecycle-model` проверяет согласованные нулевые суммы, покрытый
остаток, права участников, доказательства предоплаты и изоляцию обновления
остатков. `order-lifecycle`, `order-case-create` и `promo-cancellation`
проверяют серверный переход к сборке, бесплатные отмены, споры и запросы
без чека, групповую отмену и устаревшие действия при отмене брони.
Проверяются также конфликт отправки с неопределённой отменой, резерв
выполняющегося перехода и однократное обновление корзины и товара при
нескольких отменённых бронях в одном ответе.
Регрессию дополняют существующие сценарии платежей, доставки, ADMIN,
истории заказов и смены сессии.

QA-FINAL на изолированном DEV v1.43: проверить фактические переходы
при подтверждении брони, предоплаты, изменении доставки и разрешении
обращения; отмену, индивидуальный запрос и спор бесплатного заказа обеими
сторонами; решения ADMIN и восстановление остатков, включая группу F18.
Проверить scheduler с тестовыми бронями старше суток, одну из которых
защищает открытое обращение, и убедиться в обновлении статусов и остатков
у участников. Использовать контролируемое время или изолированные данные.
21.12.2026 DEV не был запущен (localhost:8081 отказал в соединении,
из локальных контейнеров работали PostgreSQL и MinIO).

## F18 — групповая отмена промокода

`promo-cancellation-model` проверяет UUID, стороны, статусы, финансовые
ограничения, сверку всех ожидаемых строк и форму POST. `promo-cancellation`
проверяет согласие, отказ, изменение группы, индивидуальный запрос, потерю
ответа, частичный результат и desktop/mobile для покупателя и продавца.
`qa-final-b2.spec.ts` на изолированном DEV v1.43 проверяет групповую отмену,
индивидуальный запрос BOOKED и решение ADMIN, конкурентные запросы, остатки
всех затронутых товаров и сохранение несвязанных заказов. Для Launch Readiness
Review остаётся проверка rollback после внутренней записи backend. Реальную
потерю ответа после записи в QA-FINAL-B2 воспроизвести не удалось. Восстановление
неизвестного результата проверяется отдельно на фикстурах.

## F17 — скидки в заказах

`order-promotion-model` проверяет доли скидки, точность денежных строк,
неполные снимки, расчёт оплаты и приватное чтение с заменой аккаунта.
`order-promotion` проверяет покупателей, продавцов и ADMIN при 1280 и 393 px,
исторические снимки без запроса промокода, старые заказы, доставку и
подтверждение оплаты. `session-cross-tab` задерживает ответ со скидкой
до смены аккаунта.

QA-FINAL-B2 подтверждает snapshot в GET покупателя, продавца и ADMIN на DEV
v1.43, включая сохранение скидки после отключения и удаления промокода,
desktop/mobile, доставку и подтверждение синтетической оплаты.

## QA-07 — refresh в E2E и streaming SSR

Сценарии F05/F06/F08 с ответом 401 на запись используют `createRefreshSession`
из `tests/e2e/helpers/caseRefresh.ts`. Фикстура устанавливает access token,
refresh token и время создания до первой загрузки защищённого интерфейса.
Refresh возвращает новый JWT того же владельца. Тесты сверяют токены,
поколение сессии, сохранение открытой формы и число запросов после refresh
и reconnect. Число повторных записей должно оставаться нулевым.

Два мобильных сценария `mobile-rendering.mobile.spec.ts` при streaming SSR
ожидают ровно одну видимую карточку `product-details`. До завершения stream
допускается скрытая копия в DOM. Проверки идентичности галереи, адаптивности
и взаимодействий выполняются после её появления. Для проверки устойчивости
этих двух сценариев использовать пять последовательных прогонов без retries.
Сценарий сверки отмены F06 перед Escape ожидает доступность кнопки закрытия:
пока операция сверки выполняется, закрытие диалога заблокировано.
Сценарии checkout после повторного входа и смены владельца JWT при reload
ожидают ответ профиля с идентификатором текущего покупателя и соответствующим
access token перед проверками журнала заказа и элементов формы.

## QA-05 — состояния изображений

`product-detail-access.spec.ts` проверяет отложенный первый ответ и reload,
focus refetch публичного API-варианта с последующим отказом доступа, приостановку
перепроверки до reconnect, устойчивый прямой публичный источник, ошибки
транспорта и декодирования, переключение
полноэкранного изображения с проверкой его фактического размера и отзыв Blob URL.
Сценарии загрузки, перепроверки и переключения выполняются при 1280 и 393 px.
Отдельный сценарий задерживает оригинал и меняет аккаунт в соседней вкладке,
проверяя отзыв всех ранее созданных URL и отсутствие поздней публикации.
Смена сессии и защищённые варианты также охвачены существующими проверками
этого spec и `session-cross-tab.spec.ts`. Адресная регрессия на standalone включает
также `core-images`, `image-identity`, `image-sizing` и `order-images`.

`product-detail-access.spec.ts` также проверяет skeleton в checkout до ответа
API thumbnail. Реальная приёмка QA-FINAL-B1 выполняется отдельно на изолированном
v1.43 через `npm run test:integration:real -- qa-final-b1 --grep "real product ownership"`.
Сценарий записывает обезличенный manifest своих товаров, изображений, HTTP-ответов
и независимых результатов. Для проверки несовершеннолетнего используется отдельный
сценарий с `--grep "registered minor"` и временными `B1_MINOR_LOGIN`,
`B1_MINOR_PASSWORD`, `B1_MINOR_ID` подтверждённого локального аккаунта.
Дополнительные сценарии `foreign image upload` и `real image transport failure`
принимают `B1_PRODUCT_ID` ранее созданного маркированного товара совершеннолетнего
пользователя; перед действиями проверяется владелец. Сетевой сбой моделируется
CDP без подмены HTTP-ответов.
Сценарий `ADMIN cannot use bot editor` принимает `B1_OWNER_PRODUCT_ID` ранее
созданного обычного товара маркированной фикстуры продавца.
Refresh CORS проверяется без создания заказов через `browser-cors --grep "refresh CORS"`.

QA-FINAL-B1 принята со статусом ACCEPTED WITH LIMITATIONS: QA-03 и QA-05
подтверждены на реальном backend v1.43. Для Launch Readiness Review остаются
две проверки F12-R:

- BLOCKED — проверить доступ к товару 18+ и всем вариантам его изображений
  у ADMIN с подтверждённым совершеннолетием. На DEV возраст ADMIN не подтверждён.
- NOT RUN — проверить отказ в выдаче ранее закэшированного изображения из
  legacy `product-bucket` после перевода товара в 18+. Текущий proxy блокирует
  старые URL до чтения кэша, а проверка уже прогретого legacy-кэша не выполнена.

## F14 — административные промокоды

`tests/e2e/admin-promo-codes-model.spec.ts` проверяет денежные строки, код и МСК.
`tests/e2e/admin-promo-codes.spec.ts` проверяет интерфейс с фикстурами, включая
запоздалый ответ фильтра, истечение срока, неизвестный результат записи и
изоляцию сессий. Реальный CRUD проверяется отдельно на локальном Java API
временными маркированными кодами с удалением через API. Удаление логическое,
поэтому код для каждого прогона должен быть уникальным.

## Восстановление обращений F08-B

`order-case-create-model`, `admin-order-cases-model` и `order-case-transport` проверяют ID,
принадлежность, несколько кандидатов, исчезновение записи, авторство, версии и отказы
по маршрутам. Браузерные тесты `admin-order-cases` проверяют прямой submit и сохраняют
счётчики POST/PUT при повторном чтении. В `order-case-lifecycle` покупатель создаёт
обращение, ADMIN принимает решение в отдельном контексте браузера, затем покупатель
читает исход. Все шесть сочетаний вида и решения используют общую локальную фикстуру заказа.

## Контракты и предъявление оплаты F05-A/B

`npm run test:e2e -- order-payments-api-model refresh-queue-model` проверяет шесть
маршрутов на фикстурах, тела POST, версию 0, некорректные параметры, ID в ответе
и конфликт 409. Сырые тела ответов проходят через Axios, включая дроби,
округляющиеся до целого, и структурированные ошибки. Проверяются лишние поля approve
при передаче через переменную. После общего refresh тест считает фактические вызовы транспорта.
Модельные проверки охватывают роли и статусы, ограничения расчёта, смешанную историю
F03/F05 и точность денег в движках с поддержкой и без поддержки исходной лексемы JSON.

## Условия доставки F03

Запуск профильных проверок: `npm run test:e2e -- order-delivery-terms`.
Модельные тесты проверяют статусы, точность истории и сведения об OPEN в кэше ADMIN.
Браузерные фикстуры проверяют количество PUT при фоновом обновлении, конфликте двух вкладок,
потере ответа и повторном открытии деталей, а также оба ролевых маршрута, серверный расчёт и мобильный экран.
Регрессии включают переход ADMIN → «Покупки» во время загрузки и после ошибки расчёта,
конкурирующие GET истории, отсутствующий agentId, прямой submit, смену суммы во время upload
и время хранения защищённых и завершённых попыток.

## MUI: SSR и hydration

`mui-ssr.spec.ts` проверяет `/about` при ширине 1280 и 393 px:
CSS Emotion присутствует в server HTML и `<head>`, используется `@layer mui`,
стили шапки и шрифт сохраняются после hydration и клиентского перехода на `/contacts` без ошибок React;
после перехода на страницу входа проверяется ввод в форму.
До hydration используется отдельный browser context с отключённым JavaScript.
При обновлении `@mui/material-nextjs` запускать этот тест на production build;
диалоги, меню и уведомления дополнительно покрыты существующими E2E.
Для Next.js 16 провайдер импортируется из `v16-appRouter`.

## Обслуживание зависимостей

`.github/dependabot.yml` обслуживает default branch `master`. Проверка версий
запускается первого числа каждого месяца в 09:00 Europe/Moscow. Для npm
открывается до двух плановых PR, для GitHub Actions и Docker — до одного
на экосистему. Для плановых npm-обновлений cooldown
составляет 3 дня для patch, 7 для minor и по умолчанию, 30 для major.
Patch/minor npm объединяются отдельно для production и development; более
приоритетные группы связывают `next` с `eslint-config-next` и React/React DOM
с их типами независимо от dependency-type. Major остаются отдельными PR для
ручной оценки. Группировка не гарантирует одинаковых версий: при review
проверять совместимость Next/ESLint и React/типов, включая закрепления в
`overrides` (`@types/react`, `@types/react-dom`, `postcss`, `sharp`). Не снимать
overrides автоматически. `@playwright/test` обновляется с dev-группой; версии
транзитивных `playwright`/`playwright-core` и устанавливаемого CI Chromium
нужно проверять вместе. Плановые обновления прямых пакетов могут менять
транзитивные зависимости lockfile; security fixes могут затрагивать и их.

Security updates запускаются по alerts независимо от расписания и cooldown.
Они не входят в version-группы. Общий ignore для major отсутствует. В GitHub **Settings →
Advanced Security** (раздел Security and quality) проверить **Dependency graph**,
**Dependabot alerts** и **Dependabot security updates** — включены;
**Grouped security updates** — выключены, если нужны отдельные security PR.
Эти настройки не включаются YAML-файлом. Security PR имеют отдельный лимит
GitHub (10), не расходующий лимит плановых обновлений. Auto-merge не включать;
автоматический rebase Dependabot отключён.

Docker updates должны сохранять digest pinning и согласованность обеих стадий
`node:26.13.0-alpine@sha256:…`; смену major Node оценивать вместе с `engines`,
`@types/node` и CI `node-version`. Версия самого приложения не повышается
Dependabot; release version меняется отдельно.

Все PR проходят существующий `Frontend CI` по `pull_request`: `npm ci`,
`npm audit --omit=dev --audit-level=high`, typecheck, lint, architecture check,
build, Docker build и standalone smoke/E2E в четырёх shards.
Оба jobs устанавливают Node из `.nvmrc`: standalone собирается и запускается на
одной версии Node. После Docker build выполняется `npm run test:docker -- <image>`:
проверяются пользователь `node`, версия Node/npm, `libatomic`, загрузка sharp,
оптимизация изображения через Next Image, CSS в SSR и существующий HTTP smoke.
Контейнер создаётся на случайном локальном порту и удаляется после проверки.
Итоговый check —
`Typecheck, lint, build`; его следует требовать правилами защиты `master`.
Дополнительные tokens/permissions не нужны. Проверять diff manifest/lockfile,
peer dependencies и результаты CI перед ручным merge; audit не ослаблять.

Справка GitHub: [параметры конфигурации](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference),
[security updates](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/configure-security-updates).

## Backend integration: этап 12 — реальный DEV

**Frontend-приёмка этапов 1–12 — PASS; P2-1 и P2-2 — PASS. BE-12-01 и BE-12-02 — OPEN; полная серверная приёмка и production readiness не подтверждены.**

Прогоны выполнены 22.10.2026; документальное завершение и итоговая сверка —
27.10.2026. После заключительного VP исправлены два P2; новые прогоны и
ограничения исходного harness описаны в разделе 8 отчёта этапа 12.

Фактические результаты, матрица требований, ID fixtures и ограничения —
[отчёт этапа 12](./backend-plan/stage12-results.md). Набор `tests/real` отделён
от `tests/e2e`; основной Playwright config его не запускает. Он пишет в DEV,
использует настоящие login/API/browser requests, не регистрирует API routes,
HAR, mock responses или SSR fixtures. После P2-2 внешняя Метрика блокируется
CDP Network.setBlockedURLs до goto каждой Page, включая ADMIN. context/page.route
не используются: даже route только для Метрики включал автоматический 204 для
preflight. Исторические browser PASS до P2-2 не подтверждают реальный CORS;
перепроверка без interception — в [протоколе P2-2](./backend-plan/stage12-p2-network.md).
Trace/video/screenshots отключены,
чтобы не сохранять credentials и доказательства. Обезличенные статусы/ID
пишутся в `.cache/backend-stage12/manifests/`; отдельные manifests сохраняются
и при перезапуске worker после failure.

Перед запуском необходимы существующий DEV backend, локальные учётные записи
`ADMIN_LOGIN/PASSWORD`, `CODEX_TEST_BUYER_LOGIN/PASSWORD` (продавец ID 18),
`CODEX_TEST_SELLER_LOGIN/PASSWORD` (покупатель ID 14), боты 2/3 и категория 132.
Они берутся из `.env.local`; значения не печатаются. Guard проверяет локальные
DB/S3, SMTP host/port и приветствие локального sink до создания fixtures.

Подготовка SMTP существующего стенда (не создаёт отдельные volumes/сервисы):

Основной Compose находится вне frontend-репозитория, в родительской папке
`3D_print_market`. Во frontend хранится только тестовый overlay
`docker-compose.integration.yml`; команды ниже выполняются из корня frontend.
Пути volumes и основной `.env` разрешаются относительно первого Compose-файла.

```powershell
node scripts/dev-smtp-sink.mjs
# В другом терминале; использовать Compose, из которого действительно запущен DEV:
docker compose -f ../docker-compose.yml -f docker-compose.integration.yml up -d --no-deps backend
```

Sink принимает письма локально, ничего не пересылает и сохраняет только счётчики.
Нельзя восстанавливать внешний SMTP посреди прогона. Для production standalone
задать при build и start `CLIENT_API_BASE_URL=http://localhost:8081`,
`API_BASE_URL=http://localhost:8081`, `ALLOW_LOCAL_API_URL=true`; запускать
`npm run build`, затем `npm run start:standalone` с HOSTNAME=localhost/PORT=3000.
Origin — строго `http://localhost:3000` из-за backend CORS.

```powershell
$env:FIGURZILLA_DEV_INTEGRATION="true"
npm run test:integration:real
```

Набор подтверждает записи последующим чтением, не сбрасывает БД, не удаляет
чужие записи и не повторяет mutation автоматически. Создаёт маркированные
товары/заказы/обращения/синтетические изображения; розыгрыши после проверок
отключаются. Fixtures заказов/обращений остаются для аудита. Повторный запуск
создаёт новый набор, поэтому выполняется осознанно. Реальный backend-дефект
остаётся FAIL, а не превращается в skip/expected failure.

Общие fixtures обращений и запреты старых mutation/DELETE ORDER находятся
в `tests/e2e/helpers/backendContracts.ts`. Session navigation probe различает
prefetched RSC и реальную навигацию. Наблюдение устанавливается до hydration,
когда Next.js 16 ещё не скопировал методы `useRouter`. Положительный контроль
подтверждает `router.replace` и удержанный RSC, включая переиспользованный prefetch.
Mobile Reset закрывает фильтр; тест проверяет пустые значения после повторного
открытия. `order-missing-category` воспроизводит реальный snapshot с
categories=null на desktop/mobile; `local-images-config-model` проверяет opt-in
production MinIO вместе с фактическим standalone browser-показом в real-наборе.
Сценарии mobile categories ожидают hydration React-обработчика перед открытием
диалога; до hydration нативная ссылка штатно ведёт в каталог. Modified click
продолжает проверять fallback в новой вкладке.

Исходные итоги DEV 22.10.2026: **32 PASS / 1 FAIL** в real-прогоне (114.862 s),
**1085 PASS** в полном desktop/mobile regression (862.972 s), 15 HTTP smoke PASS;
skip/flaky/retries отсутствуют. Красный CORS preflight не скрыт expected failure.
Приватные query в backend HTTP-логах выявлены отдельным read-only аудитом.
Наборы запускать последовательно: при параллельной нагрузке наблюдались три
таймаута real browser UI, отдельно они прошли без изменений timeout/assertions.
История прогонов и self-review приведены в отчёте этапа 12.

Решением владельца проекта CORS refresh (FAIL) и backend-логирование приватных
query (FAIL read-only аудита) отложены и переданы на сторону backend. Прямой
API refresh работает; реальный browser `401 → refresh → retry` с сохранением
ввода остаётся BLOCKED, успешное recovery с вводом подтверждено MOCK ONLY.
Real-команда сохраняет неуспешный exit из-за CORS; accepted limitation не меняет
его на PASS/skip/expected failure. Воспроизведение и проверки после исправлений
зафиксированы в [BACKEND_REQUIRED_FIXES.md](./backend-plan/BACKEND_REQUIRED_FIXES.md).
Дополнительная диагностика 27.10.2026 в Chromium без API mocks подтвердила
штатный 401 → OPTIONS refresh 403 → logout: это BACKEND CORS BUG v1.36,
влияющий на реальный frontend. Same-origin контроль из страницы Swagger прошёл
без preflight; он не доказывает browser recovery. Next.js proxy и серверного
refresh нет. Эта диагностика не меняет результаты завершённых наборов.
Заключительный адресный VP Astra подтвердил frontend этапов 1–12 и P2-1/P2-2
(PASS); новых findings P0–P3 нет. Результат передан владельцем 29.10.2026 и
зафиксирован в разделе 9 отчёта. Backend FAIL/BLOCKED и отсутствие подтверждения
production readiness сохраняются. Новые прогоны при Git-оформлении не выполнялись.
Повтор 27.10.2026 на свежем production
standalone без interception: **36 PASS / 1 FAIL** из 37 real-сценариев (прежние
33 + новые 4), 50 PASS смежных UI-регрессий и 1 PASS mobile overlay/Reset,
15 PASS smoke. Build/lint/typecheck/architecture прошли. Успешный browser refresh
остаётся BLOCKED; 1085 PASS mock/model не объявляются повтором текущей сборки.
Регрессии уведомлений проверяют hit-testing, keyboard/focus и возврат после Reset
на desktop и 393×400; [протокол P2-1](./backend-plan/stage12-p2-notifications.md).

## Повторный VP этапов 8–11: F1 — ADMIN → витрина → ADMIN

`admin-storefront-navigation.spec.ts` проходит три пути Astra через настоящие ссылки
«В личный кабинет» → логотип витрины → «Профиль» → «Администрирование» и меню формы:
unknown PUT настроек, unknown POST отключённого GIVEAWAY, unknown PUT преобразования.
Проверяются прежний document, сохранённые поля и enabled=false, guard после возврата,
точные POST/PUT, доступный GET recovery и успешная независимая запись. Дополнительно
проверяются accepted POST/ошибка GET, отзыв/возврат роли и logout/login другого ADMIN
в том же документе с очисткой старого draft/guard.

Два production-сценария используют исполняемый stub загружаемого tag.js:
callbacks Next Script onLoad/onReady вызывают init, cleanup — destruct до ADMIN.
MutationObserver фиксировал бы приватный DOM при работающем счётчике. Удерживаемый
tag.js освобождается уже в ADMIN: поздний callback не вызывает init; возврат на
витрину запускает счётчик снова. Assertions прежних тестов не меняются.

```bash
npx playwright test admin-storefront-navigation.spec.ts --project=chromium --workers=4 --retries=0 --repeat-each=5
```

Итоговые проверки 21.10.2026 на свежем production standalone
`K4Jc4ODP3qSiExytlg_ld`:

- **40 passed**, 89,58 с: 8 новых сценариев × 5, включая 15 воспроизведений Astra;
  workers=4, retries=0, без failed/flaky/skipped/errors (`target-repeat.json`).
- Связанный Chromium-набор: **229 passed / 1 failed**, 237,86 с (`related.json`).
  Прошли прежние F1, ADMIN lifecycle/доступ, auth/private scope и F2. Единственный сбой —
  `giveaway.spec.ts:64`: ожидание ссылки участия после startAt при paused clock;
  в UI остался pending refetch. Изолированно без изменений теста — **12 passed**, 21,19 с
  (`giveaway-diagnostic.json`). На отдельном standalone чистого HEAD `68cbe5a` —
  **24 passed**, 48,3 с (`baseline-giveaway.json`); копия теста имела только afterEach
  для диагностики после failure, assertions не менялись. Связь единичного сбоя с F1
  не установлена; он не объявлен исправленным и не исключён из результата набора.
- Mobile с настроенным SSR fixture: **14 passed / 1 failed**, 35,69 с
  (`mobile-final.json`). `mobile-rendering.mobile.spec.ts:1260` ожидает поля цены
  после закрытия overlay при Reset. Тот же сбой воспроизведён на чистом HEAD
  (`baseline-mobile.json`), поэтому существующий тест/каталог здесь не меняются.
- **15 HTTP smoke passed**, 7,18 с. Lint (включая новый spec), typecheck,
  architecture:check, build, self-review и diff-check успешны.

Отчёты — `.cache/admin-storefront-f1/`. В первом мобильном запуске без env SSR fixture
сработали три прежних conditional skip; повтор с fixture выполнил все 15 тестов.
При разработке исправлены потеря init при auth remount во время загрузки tag.js
и неверное предположение нового теста о post-login URL. Временный baseline checkout
и диагностическая копия spec удалены. Production POST/PUT/recovery, существующие
assertions, timeout, retries и parallelism не изменены. Общий набор пока не зелёный;
эти два смежных сбоя остаются явно отмеченными для отдельной проверки.

## VP этапов 8–11: F1 — навигация и guard

`admin-giveaway-navigation.spec.ts` проходит штатные ссылки истории, sidebar и
списка товаров после unknown PUT настроек, unknown POST создания и unknown PUT
преобразования. Проверяются прежний документ, сохранённый draft, disabled submit,
точное число записей и recovery только чтением. Независимый товар/PUT остаётся
доступен; совпадение названия не снимает guard создания. Дополнительный сценарий
проверяет переходы к ботам, вкладки и ссылки возврата в том же документе.
Ограничения памяти при полной навигации описаны в [architecture.md](./architecture.md).

```bash
npx playwright test admin-giveaway-navigation.spec.ts --project=chromium --repeat-each=5 --workers=4 --retries=0
```

21.10.2026: свежий production standalone `orwr36EM6Yw6SF4wUh6_g`; итоговые
**20 passed** (4 сценария × 5, 35,52 с), workers=4/retries=0. Связанный набор
admin/giveaway/catalog/private-data — **255 passed**, 198,68 с; HTTP smoke —
**15 passed**, 6,78 с. Lint (включая новые specs), typecheck, architecture:check,
build и self-review успешны. Отчёты — `.cache/vp8-11-fixes/f1-repeat-final.json`
и `related.json`. Failed/flaky/skipped/errors отсутствуют в итоговых прогонах.
Первый новый locator выбирал другой товар из сортированного списка; теперь проверяет
конкретную ссылку #101. В новом fixture контрольного GET задан плановый статус
преобразованного товара. Assertions существующих тестов не менялись.

## Backend integration: этап 11

`admin.spec.ts`/`admin-extended.spec.ts` расширены преобразованием через точный прежний
административный PUT: сохраняются товарные поля, used, категории и image IDs,
count/prepaymentAmount опускаются по B3. Повторное открытие и preview GIVEAWAY используют
admin GET, без публичного `/product/{id}`. Проверяются AWAITING_GIVEAWAY, подписи,
safe returnTo, отсутствие продления/восстановления, запрет USER/чужого владельца,
неполных связей и неподдерживаемого типа; N1 overlap отделён от общего 400.

`admin-giveaway-conversion.spec.ts` проверяет оба направления между редакторами в одном
QueryClient с ненулевым default staleTime (включая первое преобразование и уже GIVEAWAY).
Изменение несвязанного поля не возвращает прежние настройки/связи. Dirty-ввод сохраняется,
изменённый baseline требует явного подтверждения перечитывания. Покрыты lost response
с применением/без применения, принятый PUT с ошибкой GET, pending/remount, смена владельца,
отзыв ADMIN во время preflight, истечение endAt, поздний старый preview GET,
исключение конкурирующего status action, memory-only draft и 320/393 px.

`admin-giveaway-conversion-model.spec.ts` вызывает настоящие hooks и общий протокол
синхронизации с staleTime=10 минут. Проверяются точный auth transport и union,
count=0 против null для внешнего товара, отсутствие смешивания admin snapshots,
отмена старого GET, адресный refetch активных relations/detail/history/list владельца,
invalidation неактивных страниц, очистка public product detail и каталог только при
преобразовании. Чужие боты/scope/товары/metadata не затрагиваются. Покрыты unknown/408,
ошибки control/sync, подтверждение записи до sync, сохранение guard после remount,
блокировка обоих редакторов и status action, поздний результат после teardown scope.
Сверка unknown учитывает только отправленный optional used; отдельные assertions
проверяют явно переданные true/false. Подтверждённая сервером валюта CREATE проходит
сквозной сценарий редакторов без расширения seller-модели.

В общем admin fixture принятый PUT теперь обновляет categoryIds/imageIds для последующего
контрольного чтения; прежние assertions загрузки/удаления фото сохранены. Повторное
восстановление публикации проверяет только отдельный status PUT после фактического
завершения первой операции, без повторного сохранения товара. Прежние проверки
этапов 1/9 обновлены под явно введённый union и активный refetch admin relations,
добавлены положительные assertions нового поведения.

```bash
npx playwright test admin-giveaway-conversion --project=chromium --workers=4 --retries=0
npx playwright test admin-giveaway-conversion.spec.ts --grep "both editors|lost conversion|accepted conversion|pending PUT|pending regular|preflight|late old|revoked ADMIN" --repeat-each=3 --project=chromium --workers=4 --retries=0
```

Все browser-проверки выполняются на свежем production standalone; записи подменены.
Независимый VP этапов 8–11 и итоговый этап 12 остаются отдельной работой.

Итоговый локальный VP 20.10.2026, production build `Jpv7dHu17RYAcEIG0xR-n`:

- **251 passed**, 466,18 с: 39 новых (20 browser, 19 model/query) и 212 регрессий.
  Включены admin/admin-extended/admin-session-model, giveaway/model,
  admin-giveaway/model/create/model/conversion/model, backend-integration-contract-model,
  product-form-mapping, editor-boundaries-model, private-data-model, core-images,
  user-products-stock и catalog-filter-empty.
- **30 recovery repeats passed**, 89,08 с: 10 асинхронных сценариев × 3.
- **9 external editor repeats passed**, 27,94 с: связи/null/zero, PRODUCT upload,
  частичное восстановление статуса × 3.
- **12 mobile-chromium passed**, 38,13 с; **15 HTTP smoke passed**, 7,48 с.
- Lint (включая изменённые specs/helpers), typecheck, architecture:check,
  production build и diff-check успешны.

Финальные browser/model/repeat-прогоны: workers=4, retries=0; mobile сохраняет
существующий fullyParallel=false и использует два worker для двух файлов.
Нет failed/flaky/skipped и глобальных ошибок. Отчёты: `.cache/stage11/complete-verified.json`,
`recovery-repeat-final.json`, `external-editor-repeat-final.json`, `mobile-final.json`.
Прерванный перезапуск без итогового отчёта в результат не включён.

При разработке исправлены неполное применение связей в прежнем fixture и преждевременное
предупреждение о частичном восстановлении до завершения запроса. В новом тесте pending
status используется includeHidden для фоновых кнопок под MUI Dialog: native disabled
assertions сохранены. В прогоне из 250 тестов было 249 passed / 1 failed по этому locator;
после исправления весь итоговый набор и повторы прошли. Полные переходы между редакторами
явно подтверждают перечитывание dirty-формы. Timeout/retries/skips, отключение параллельности
и произвольные задержки не добавлялись; существующие assertions не ослаблялись.

## Backend integration: этап 10

`admin-giveaway-create.spec.ts` проверяет полный сценарий ADMIN создания собственного
приза по B3 без seller prerequisites: точный вложенный payload, история с success receipt,
публичная страница и возврат в заранее открытый список владельца. Покрыты запрет USER,
валидация, optional категории/фото, выбор валюты, PRODUCT upload error/retry,
N1 overlap против общего 400, double submit, принятый POST с ошибкой контрольного GET,
unknown с применением/без применения, совпадающее название в истории, пересоздание
формы/отзыв роли во время POST и upload, повтор только GET, dirty-navigation и memory-only
draft, 320/393 px, создание отключённой записи и истечение endAt во время preflight.
Отдельный seller-сценарий восстанавливает старый draft с GIVEAWAY: форма оставляет
обычную продажу и отправляет PURCHASABLE без вложенного giveaway.
История этапа 9 теперь проверяет ссылку создания, вместо прежнего отсутствия этой функции.

`admin-giveaway-create-model.spec.ts` проверяет B3 mapper и отдельный auth POST без
предположения о success body, настоящий creation hook и общий протокол синхронизации.
Кэши со staleTime=10 минут включают общий query шапки/списка, активные/неактивные варианты
размеров/фильтров/сортировки, все страницы истории, public active и несвязанные scope/ботов.
Проверяются точные чтения/invalidation, отмена позднего старого чтения, guard при
ошибке обновления владельца, HTTP 408, сохранение unknown/accepted после remount,
запрет записи USER и поздних результатов после scope teardown, File/upload retry в памяти.

```bash
npx playwright test admin-giveaway-create --project=chromium --workers=4 --retries=0
npx playwright test admin-giveaway-create.spec.ts --grep "accepted POST|unknown POST|pending POST|pending PRODUCT|fresh ADMIN|end passing" --repeat-each=3 --project=chromium --workers=4 --retries=0
```

Браузерные проверки выполняются на свежем production standalone; все изменяющие
операции подменены. Регрессии включают публичные розыгрыши и настройки этапа 9,
seller mapping/draft и мобильное создание обычного товара. Сквозной browser-переход
между витриной и admin сохраняет существующую полную навигацию ради изоляции аналитики;
синхронизация кэшей в одном QueryClient дополнительно доказывается model/query-тестами.

Итоговый локальный VP 20.10.2026, production build `wM0UCUtO2T9pKSZRVAuCI`:

- **32 новых теста passed** (16 browser, 16 model/query), 59,93 с.
- **132 связанные регрессии passed**, 138,51 с: admin-giveaway/model, giveaway/model,
  admin, backend-integration-contract-model, product-form-mapping,
  editor-boundaries-model, private-data-model, core-images, user-products-stock,
  catalog-filter-empty.
- **12 mobile-chromium passed**, 22,76 с: create-product и product-publication.
- **21 recovery repeat passed** (7 сценариев × 3), 35,0 с.
- **15 HTTP smoke passed**; lint (включая изменённые specs/helpers), typecheck,
  architecture:check, production build и diff-check успешны.

В связанном `core-images.spec.ts` обнаружена гонка: ссылка товаров нажималась до
завершения перехода на `/dashboard`, оставляя тест на обзоре. Первичный общий прогон:
131 passed / 1 failed; изолированный повтор: 2 passed / 3 failed. Trace подтвердил
незавершённую навигацию. Добавлены locator/URL assertions готового обзора перед обратным
переходом; проверки списка, счётчиков и кэша сохранены. После исправления **10/10 passed**
(29,90 с), затем весь указанный набор из 132 тестов прошёл. Production-код из-за этого
сбоя не менялся; timeout/retries/skips и произвольные задержки не добавлялись.

Во всех финальных browser/model/repeat-прогонах workers=4, retries=0, нет
failed/flaky/skipped и глобальных ошибок. Отчёты: `.cache/stage10/new-complete-final.json`,
`regressions-final.json`, `mobile-final.json`, `recovery-repeat-final.json`,
`core-images-repeat-fixed.json`. Независимый VP остаётся отдельной проверкой.

## Backend integration: этап 9

`admin-giveaway.spec.ts` проверяет ADMIN-only историю/детали, 50 записей и пустую
следующую страницу без total, раздельные status/enabled, непосредственное тело PUT
из семи полей без изменения товара, выключение/включение и timezone round-trip.
Покрыты неверные даты/Telegram/тексты/winnersCount, истёкший endAt при включении
и отключении, переход времени во время preflight, N1 overlap против общего 400,
ошибки истории/контрольного GET/списка владельцев, pending/unknown/accepted PUT,
HTTP 408 как неопределённый результат, повтор только GET,
сохранение черновика при отзыве роли, поздний GET, конкурирующий baseline,
dirty-navigation и mobile overflow. Обычные editor/status actions для GIVEAWAY
не обращаются к публичному /product/{id} и не продлевают/восстанавливают товар.

`admin-giveaway-model.spec.ts` вызывает настоящий operation hook и QueryClient,
проверяет mapper/валидацию и транспорт. Заранее заполненные кэши со staleTime=10 мин
доказывают адресный refetch активных и invalidation неактивных запросов: все страницы
истории текущей сессии, детали одного товара, public active, список только владельца.
На этапе 11 активные relations перечитываются через admin API. Чужие товары,
сессии, metadata и списки не затронуты. Поздний старый GET не восстанавливает snapshot;
ошибка control/sync сохраняет guard, подтверждённый unknown становится accepted
до sync, а принятый PUT инвалидирует связанные данные даже при отказе первого GET.
SSR probe использует IsRestoringProvider: effects монтирования в SSR не исполняются,
но проверяемые save/read/recovery выполняют реальные query/mutation функции.

```bash
npx playwright test admin-giveaway --project=chromium --workers=4 --retries=0
npx playwright test admin-giveaway.spec.ts --grep "pending PUT|successful PUT.*failed GET|lost PUT|dirty background|preflight detects|role revocation|accepted PUT superseded|end passing|owner list outage|HTTP 408" --repeat-each=3 --project=chromium --workers=4 --retries=0
```

Браузерные проверки запускаются на свежем production standalone. Все записи
подменены; реальный backend проверяется только чтением OpenAPI. Независимый VP
остаётся отдельной проверкой. Сквозные переходы между двумя редакторами закрыты
тестами этапа 11, описанными выше.

Итоговый локальный VP 20.10.2026, production build `SqEDVj0mnxAorOj5xDrsd`:

- 37 новых тестов: 22 browser и 15 model/query; все прошли.
- 179 регрессий в общем прогоне с новыми тестами: **216 passed**, 249,65 с.
  Включены giveaway/model, admin, admin-extended, admin-session-model,
  admin-order-cases, order-case-recovery, order-dispute-payment,
  private-data-model, product-form-mapping, backend-integration-contract-model
  и catalog-filter-empty.
- Отдельно admin-case-telegram-recovery (F2): **4 passed**, 10,2 с.
  Всего 183 регрессии; F1/F3 и payment покрыты общим прогоном.
- 11 recovery-сценариев × 3: **33 passed**, 44,9 с.
- **15 HTTP smoke passed**, 9,0 с; lint (включая новые specs/helpers),
  typecheck, architecture:check, production build и diff-check успешны.

Во всех финальных Playwright-прогонах workers=4, retries=0, нет failed/skipped/flaky
и глобальных ошибок. Отчёты сохранены в `.cache/stage9/complete-final.json`,
`f2-final.json`, `recovery-repeat-final.json`. При разработке исправлены предпосылки
новых тестов: SSR probe не должен ждать неисполняемый mount effect; проверку доступа
обновляет существующий reconnect, а mock ошибки использует общий ApiErrorResponse.
Assertions не ослаблялись; retries/skips, увеличения timeout и произвольные задержки
не добавлялись. Ошибки control/sync/владельца, подтверждение unknown до sync и
HTTP 408 обработаны в реализации и закреплены отдельными регрессиями.

## Backend integration: этап 1

`backend-integration-contract-model.spec.ts` проверяет полноту полей новых DTO,
optional/null при чтении, enum, исключение LEGACY из нового решения,
структуру giveaway request и отсутствие обычных действий у CANCELLED.
Compile-time assertions входят в `npm run typecheck`; сам Playwright
транспилирует тесты без проверки типов.
`product-form-mapping.spec.ts` дополнительно проверяет отказ seller mapper
для GIVEAWAY при остальных валидных полях и неизменность create/edit типов.

```bash
npm run lint
npm run typecheck
npm run architecture:check
npx playwright test backend-integration-contract-model product-form-mapping product-contract-v129 editor-boundaries-model order-details-model --project=chromium
```

Это model/contract проверки без записей в backend. По
[плану интеграции](./plans/backend-integration.md) production build, smoke
и полный e2e выполняются на этапе 12; этап 1 не меняет order flow или редакторы.
Для прогона только этих model specs без служебных webServer можно задать
`TEST_BASE_URL=http://127.0.0.1:3000` (PowerShell:
`$env:TEST_BASE_URL = 'http://127.0.0.1:3000'`) в окружении команды Playwright.
Эти specs не обращаются по указанному URL и не требуют запущенного приложения.

## Backend integration: этап 2

`order-details-model.spec.ts` проверяет прежние статусные флаги отмены из BOOKED,
отдельную подтверждённую B4 ADMIN-политику, enum-подписи, terminal progress и фильтры
без преобразования FAILED. `open-forms.spec.ts` проверяет точный новый URL/body,
причину в comment, обе роли, смену статуса открытого диалога, двойную отправку,
отказ, потерю ответа и успех POST при ошибке перечитывания.
`order-cancel.spec.ts` дополняет проверками desktop-фильтров, истории, отказа
контрольного GET и восстановления продавца. `orders.mobile.spec.ts` проверяет
новый фильтр и terminal UI для обеих ролей, включая 320 px.

`order-cancel-recovery.spec.ts` воспроизводит потерю ответа + GET BOOKED:
покупатель закрывает форму, меняет фильтры и открывает её заново; продавец
использует другую кнопку того же заказа. Проверяются сохранённый ввод,
recovery, запрет второго POST и завершение через GET CANCELLED. Дополнительно
проверяются unmount во время POST, принятый результат после пересоздания формы,
явный retry после отказа и GET BOOKED, независимость заказов, очистка после
logout/login и поздние ответы старого scope. `private-data-model.spec.ts`
включает namespace orderCancel в очистку при logout/expiry/прямой смене аккаунта
и сохранение при refresh. Новые specs входят в команду `order-cancel` ниже.
При исправлении P2 браузерные сценарии запускаются
на свежем `npm run build` через `npm run start:standalone`; API-записи подменены.

`admin-extended.spec.ts` проверяет CANCEL только в BOOKED и запрет остальных статусов,
точные admin URL/query, CONFIRM/SHIP, отказ 403/409/500,
потерю ответа без повторного POST и отсутствие действий для CANCELLED/обычного
пользователя, смену статуса/владельца при открытой форме, отказ контрольного GET,
logout и ошибку проверки доступа ADMIN во время GET до POST.
При смене владельца и исчезновении заказа проверяются сохранение открытой
формы с пустым/заполненным комментарием, блокировка submit и отсутствие POST.
Успешный mock CANCEL возвращает CANCELLED; отдельная негативная
проверка не позволяет подменить неожиданно перечитанный статус локальным.
Возвращённый mock-статус не является приёмкой реального ADMIN CANCEL.

`admin-cancel-recovery.spec.ts` воспроизводит потерю ответа + GET BOOKED и
незавершённый POST с последующим ADMIN → USER → ADMIN и повторным открытием
заказа. Проверяются отсутствие второго POST, сохранение комментария и recovery,
поздний успех/ошибка, восстановление при USER, подтверждённый отказ и другой заказ.
`admin-cancel-recovery-model.spec.ts` вызывает реальный hook через QueryClient:
USER не отправляет даже программный вызов, отзыв роли во время контрольного GET
прерывает отмену с сохранением комментария, общий busy/accepted/unknown сохраняется,
ключи изолированы по аккаунту/agentId/orderId, поздний ответ старого scope не
восстанавливает удалённое состояние. Namespace adminOrderCancel входит также
в logout/expiry/switch/refresh проверки `private-data-model.spec.ts`.
Регрессии сохранённого CANCEL проверяют потерю ответа с GET ASSEMBLING и
AWAITING_PREPAYMENT_APPROVAL: SHIP выполняется с точным payload, а проверка платежа блокируется,
включая закрытие и повторное открытие деталей. CANCEL guard и комментарий при этом
сохраняются даже после последующего GET BOOKED; произвольный статус не считается
успехом CANCEL. Проверяются CONFIRM после неизвестного CANCEL, запрет конкурирующих
действий при pending POST и запрет stale CONFIRM после принятого CANCEL с ошибкой
обновления списка. Model-проверки отделяют busy от сохранённого unknown/accepted
и проверяют актуальный guard из предыдущего render.

`admin-cancel-close.spec.ts` проверяет путь CANCEL → потеря ответа → GET BOOKED →
закрытие кнопкой/Escape → CONFIRM без смены роли и размонтирования ADMIN-интерфейса.
Повторное открытие сохраняет комментарий, recovery и запрет CANCEL; перед CONFIRM
выполняется свежий GET. Отдельные сценарии проверяют запрет закрытия при pending,
закрытие принятого CANCEL после ошибки обновления списка и явный retry после отказа.

```bash
npm run lint
npm run typecheck
npm run architecture:check
npx playwright test open-forms order-cancel order-details order-dialog-lifecycle-model order-payment-model backend-integration-contract-model admin-cancel admin-session-model admin-extended admin.spec private-data-model --project=chromium
npx playwright test orders.mobile --project=mobile-chromium
```

Все изменяющие запросы подменяются Playwright; на реальном backend проверяется
только OpenAPI. По плану интеграции build, smoke и полный e2e — этап 12.
При завершении B4 15.10.2026 дополнительно выполнены production build и HTTP smoke:
на свежем standalone runtime прошли 132 целевых/регрессионных теста Chromium,
6 мобильных и 15 HTTP smoke. Lint, typecheck и architecture:check пройдены.
После исправлений ADMIN CANCEL и закрытия unknown-формы прошли 162 уникальных
целевых/регрессионных теста Chromium: общий прогон 141, новые сценарии закрытия 7,
model-проверки 14. Общий прогон завершился за 5,1 минуты с exit code 0:
141 passed, 0 failed, 0 skipped, 0 flaky, без зависания. Дополнительно прошли
6 мобильных и 15 HTTP smoke; браузерные проверки выполнены на свежей production
standalone-сборке. Lint, typecheck, architecture:check и build успешны.
Независимый повторный VP и приёмка реальных серверных переходов не подменяются этими результатами.

## Backend integration: этап 3

`order-images-model.spec.ts` проверяет auth-транспорт, AbortSignal, entityId,
multipart files, upload responses, запрет generic ORDER upload/DELETE и реальный
private query: refresh сохраняет scope, смена аккаунта отменяет поздний GET
и очищает приватные/admin данные без удаления публичной metadata.
`order-images.spec.ts` проверяет обе роли, 403 с retry без публичного fallback,
нейтральные подписи и фильтрацию невалидного содержимого, замену/удаление
локального файла без HTTP и освобождение blob URL. Поздние upload после смены
заказа, статуса и logout не отправляют status mutation и не попадают в новую форму.

`seller-payment-review.spec.ts` и мобильный вариант проверяют обе стадии review, замену чека,
отображение изображения, общий резерв и число POST при ручной сверке после неопределённого ответа.
Фикстуры управляют списком продаж, изображением, обращениями и историей независимо.

`order-payment-model.spec.ts` проверяет последовательности платёжных циклов и точность версий. Браузерные регрессии независимо меняют ответы списка покупок и истории, проверяют откат версии, очистку чека после возврата, результат refresh и число upload и денежных POST.

`order-payment.spec.ts` проверяет выбор без немедленного upload, отсутствие
DELETE после закрытия/ошибки, точный ORDER-upload, невалидные ответы и повтор
того же imageId. `order-details.spec.ts` проверяет нейтральный empty state;
`open-forms.spec.ts` сохраняет проверки ввода и pending settlement.

```bash
npm run lint
npm run typecheck
npm run architecture:check
npx playwright test order-images order-payment order-details open-forms avatar-upload-model avatar-replacement image-identity save-confirmation-model private-data-model --project=chromium
npx playwright test admin.spec --project=chromium --grep "proof uses authorization"
npx playwright test orders.mobile --project=mobile-chromium
```

API-записи подменены. На реальном backend прочитан только OpenAPI;
object-level авторизация требует отдельной серверной приёмки. Build, smoke
и полный e2e по плану интеграции остаются этапу 12.

## Backend integration: этап 4

`order-cases.spec.ts` проверяет фактическое поведение деталей обеих ролей: отсутствие
N+1 в списке, OPEN при неизменившемся статусе, завершённые/LEGACY/неизвестные виды,
безопасную Telegram-ссылку, пустую историю, 403/500 и retry, закрытие/Escape,
повторное открытие/фокус, смену заказа и поздний ответ, logout/login того же orderId.
Проверяются уникальный общий блок, нейтральные caseImages, точный payment proof
среди других ID и вне orderImages, его привязка к обращению, null/отсутствующий ID,
обновление существующего списка и запрет устаревших действий после закрытия и ошибки,
сохраняющееся расхождение без цикла GET и optional orderStatus при повторном открытии.
Чек из FindOrderResponse доступен также до первого обращения и при ошибке истории.
`order-case-transport.spec.ts` проверяет исходные JSON-лексемы ADMIN и участника, числовые ответы записей и upload доказательств. Браузерные сценарии F08-A в наборах создания, административных решений и чека считают POST/PUT после refresh и reconnect.

Регрессии создания проверяют ручную отправку после offline, запоздалый ответ предварительного GET, сохранение подтверждённых upload и сверку истории с исходным заказом. ADMIN-сценарии отправляют обе формы напрямую с неполными деталями и проверяют состав очереди после смены страницы и обновления.

`order-cases-model.spec.ts` проверяет authClient/AbortSignal, optional B2/N2,
отклонение чужого ответа, группировку файлов и реальный scoped query при смене аккаунта.

```bash
npm run lint
npm run typecheck
npm run architecture:check
npx playwright test order-cases order-images order-payment order-details order-cancel open-forms backend-integration-contract-model private-data-model --project=chromium
npx playwright test orders.mobile --project=mobile-chromium
npx playwright test admin-cancel --project=chromium
```

Все API-записи подменяются; серверная object-level авторизация требует реальной
приёмки. Build/smoke и полный e2e по плану обязательны на этапе 12; для этапа 4
дополнительно используется свежий production standalone runtime.

15.10.2026 локальный Verification Pass пройден: 141 уникальный Chromium e2e/model
тест (18 новых браузерных, 3 новых model, 6 contract, 85 прежних регрессий и 29 ADMIN
CANCEL), 6 мобильных, 15 HTTP smoke. Lint, typecheck, architecture:check и production
build успешны. Финальные проверки истории выполнены после повторной standalone-сборки
с защитой optional orderStatus; skips и retries ради результата не добавлялись.

## Backend integration: этап 5

`order-case-create-model.spec.ts` проверяет матрицу B1/B2 по роли, всем статусам,
наличию paymentProofImageId, null/0 предоплаты, OPEN и прежнему RESOLVED appeal;
принадлежность и неполные DTO. Проверяются точные private POST, query encoding,
запрет images у запроса отмены, N1-коды отдельно от произвольного 409, сопоставление
нового обращения с исходной историей, общий busy/unknown после remount, частичный
upload, stale cache, refresh и поздний ответ после очистки аккаунта. Отсутствующие
ID исходной истории не позволяют принять старое обращение за результат нового POST;
известный отказ с failed GET требует явного контрольного чтения перед повтором.

`order-case-create.spec.ts` проверяет три формы и обе допустимые роли, непустой
комментарий, optional images, повторяющиеся imageIds без скобок, отсутствие upload
у запроса отмены, несколько локальных файлов и retry только неудавшегося upload.
Проверяются сохранение комментария/ID после закрытия, запрет OPEN/прежнего appeal/
чужого заказа/неизвестного чека, N1 и произвольный 409, конкурентное OPEN, двойной
submit и remount при pending, потеря ответа с/без принятого обращения, успешный POST
с failed GET, ошибка preflight и остановка цепочки до POST после unmount при upload.
Отдельная гонка меняет paymentProofImageId после upload: спор не отправляется,
а доступный запрос отмены не загружает и не передаёт выбранные ранее файлы.
`private-data-model.spec.ts` включает namespace orderCaseCreate в очистку при
logout/expiry/смене аккаунта.
Базовые пользовательские сценарии включают 393 px и проверку overflow.

```bash
npm run lint
npm run typecheck
npm run architecture:check
npx playwright test order-case-create order-cases order-images order-payment order-details order-cancel open-forms backend-integration-contract-model private-data-model --project=chromium
npx playwright test orders.mobile --project=mobile-chromium
```

Браузерная регрессия выполняется на свежем production standalone runtime;
API-записи подменены. На реальном backend 16.10.2026 повторно прочитана только
OpenAPI трёх POST; права и серверные переходы требуют отдельной приёмки.
Полный e2e по плану остаётся этапу 12.

16.10.2026 lint, typecheck, architecture:check, production build и self-review
успешны. Общая регрессия — 147 Chromium; после финальных правок повторно прошли
37 целевых Chromium и 6 мобильных сценариев, отдельно перепроверены model guards.
Суммарно проверены 149 уникальных Chromium e2e/model и 15 HTTP smoke;
ошибок, пропусков и повторов ради результата нет. Реальные серверные операции
и независимый VP этими результатами не подтверждаются.

## Backend integration: этап 6

`order-dispute-payment-model.spec.ts` проверяет матрицу покупатель/свой заказ/
DISPUTED/OPEN DISPUTE и пять допустимых исходных статусов, неполные и чужие DTO,
точный приватный POST dispute/payment-evidence, исходный caseId, версию и отправленный imageId.
Сквозной DISPUTE/BUYER в order-case-lifecycle проверяет предъявление чека,
денежный расчёт, чтение доказательства администратором и точную последовательность записей.
Счётчик исключает POST-запросы чтения корзины, избранного и собственных товаров. Guard и черновик
проверяются в настоящем QueryClient с ненулевым staleTime и включённым default
mutation retry: pending/remount, принятый POST с ошибкой GET, network/timeout/408/5xx,
позднее доказательство в RESOLVED и конфликт с другим OPEN, отрицательное чтение без разрешения повтора,
явный отказ с последующим чтением, сохранённый upload и сброс его ID при выборе нового файла, stale cache, замена спора,
решение во время upload, отсутствие отложенного offline POST и поздний результат
после смены аккаунта.

`order-cache-consistency-model.spec.ts` воспроизводит конкурирующие публикации
ADMIN, подключение пассивного наблюдателя, восстановление расчёта той же версии,
GC снимков двух ролей и подсчёт исходных строк страницы. Контрольные чтения
проверяются на сыром OPEN, откате терминальной версии и конфликте авторства.
`order-dispute-payment-model.spec.ts` также проверяет оба порядка смешанной
истории, даты нового обращения с меньшим ID, восстановление после ошибочного
исхода и исчезновение второго владельца чека при unknown и HTTP accepted.

Дополнительные модели F08-B/F08-C проверяют восстановление BUYER после
противоречивого SELLER для спора из ON_THE_WAY, обязательное событие отмены в
`rows` страницы ADMIN и сохранение автора при неполном ADMIN DTO.
Регрессия первого решения при незавершённой сверке охватывает фоновый
`useOrderCasesQuery`, контрольный GET, адресный ADMIN и наличие
неподтверждённых деталей в display-кэше. Корректный BUYER завершает сверку без нового POST.

`order-dispute-payment.spec.ts` проверяет форму на 393/1280 px, отсутствие запроса
реквизитов, отложенный ORDER-upload, сохранение DISPUTED, обновление доказательств,
запрет повторного POST после закрытия/remount, потерю ответа с/без доказательства,
успешный POST с failed GET, pending/remount, изоляцию черновиков при выборе другого
заказа и гонки с решением администратора
во время upload/POST. Unmount во время upload сохраняет ID, но останавливает POST.
Сценарии `review:` проверяют поздние ответы в реальном QueryClient, в том числе через
создание обращения и чтение доставки, защиту соседней строки, непрерывную цепочку
уникальных чеков и противоречивый OPEN при неизвестном результате записи.
Браузерный сценарий заменяет уже загруженный файл после ошибки контрольного GET
и проверяет имя нового файла и точное тело единственного POST.
`private-data-model.spec.ts` включает disputePayment в проверку очистки scope.
Регрессии обычной оплаты, предоплаты и серверных сумм остаются в существующих specs.

```bash
npm run lint
npm run typecheck
npm run architecture:check
npx playwright test order-dispute-payment order-payment order-case-create order-cases order-images order-details order-cancel open-forms backend-integration-contract-model private-data-model --project=chromium
npx playwright test orders.mobile --project=mobile-chromium
```

Браузерные записи подменяются mock API; реальный backend проверяется только
чтением OpenAPI. Серверные права и переходы требуют отдельной приёмки.
Production build и HTTP smoke дополняют целевые регрессии; полный e2e — этап 12.

16.10.2026 lint, typecheck, architecture:check, production build и self-review
пройдены. Общий прогон — 185 Chromium e2e/model; после правок lifecycle и добавления
проверок offline/выбора заказа финальный прогон — 71 Chromium. Всего проверены
187 уникальных Chromium сценариев (29 новых), 6 mobile Chromium и 15 HTTP smoke.
Финальный прогон выполнен на заново собранном standalone runtime, без skips/retries.
Два первоначальных timeout новых тестов исправлены: родитель вложенного MUI Dialog
имеет aria-hidden; тесты принудительного unmount учитывают скрытый родитель.
Перед коммитом оба сценария повторены по пять раз: все 10 запусков успешны,
без retry и увеличения timeout. Последующая независимая проверка выявила гонку
этого helper при закрывающемся payment; исправление описано ниже.

## Payment: синхронизация закрытия диалогов этапа 6

В `order-dispute-payment.spec.ts` helper `unmount` различает ожидаемое состояние
дочернего payment-диалога явно. После обычного «Закрыть» locator assertion ждёт
удаления диалога, включая скрытые узлы, затем родитель закрывается обычным click.
Для pending POST и upload явно передаётся `open`: проверяются видимость payment
и наличие скрывающего родителя `aria-hidden="true"`, затем моделируется unmount.
Обе ветки проверяют удаление родительского и дочернего диалогов из DOM.

Причина прежнего timeout — разовый `isVisible()` во время exit transition MUI:
к следующей проверке дочерний Dialog уже удалён, а ModalManager снял `aria-hidden`
с родителя. Ожидание `true` после этого невыполнимо. Сохранённый trace независимого
прогона подтверждает этот порядок. Production-код не меняется; assertions
единственного POST/upload, исходного imageId, recovery и изоляции draft сохранены.
Timeout, retries, skips и параллельность не меняются.

20.10.2026 проверки выполнялись на свежем production standalone
`Np-fP2AsQnRovkIzR9GVJ`. JSON-отчёты — `.cache/payment-dialog-sync/`.
Во всех Chromium прогонах явно заданы `--workers=4 --retries=0`.

| Прогон | Повтор | Passed / failed | Секунды |
|---|---:|---:|---:|
| Четыре recovery/draft сценария после закрытия (`closed-repeat-20.json`) | 20 | 80 / 0 | 301.705 |
| Pending POST и unmount во время upload (`open-repeat-10.json`) | 10 | 20 / 0 | 67.498 |
| Связанный набор этапа 6 + адресные F1/F2/F3 (`stage6-related-f1-f2-f3.json`) | 1 | 192 / 0 | 513.503 |

Связанный набор включает `order-dispute-payment`, `order-payment`, `order-case-create`,
`order-cases`, `order-images`, `order-details`, `order-cancel` (model/recovery и browser),
`open-forms`, `backend-integration-contract-model`, `private-data`, а также пять F1/F3
и четыре `admin-case-telegram-recovery`. Выбор файлов привязан к началу имени,
чтобы `order-cases` не захватывал всю очередь `admin-order-cases` этапа 7.
Все 29 dispute payment проверок и остальные места использования helper пройдены.

Итого 292 успешные попытки Chromium, без failures/flaky/skips/retries и глобальных
ошибок runner. Timeout создания page и прежний `aria-hidden` timeout не повторились.
Также успешны 15 HTTP smoke, lint, ESLint изменённого spec, typecheck,
architecture:check и production build. Self-review и diff-check пройдены;
полный независимый VP не запускался и остаётся следующим отдельным шагом.

При заданных `TEST_BASE_URL` и `PLAYWRIGHT_FIXTURE_API_URL` повторные проверки:

```bash
npx playwright test order-dispute-payment.spec --grep 'persists across close/remount|local draft survives' --repeat-each=20 --project=chromium --workers=4 --retries=0
npx playwright test order-dispute-payment.spec --grep 'pending POST survives remount|unmount during upload preserves proof' --repeat-each=10 --project=chromium --workers=4 --retries=0
```

## Backend integration: этап 7

`admin-order-cases-model.spec.ts` исполняет матрицу решений и реальные hooks с
QueryClient: точные private API/AbortSignal, query encoding, запрет LEGACY,
Telegram validation, sparse currency/CREATE, общий guard POST/PUT после remount,
accepted/unknown/rejected, timeout/408/5xx, failed control GET и позднее подтверждение.
Проверяются потеря ADMIN-доступа до записи, чужое серверное решение, ALREADY_RESOLVED
с запаздывающим OPEN, отсутствие offline-очереди, refresh/смена аккаунта и поздний POST.
В одном QueryClient с ненулевым staleTime проверяются обе очереди, admin/user order
queries и case history: отмена позднего старого GET и отсутствие refetch чужих queries.
Отдельные model/browser сценарии проверяют конкурентное изменение Telegram URL,
явный повтор после смены baseline, обновление нетронутого поля из GET без потери
dirty-ввода и отсутствие PUT уже сохранённой ссылки.

`admin-order-cases.spec.ts` проходит все шесть исходов целиком: очередь → Drawer →
форма → POST → подтверждение через GET → RESOLVED очередь → повторное открытие.
Проверяются смешанные обычные/бот-заказы без запроса списка ботов, пагинация/пустая
страница, обязательный комментарий, Telegram и продолжение рассмотрения,
неизвестный вид/LEGACY/RESOLVED, N1 для решения и ссылки, concurrent resolve,
сохранение ввода и единственного запроса после remount, ошибки очереди/деталей,
недоступность до ADMIN/при смене роли, background access error/retry, keyboard,
Drawer на 393/1280 px, dirty guard и отсутствие draft в браузерном storage/history.
`admin-order-cases.mobile.spec.ts` на Pixel 5 проверяет touch/keyboard, сохранение
ввода на 393/900, мобильное меню, полную цепочку спора и recovery payment appeal
после lost POST/failed GET и пересоздания Drawer.
Расширен существующий admin fixture; старые admin specs сохраняются.

```bash
npm run lint
npm run typecheck
npm run architecture:check
npx playwright test admin open-forms order-cases order-dispute-payment order-payment private-data-model backend-integration-contract-model --project=chromium
npx playwright test orders.mobile admin-order-cases.mobile --project=mobile-chromium
```

Браузерные проверки выполняются на свежей production standalone сборке.
Изменяющие запросы подменены; реальный backend проверен только чтением OpenAPI.
Полный e2e и серверная приёмка остаются этапу 12. AGENTS.md не меняется:
общие правила проекта сохранены.

16.10.2026 lint, typecheck, architecture:check, production build, HTTP smoke и
self-review пройдены. Общая регрессия — 240 Chromium e2e/model; после исправления
stale Telegram baseline финальный прогон — 73 Chromium на новой standalone сборке.
Всего проверены 242 уникальных Chromium сценария (47 новых), 8 mobile Chromium
(2 новых) и 15 HTTP smoke. Mobile Drawer дополнительно проверен по скриншоту.
Ошибки тестовых предпосылок исправлены: тип fixture, точное float-сравнение ширины
и попытка refetch по focus при отключённом refetchOnWindowFocus. Геометрия проверяется
после анимации, для повторного GET используется reconnect с проверкой факта запроса.
Финальные прогоны завершились без failures/skips/retries; реальная серверная
авторизация и переходы этим не подтверждаются.

## F1: изоляция сверки заказов

`order-case-recovery.spec.ts` проверяет для покупателя и продавца полный переход:
устойчивое расхождение заказа 1 → допустимый запрос отмены заказа 2 через F06 у покупателя или B1 у продавца → возврат
к заблокированному заказу 1 и адресный retry. Отдельно проверяются поздняя сверка
после смены заказа и logout/login другого аккаунта с тем же orderId.

16.10.2026 пять новых браузерных сценариев F1 и существующие регрессии
`order-cases` прошли на свежем production standalone runtime
(`G4BWgHnaA4O8hkPqm-Bcx`). Также прошли 6 `orders.mobile` и 15 HTTP smoke;
lint, typecheck, architecture:check и production build успешны.
Промежуточный прогон выявил потерю адресного retry после закрытия деталей:
предупреждение с orderId восстановлено, существующий тест прошёл без изменений.
Финальные прогоны — без failures/skips/retries; self-review и diff-check пройдены.
Все записи подменены; реальная серверная приёмка не заменяется этими проверками.

## F3: детерминированная синхронизация регрессий F1

В `order-case-recovery.spec.ts` начало задержанной сверки определяется сигналом
перехватчика GET конкретной роли, включённого чтением `/order/1/cases`, и pending
адресной кнопки сверки. Общий `ordersReads` не используется: он также учитывает
чтения шапки и другой роли. Повторные GET нужной роли удерживаются тем же gate;
snapshot снимается при начале запроса, а release ожидает завершения удержанных
ответов. При смене аккаунта новые чтения проходят независимо от старого gate.

Сценарии добавляют параллельные повторные GET обоих списков до сверки и во время
ожидания, в разном порядке для покупателя и продавца. Проверки изоляции заказов,
позднего ответа, B1-действия заказа 2 и сохранения ограничений заказа 1 сохранены.
Production-код, общий fixture, настройки параллельности и timeout не изменяются.

17.10.2026 проверка выполнена на свежем production standalone
`zKDD6RQ5_-pFw5i5ivvs6`, Chromium, во всех прогонах `--workers=4 --retries=0`,
без изменения assertions других specs. JSON-отчёты — в `.cache/f3-order-case-recovery/`.

| Прогон | Повтор | Passed / failed | Секунды |
|---|---:|---:|---:|
| `purchase`, `late=true` (`targeted-20.json`) | 20 | 20 / 0 | 79.523 |
| `sales`, `late=true` (`sales-targeted-20.json`) | 20 | 20 / 0 | 60.435 |
| Все пять F1 (`f1-repeat-10.json`) | 10 | 50 / 0 | 150.264 |
| Только F1/F2 и история обращений (`f1-f2.json`) | 1 | 80 / 0 | 165.182 |
| F1/F2 + `order-dispute-payment` (`related.json`) | 1 | 106 / 3 | 224.363 |
| Только recovery после закрытия payment и local draft (`aria-close-isolated-5.json`) | 5 | 14 / 6 | 62.953 |
| Активный payment: pending POST и unmount во время upload (`aria-open-isolated-10.json`) | 10 | 20 / 0 | 54.523 |

Суммарно 319 попыток, без retries/skips и глобальных ошибок runner. Timeout
создания page не воспроизвёлся; связь с F3 не подтверждена. Lint, отдельный ESLint
изменённого spec, typecheck, architecture:check и production build успешны.
Self-review и diff-check пройдены; изменения ограничены spec F1 и документацией.

В расширенном прогоне три отказа относятся к неизменённому
`order-dispute-payment.spec.ts:16`, не к F1/F2. Изолированный запуск того же spec
без загрузки F1 повторяет `aria-hidden` timeout: recovery lost with/without proof,
success GET failure и local draft не всегда дожидаются завершения закрытия payment
перед `unmount`. Trace показывает click «Закрыть», затем `isVisible() === true`
на уходящем диалоге; к проверке родителя его `aria-hidden` уже снят. Это отдельная
гонка helper, а не ошибка production-кода и не результат изменения F3.
В рамках F3 spec и его assertions оставлены без изменений; обнаруженная гонка
потребовала отдельного исправления —
[синхронизация payment](#payment-синхронизация-закрытия-диалогов-этапа-6).

## F2: восстановление ADMIN-рассмотрения

`admin-case-telegram-recovery.spec.ts` проверяет PUT A → failed GET → OPEN/B →
явное продолжение → resolve без повторного PUT A, включая неизвестный исход PUT,
закрытие/пересоздание Drawer и выбор другого обращения. Дополнительно проверяются
pending PUT при отзыве/возврате ADMIN, поздний старый GET, утрата доступа перед
resolve и уже RESOLVED обращение. Model-тесты сохраняют отдельный guard PUT,
не приравнивают OPEN/B к отказу записи и проверяют поздний PUT после смены scope.

16.10.2026 четыре новых браузерных и три новых model-сценария F2, существующие
регрессии `admin-order-cases`, 2 административных mobile и 15 HTTP smoke прошли
на свежем production standalone runtime (`G4BWgHnaA4O8hkPqm-Bcx`). Lint, typecheck,
architecture:check и production build успешны; self-review и diff-check пройдены.
Финальные прогоны — без failures/skips/retries; существующие assertions не ослаблены.
Все записи подменены. Реальный backend проверен чтением актуальной OpenAPI;
серверные переходы и конкурентные записи остаются отдельной приёмкой.

## VP этапов 8–11: F2 — чтение после временной границы

`giveaway-boundary.spec.ts` управляет часами и явными сигналами начала/освобождения
конкретного GET. Для главной и деталей проверяются start/end во время focus GET,
поздний ответ после свежего чтения, первый GET через границу, следующий приз на
главной, 503 и явный retry. Assertions включают точное число GET, отсутствие старого
snapshot и недоступность участия при окончании/ошибке; секундные тики не дают polling.
`giveaway-boundary-model.spec.ts` проверяет последовательные start/end, ошибку старого
GET, отсутствие retry свежей ошибки, AbortSignal и ограничение дополнительных чтений.
Протокол — в [api-and-auth.md](./api-and-auth.md#публичные-розыгрыши-этап-8).

```bash
npx playwright test giveaway-boundary --project=chromium --repeat-each=5 --workers=4 --retries=0
```

21.10.2026 на свежем standalone `orwr36EM6Yw6SF4wUh6_g` прошли **80 повторов F2**:
10 browser + 6 model × 5, в общем прогоне **100 passed**, 201,78 с,
workers=4/retries=0 (`.cache/vp8-11-fixes/target-repeat.json`). Связанные регрессии —
**255 passed** (`related.json`), HTTP smoke — **15 passed**. Failed/flaky/skipped/errors
нет; lint/typecheck/architecture:check/build и self-review успешны. В первом новом
тесте retry locator уточнён до кнопки внутри error alert; assertions не ослаблялись.
Ожидания используют сигналы конкретного запроса и управляемые часы; произвольные
задержки, test retries/skips и изменения timeout/параллельности не добавлялись.

## Backend integration: этап 8

`giveaway-model.spec.ts` проверяет календарные даты и timezone, точные границы
startAt/endAt, sparse DTO, fail-closed статусы, public GET/AbortSignal, отсутствие
запроса при invalid ID, чужой/некорректный ответ и преобразование только giveaway
404 в null. Telegram parser общий с обращениями; проверены схемы, хосты и credentials.

`giveaway.spec.ts` проходит главную → `/giveaways/{productId}` и публичное чтение
без Authorization, scheduled/start/end, следующий `/active`, stale 200 после end,
отключение и первичный 404, focus/возврат из фона, error/retry, metadata 404/503,
пустые изображения, длинные тексты на 393/1280 px, безопасные Telegram-ссылки,
invalid routes и поздний GET после клиентской навигации. GIVEAWAY из каталога
и собственных товаров имеет отдельную подпись/ссылку без покупки/корзины.
Обычные покупка, предзаказ, внешние товары и каталог проверяются регрессиями.
`catalog-filter-empty.spec.ts` использует серверный fixture розыгрыша вместо mock UI.

Управляемые часы устанавливаются до загрузки, останавливаются после подтверждения
гидратации и до первой границы. При переходе тест ждёт конкретный GET, затем
выполняет очередь setTimeout(0) TanStack Query через `clock.runFor(0)`.
Реальных задержек, повышения timeout, retries или skips для этого нет.
Проверки количества GET доказывают отсутствие сетевого polling между границами.
По умолчанию тестовая категория 930 получает успешный SSR-ответ для `/products/find`.
Гостевой сценарий успешного
каталога явно выполняет его штатный retry, не меняя SSR-политику приложения.

```bash
npm run lint
npm run typecheck
npm run architecture:check
npm run build
npx playwright test 'giveaway(-model)?\.spec\.ts$' --project=chromium --workers=4 --retries=0
npx playwright test giveaway.spec --grep 'crosses start|home drops|stale successful|background tab' --repeat-each=5 --project=chromium --workers=4 --retries=0
```

Прогоны выполняются на свежем production standalone runtime с заданными
`TEST_BASE_URL` и `PLAYWRIGHT_FIXTURE_API_URL`; API подменён. Реальная OpenAPI
прочитана 20.10.2026, розыгрыши и другие записи на backend не создавались.
HTTP smoke дополняет проверки; полный e2e не запускался.

20.10.2026 финальные проверки выполнены на standalone
`fw21xZM7WWV6Yfd4Bl3AX`, Chromium, `--workers=4 --retries=0`.
JSON-отчёты — `.cache/stage8/`:

| Прогон | Passed / failed | Секунды |
|---|---:|---:|
| 27 новых browser + 5 model (`giveaway-final.json`) | 32 / 0 | 87.867 |
| Каталог, покупка, DTO/формы, изображения, routes, Telegram (`regressions.json`) | 67 / 0 | 114.954 |
| Шесть временных сценариев ×5 (`time-repeat-5.json`) | 30 / 0 | 52.515 |

Регрессия включает catalog-filter-empty, product-search-session, own-product-purchase,
external-purchase, user-products-stock, product-form-mapping, product-contract-v129,
core-images, order-cases-model, backend-integration-contract-model,
cart-card-work-model и route-boundaries. Во всех финальных отчётах отсутствуют
failures/flaky/skips/retries и глобальные ошибки runner. Lint, отдельный ESLint
изменённых specs/helpers, typecheck, architecture:check, production build и
15 HTTP smoke успешны. Скриншоты 393/1280 px проверены, self-review и diff-check пройдены.

Первые прогоны выявили неверную синхронизацию новых clock-тестов, предпосылку
успешного SSR fixture и selectors alt. Они исправлены без ослабления проверок.
Также исправлены пустая галерея и обрезание metadata feedback на узкой карточке;
их регрессии включены в финальные 32 теста. Независимый VP и реальная серверная
приёмка не подменяются локальным базовым VP.

## Локальные товары бота

`scripts/seed-agent-products.mjs` создаёт два товара с префиксом `[ТЕСТ]`
на фиксированном локальном backend `http://localhost:8081`. Существующий активный
бот выбирается явно; ADMIN_LOGIN и ADMIN_PASSWORD загружаются из `.env.local`.

```powershell
node --env-file=.env.local scripts/seed-agent-products.mjs --agent-id=2
node --env-file=.env.local scripts/seed-agent-products.mjs --agent-id=2 --write
```

Без `--write` выполняются вход, чтение и предварительный вывод. При записи
администратор выдаёт токены выбранному боту, затем скрипт вызывает
`POST /agent/products` с токеном бота. Используются минимальные сроки,
подтверждённые ответами backend: access 15 минут, refresh 30 дней. Токены
остаются только в памяти процесса; refresh не используется. Скрипт не меняет
браузерную сессию и не печатает пароли или токены.

Товары создаются без изображений, с существующей категорией «Аниме фигурки»
и демонстрационными ссылками на зарезервированный домен `example.invalid`.
Проверка по externalUrl пропускает ранее созданные записи, не перезаписывая
ручные изменения. Не запускайте несколько экземпляров одновременно: серверная
идемпотентность не гарантирована. После сетевой ошибки запись автоматически
не повторяется; сначала проверьте список товаров. Изменение externalUrl у
тестового товара лишает скрипт возможности распознать его при следующем запуске.

Проверено 01.10.2026 на локальном backend: для figovBaron (ID 2) созданы товары
21 и 22, оба ACTIVE / EXTERNAL_PRODUCT, count=null, prepaymentAmount=null.
Контрольное чтение подтвердило владельца; повторный запуск не создал дубликатов.
Это проверка создания и чтения товаров, а не оплаты, заказов или загрузки файлов.

## Административная панель

`tests/e2e/admin.spec.ts` и `admin-extended.spec.ts` используют mock API из `helpers/admin.ts`. Проверяются
доступ guest/buyer/admin, выход и повторный вход, отсутствие витринного chrome
и аналитики, noindex, ограничение fan-out, частичная выдача, полные payload
редактора с count=0/null, отказ чтения связей, повтор только восстановления,
ACCOUNT_NOT_FOUND и ошибка чтения после создания реквизитов. Заказы проверяют
корневые суммы при количестве >1 и предоплате 0/>0, sellerId в admin URL,
валидацию SHIP, сохранение ввода после отказа, проверку неопределённого результата
без повторного действия и авторизованное чтение изображений с retry.
Responsive-проверка охватывает 320/393/599/600/768/899/900/1376 px. Дополнительные
проверки включают четыре действия, ошибки 403/409/500, пустую следующую страницу,
постраничную сверку неопределённого результата, CRUD контактов, точный payload
профиля, предотвращение потери ввода, изменение imageIds без DELETE файла и
клавиатурное меню. `admin-session-model.spec.ts` проверяет различие обновления
токена и смены аккаунта. Снимки трёх разделов сохраняются в test-results.
Также проверяются redirect при 401 профиля, сверка потерянного ответа создания
и запрет повторного действия из устаревшего списка после ошибки перечитывания.

Запуск: `npx playwright test admin --project=chromium`.
Для изменения админки выполняются также lint, typecheck, architecture:check,
build, HTTP smoke и регрессия общего кабинета/auth. Все e2e-записи выполняются
только на mock API. Успех тестов не заменяет приёмку на реальных изолированных
товарах и заказах: набор необходимых данных описан в
[backend-plan.md](./backend-plan.md#проверка-результата).

## Команды

Stage 25: `npx playwright test image-sizing --project=chromium` и
`npx playwright test mobile-rendering.mobile --project=mobile-chromium`.
`image-sizing.spec.ts` проверяет clientWidth/currentSrc/transfer, соответствие
`sizes` реальной сетке и достаточное разрешение при DPR 1/2 на 393/600/900/1376/1504 px,
границах auto-fill и после max-width. Для настоящего Next image optimizer локальный
SSR fixture перед запуском приложения создаёт временный
`public/__playwright-image-sizing.png` (1200×1200); файл игнорируется Git и удаляется
при штатном shutdown fixture. Standalone runner ждёт `/health` fixture до копирования
`public`; image-sizing отдельно проверяет HTTP 200, PNG и непустое тело исходника.
При внешнем `TEST_BASE_URL` нужен этот же fixture asset.
Логотип сравнивается с исходным SVG при 44/88 px, сохраняются PNG и JSON attachments;
mobile rendering проверяет cold loading, CLS/hydration, art direction и SSR без JS.
Замеры до/после и ограничения описаны в [отчёте B34](./frontend-audit/25-image-sizing.md).
Обязательны lint, typecheck, architecture:check, build, HTTP smoke и, перед
завершением серии, полный `npm run test:e2e`.

Stage 24: `npx playwright test product-reviews financial-display --project=chromium`
и `npx playwright test mobile-rendering.mobile --project=mobile-chromium --grep "product state survives"`.
SSR fixture `/product/925` содержит пять длинных отзывов с ISO, пустой и невалидной
датами. `product-reviews.spec.ts` проверяет сохранение всего текста и отсутствие
обрезания карточками на 393/600/768/1280 px, keyboard navigation карусели,
прокрутку списка до конца последнего отзыва, имя/модальность Drawer, Tab cycle,
Escape/кнопку закрытия и возврат фокуса. Formatter даёт нейтральный fallback
для невалидного timestamp без изменения денежного форматирования B10.
Обязательны lint, typecheck, architecture:check, build и HTTP smoke.
Используется локальный fixture; реальный backend не проверяется.

Stage 23: `npx playwright test controls-focus accessibility-authenticated-controls accessibility-interactions open-forms save-confirmation --project=chromium`
и `npx playwright test accessibility-touch-targets.mobile --project=mobile-chromium`.
`controls-focus.spec.ts` проверяет фокус первого ошибочного native input в формах
пароля, профиля и обычного/компактного адреса, keyboard submit, переключение
видимости пароля и сохранение autocomplete hints. Отзыв имеет связанные видимые
подписи textarea/группы рейтинга и описания ошибок; отправка работает с клавиатуры.
Продление и ссылка товара имеют отдельные Tab stops без button внутри anchor:
Enter/Space дают один POST без перехода, Ctrl+click открывает ссылку в новой вкладке.
Для меню кабинета измеряются computed contrast значимой иконки (≥3:1), видимый
focus и target ≥44×44 px в normal/focus/hover. Обязательны lint, typecheck,
architecture:check, build, HTTP smoke и общая e2e-регрессия order UI.
API подменены; реальный backend и autofill менеджером паролей не проверяются.

Stage 22: `npx playwright test catalog-filter-empty accessibility-interactions read-recovery --project=chromium`.
`catalog-filter-empty.spec.ts` проверяет полный и односторонние диапазоны,
повторное открытие без подстановки доступных границ, Apply/cancel/reset,
конечность чисел, Tab/Shift+Tab/Escape и возврат фокуса. Mobile-поверхность
проверяется на 320 px, коротком viewport и при увеличении текста до 200%:
именованный dialog, прокрутка и достижимость полей/действий.
Пустые поиск/категория имеют контекст и работающий сброс/переход; нейтральный
текст не утверждает отсутствие предзаказов. Loading/error не становятся empty,
ведущая карточка главной сохраняется. Обязательны lint, typecheck,
architecture:check, build и HTTP smoke. API подменены.

Stage 20: `npx playwright test search-input admin --project=chromium`.
`search-input-model.spec.ts` исполняет исходные hooks с управляемыми snapshots,
React effects и таймерами: delayed/out-of-order URL acknowledgements, быстрый ввод,
совместные изменения фильтров, Enter/clear/unmount, история и отмена debounce.
Подсказки 3 → 1 проверяются также с Enter до выполнения reset effect.
`search-input.spec.ts` проверяет задержанные RSC-переходы, сохранение query params,
сброс страницы, Back/Forward и подсказки 3 → 1/0 после refetch на 393/1280 px.
Обязательны lint, typecheck, architecture:check, build и HTTP smoke;
общая auth-регрессия — `auth-return-path.spec.ts`. Все API подменяются.

Stage 19: `npx playwright test auth-return-path --project=chromium`.
Spec проверяет гостевые cart/favorite из каталога и деталей товара на 393/1280 px:
отмена диалога, login/register с переключением форм, возврат на исходный route/query
и отсутствие автоматической записи. Sanitizer и браузерный вход отклоняют внешние,
protocol-relative и auth-loop redirect. Сохраняется покрытие checkout/favorites.
Обязательны lint, typecheck, architecture:check, build и HTTP smoke.
API подменяются; реальный backend не проверяется.

Stage 18: `npx playwright test list-mutations private-data-model cart-quantity-store-model --project=chromium`.
`list-mutations-model.spec.ts` исполняет настоящие entity hooks и TanStack
mutations с управляемыми promises: A fail после B success, rollback своей
позиции/revision, optimistic add из следующей infinite page без дублей,
refetch после последней операции, нормализация ошибок и тишина при cancellation
или завершении scope. Проверяются DELETE failure + успешный GET корзины,
повтор удаления и синхронный lock быстрых вызовов.
Регрессия B16 завершает два DELETE одного товара без await между ответами:
оба отказа, оба успеха и смешанные исходы в обоих порядках. Проверяются один
итоговый GET, совпадение кэша с серверным ответом и отсутствие pending после сверки.
`list-mutations.spec.ts` проверяет optimistic иконку при pending POST,
ошибку DELETE после unmount карточки избранного, один alert и успешный retry,
удаление корзины из каталога и checkout с успешным контрольным чтением.
Обязательны lint, typecheck, architecture:check, build и HTTP smoke.
Все записи используют mock API; реальный backend не проверяется.

Stage 16: `npx playwright test infinite-recovery-model read-recovery route-boundaries product-search-session core-images --project=chromium`.
`infinite-recovery-model.spec.ts` исполняет настоящий InfiniteQueryObserver,
entity hook и effect автозагрузки с видимым sentinel: `retry:false` и один retry,
пауза после фонового успеха, ручное восстановление, category/name/participant/price,
session и sort query keys, включая возврат к прежнему ключу.
`read-recovery.spec.ts` покрывает initial/tail/background failure всех пяти
infinite consumers, предел запросов при видимом sentinel, сохранение DOM карточек
и scroll position, ручной retry хвоста, паузу после автоматического успешного
refetch и смену ценового фильтра. Отдельно проверяются client GET retry деталей,
SSR route refresh с восстановлением существующего cache, invalid ID без retry
и pending/recovery профиля на desktop/mobile ширинах.
SSR fixture product 924 управляется только тестовым `/__test/product-recovery`.

Для B09 в `UserProductsList` проверены две загруженные страницы → отказ хвоста →
сохранение DOM карточек и scroll position → ручной retry только того же cursor.
Успешный background refetch не снимает паузу хвоста; initial/background errors
имеют отдельные состояния и повторяют общее чтение, сохраняя загруженные карточки.

Обязательные проверки: lint, typecheck, architecture:check, build, HTTP smoke
и полный `npm run test:e2e`. API подменены; реальный backend не проверяется.

Stage 15: `npx playwright test core-images own-product-purchase user-products-stock order-details image-identity open-forms private-data --project=chromium`.
`core-images.spec.ts` проверяет header-only без metadata, общий core cache
шапки/списков, локальный fallback/retry профиля, заказов и собственных товаров,
сохранение ввода профиля, показ товаров по 12 и проверку sellerId при отказе
аватара и самого профиля. Retry картинки не повторяет core GET/POST.
`order-product-photos.spec.ts` проверяет фото из снимка заказа у покупателя,
продавца и администратора. Сценарии охватывают оба административных списка,
desktop/mobile, детали, просмотр оригинала, пакетное чтение и повторное
использование metadata. Отдельно проверяются заглушки для `null`, неполного
ответа, ошибки metadata и недоступного файла, а также запрос чека только через
защищённый API и карточка каталога с `imageId: null`.
Дополнительно: `dashboard-home.mobile.spec.ts`, полный `npm run test:e2e`,
lint, typecheck, architecture:check, build и HTTP smoke. Все API подменены;
эти сценарии не подтверждают реальный backend.

Stage 10: `npx playwright test save-confirmation image-identity private-data-model --project=chromium`;
профиль: `npx playwright test dashboard-home.mobile --project=mobile-chromium`.
`save-confirmation-model.spec.ts` исполняет настоящие entity mutations с
QueryClient: успех PUT при отдельном отказе cleanup, отсутствие rollback
подтверждённого профиля, rollback при отказе PUT и invalidation публичных списков,
detail и собственных товаров только после успешных delete/extend. Cleanup
проверяется с частичным успехом, повтором только failed IDs, конкурентным retry
и завершением scope. `save-confirmation.spec.ts` проверяет оба редактора в браузере:
раздельные сообщения, сохранённый ввод, запрет повторного PUT после успеха,
cleanup-only retry и клиентский возврат в ранее загруженный каталог после
delete/extend. Все записи используют mock API; реальный backend не вызывается.

Stage 13: `npx playwright test avatar-replacement avatar-upload-model save-confirmation --project=chromium`.
`avatar-upload-model.spec.ts` исполняет hook с контролируемыми promises: успешная A
и отказ B, невалидный файл, reset во время upload, новый выбор/удаление и смена scope.
`avatar-replacement.spec.ts` проверяет preview и отправленный ID в браузере,
ошибку/retry сохранения профиля, пустой upload response, отсутствие DELETE при ошибке,
явное удаление, запрет programmatic submit во время upload и late success после unmount.
`save-confirmation` сохраняет покрытие PUT/cleanup error/retry. Выполняются также
`dashboard-home.mobile.spec.ts`, полный `npm run test:e2e`, build и HTTP smoke.
Все записи выполняются на mock API.

Stage 14: `npx playwright test open-forms order-dialog-lifecycle-model order-payment order-details admin --project=chromium`.
`open-forms.spec.ts` проверяет reconnect → failed refetch → retry с открытой оплатой
на 393/1280 px, сохранение чека и комментария, запрет записи по устаревшему статусу,
settlement pending-оплаты, dirty admin-редактор после отказа/невалидных связей,
Escape/backdrop/крестик при pending cancel/review и сохранение ввода для повтора.
Для B08 отдельно покрыт отказ `/auth/profile` после reconnect: идентичность DOM
формы и dirty-ввод сохраняются после 500 и retry, новые submit/click/upload и действия
в открытом admin portal блокируются, pending PUT обрабатывает success/409.
Первоначальный отказ не запускает admin-запросы; retry с ролью USER закрывает доступ.
Быстрое повторное открытие отзыва не сбрасывает новый текст; model spec проверяет
поздний success и exit старого открытия, включая unmount. Дополнительно выполняются
`orders.mobile.spec.ts`, полный `npm run test:e2e`, build и HTTP smoke.
Все записи используют mock API; эти проверки не подтверждают реальный backend.

Stage 12: `product-publication-model.spec.ts` проверяет настоящие mutations с
QueryClient: синхронный lock при повторном вызове и пересоздании handler, ожидание
записи/cleanup, повторную проверку readiness, retry после отказа, неизменный snapshot,
late success/unmount, отмену таймера и защиту новой ревизии черновика.
`product-publication.mobile.spec.ts` проверяет create/edit с отложенными ответами,
Enter/programmatic submit, блокировку всех редактирующих controls на mobile/desktop,
сохранение ввода после отказа, обновление baseline до cleanup и новый экземпляр после
клиентского перехода. Выполняются также `create-product.mobile.spec.ts` и полный
`npm run test:e2e`; все записи используют mock API.

В old-create сценариях clock устанавливается до `page.goto`, до появления
таймеров React/Next.js; после готовности формы время останавливается для проверки
redirect timer. Каждый переход подтверждается URL и заголовком целевого экрана,
ссылка кабинета выбирается внутри `main`, восстановление черновика ожидается до ввода.
Поздний success проверяется только в том же Document и по завершению конкретного
POST: полная document navigation может отменить XHR, поэтому одного ожидания
`page.waitForResponse` после перехода недостаточно.

- **`npm audit --omit=dev --audit-level=high`** — проверка runtime-зависимостей, обязательная в Frontend CI после `npm ci`.
- **`npm run lint`** — ESLint с Flat Config (`eslint.config.mjs`) для файлов
  `.js`, `.jsx`, `.ts` и `.tsx` в `app/` и `src/`, а также `proxy.ts`.
  Даже одно предупреждение завершает команду ошибкой (`--max-warnings=0`).
  В Next.js 16 линт выполняется отдельным обязательным шагом CI.
  `eslint-suppressions.json` фиксирует существующие срабатывания четырёх новых
  диагностик React Hooks 7 по файлам и правилам. Это позволяет перенести
  Next.js без одновременной переработки guard, форм и восстановления операций.
  `incompatible-library` имеет уровень error для учёта в этом списке.
  Устраняйте срабатывания по сценариям с соответствующим E2E и сокращайте
  список командой `npm run lint -- --prune-suppressions`.
- **`npm run typecheck`** — `next typegen` и TypeScript.
- **`npm run architecture:check`** — FSD-проверка Steiger для `src`.
- **`npm run build`** — production build на Turbopack с выводом `standalone`.
- **`npm run test:smoke`** — HTTP smoke для уже запущенного приложения.
- **`npm run test:e2e`** — Playwright; без `TEST_BASE_URL` запускает dev server.
- **`npm run test:e2e:mobile`** — только curated mobile Chromium scenarios.
- **`npm run test:standalone`** — smoke и e2e на standalone build.
- **`npm run test:e2e:ui`** — интерактивный Playwright UI.

Steiger применяет к `src` recommended FSD rules, кроме
`fsd/insignificant-slice`: эвристика неприменима, поскольку фактический app
layer находится в корневом `app/`. Этот каталог не входит в автоматическую
проверку, поэтому его импорты и route-композиция проверяются вручную.

### Важно

Не выполняйте повторно дорогостоящие проверки после каждого промежуточного редактирования.
Сначала завершите логическое изменение, а затем подтвердите его один раз.

If a validation command fails, investigate the failure before rerunning it.
Do not repeatedly rerun the same expensive command without making a relevant change.

## Выбор проверок

После обновления зависимостей проверять установку через `npm ci`, runtime audit
и production build. Закреплённые версии в `overrides` обновляются вместе с
`package-lock.json`: `npm audit fix` не снимает такие ограничения автоматически.

Для большинства code changes:

```bash
npm run lint
npm run typecheck
npm run architecture:check
```

Для routes, server/client boundaries, env и production behavior дополнительно:

```bash
npm run build
```

Для auth, checkout, форм, redirects и browser behavior запускать релевантные e2e. Production-like полный прогон:

```bash
npm run build
npm run test:standalone
```

`test:standalone` копирует `public` и `.next/static` в standalone runtime,
поднимает локальный SSR API fixture и сервер приложения, запускает smoke и
оба Playwright-проекта, затем останавливает оба процесса.
На Windows `outputFileTracingIncludes` добавляет DLL Sharp в standalone-артефакт.
Fixture должен стать готов до запуска standalone: иначе в чистом checkout
копия `public` может не содержать сгенерированный raster.

### CI sharding

Frontend CI выполняет audit, typecheck, lint, architecture, production build и
Docker build в `checks`. Production standalone, static и public передаются одним
tar-артефактом четырём E2E jobs; приложение повторно не собирается.
Каждый job выполняет `npm run test:standalone -- --shard=N/4`: smoke и свою часть
обоих Playwright-проектов с прежними workers/retries. Runner принимает только
необязательный `--shard=current/total`; без него выполняется полный набор.
Jobs изолированы, поэтому порты 3010/3011 не конфликтуют. `fail-fast: false`
позволяет закончить остальные шарды при ошибке одного; итоговый gate
`Typecheck, lint, build` успешен только при успехе checks и всей матрицы.
Он сохраняет имя прежнего общего check для совместимости с защитой ветки.
Отчёты `playwright-report-N` и `playwright-test-results-N` хранятся 7 дней,
архив сборки — 1 день. После изменения состава тестов сверять `--list --reporter=json`
без shard и с каждым `--shard=N/4`: объединение ID/project должно совпадать
с полным списком без повторов. Mobile `fullyParallel: false` сохраняется.

`controls-focus` ждёт защищённую форму перед измерением контраста:
инициализация private scope может
заменить ранний DOM. Проверки контраста, focus, hover и touch target сохранены.

### Проверки тестового релиза

Для текущего стенда без реальных пользователей достаточно успешного полного
GitHub CI для проверяемой ревизии и smoke самого Docker-образа. Повторять весь
локальный E2E-набор после успешного CI без изменений кода не требуется.
После merge проверяется CI финального SHA; Git-тег и образ привязываются к нему.
Real-backend acceptance и расширенная browser-матрица ниже относятся к будущему
production; открытые backend-дефекты сохраняют свои FAIL/BLOCKED, но автоматически
не блокируют тестовый frontend-релиз. Процедура — в [deployment.md](./deployment.md).

## Smoke и E2E

Smoke находятся в `tests/smoke`, e2e — в `tests/e2e`.

`test:smoke` ожидает запущенное приложение и по умолчанию использует `http://localhost:3000`. Другой стенд задаётся через `TEST_BASE_URL`:

```powershell
$env:TEST_BASE_URL="https://test.example.com"
npm run test:smoke
npm run test:e2e
```

Локальный Playwright server можно переопределить через
`PLAYWRIGHT_WEB_SERVER_COMMAND`, порт — через `PLAYWRIGHT_PORT`. Готовность
сервера проверяется по нейтральному runtime route `/api/config`.
Порт SSR fixture задаётся через `PLAYWRIGHT_FIXTURE_API_PORT`, по умолчанию это
порт приложения плюс один. Fixture реализует подтверждённые контрактом
`GET /product/901`, `GET /product/902` (внешний товар с неограниченным остатком)
и `GET /images/metadata`; неизвестные запросы возвращают
JSON `404`. При запуске против произвольного `TEST_BASE_URL` зависящие от
fixture сценарии пропускаются, если `PLAYWRIGHT_FIXTURE_API_URL` не задан явно.

Для финансового отображения SSR fixture также предоставляет `GET /product/910`–`915`:
обычные товары и предзаказы с дробными суммами в RUB/USD/EUR.
`financial-display.spec.ts` проверяет обе карточки (каталог и собственные товары),
детали, серверные суммы checkout по fixture `POST /order/promo/preview` и диалоги
предоплаты и остатка по этой матрице. Для предзаказа checkout проверяет подсказку
о суммах в заказе. Модельные проверки покрывают нулевые, целые и дробные значения
общего formatter. Регрессия этапа B10:
`npx playwright test financial-display order-payment-model --project=chromium`.
Все данные локальные; реальные оплаты не выполняются.

Тесты с реальным backend требуют подходящих env и тестовых данных. Секреты из `.env.local` не выводятся в логи.

`safe-diagnostics.spec.ts` проверяет console arguments в development и production
на синтетических секретах в headers, body, params, вложенных details и сообщениях.
Проверяются serializer, HTTP/config/refresh failures, auth store, таймер обновления
и mutation callbacks. Console calls из `app`/`src` также исполняются отдельно
с синтетическим error для проверки всех точек вывода, включая UI handlers и boundaries;
это не браузерное воспроизведение их lifecycle. Проверки сохраняют полезные
status/code и исключают query/hash/credentials из маршрута. Backend не вызывается.

Регрессия refresh: `npx playwright test session-lifecycle refresh-queue-model admin-session-model safe-diagnostics --project=chromium`.
`session-lifecycle.spec.ts` проверяет браузерный login/refresh/logout на mock API.
`session-cross-tab.spec.ts` проверяет две вкладки одного browser context: профиль,
счётчики, повторный вход, возрастной/ADMIN-доступ, запоздалые login, refresh и чтение,
сохранение ввода при refresh того же аккаунта, отказ localStorage и смену
аккаунта во время сохранения настроек.
`refresh-queue-model.spec.ts` исполняет настоящие session store/API, token manager
и Axios interceptors с управляемыми promises, таймерами и mock transport:
общий timer/init/401 refresh, поздний success/error после logout/login,
timeout/abort первого и ожидающих запросов, продолжение живой очереди,
поздний 401 и независимость pending refresh разных поколений, смена credentials
при чтении снимка и в ожидании блокировки записи. Проверяются
токены, состояние, таймеры и фактическое число отправок, включая POST.
Это не проверка реального backend.

Stage 04: `npx playwright test auth-boundaries session-lifecycle auth-return-path refresh-queue-model safe-diagnostics admin-session-model --project=chromium`;
существующие диалоги: `npx playwright test auth-dialogs.mobile --project=mobile-chromium`.
`auth-boundaries-model.spec.ts` проверяет lifecycle с отказами get/set/remove
и доступа к storage, memory fallback, отсутствие unhandled rejection и секретов
в persistence; также матрицу некорректных 403/429 для login/verify/resend,
включая NaN/Infinity и корректные специальные ошибки.
`auth-boundaries.spec.ts` проверяет browser cookies и auth при отказах storage,
восстановление после ошибок, нулевой/дробный cooldown, resend и verify на mock API.

Регрессия Stage 05: `npx playwright test http-preparation session-lifecycle refresh-queue-model safe-diagnostics auth-boundaries --project=chromium`.
`http-preparation-model.spec.ts` исполняет настоящие Axios interceptors с
управляемыми fetch/body promises и таймерами: deadline, отмена transport,
single-flight config, повтор после ошибки, отклонение невалидного URL,
защита кэша от позднего ответа, независимая отмена consumer, dev fallback/SSR
и неизменный адрес leader/queue при replay для absolute/root-relative base.
`http-preparation.spec.ts` проверяет восстановление login после timeout config
и конкурентный refresh через same-origin proxy в браузере на mock API.

## Каталог нового backend

`catalog-sort.spec.ts` проверяет шесть сортировок с desktop- и mobile-управлением,
новый обход при возврате к прежним сортировке, цене или поиску, отмену запросов
и использование SSR-выдачи категории 930 только для исходного ключа.
Успешный SSR главной проверяется отдельным запуском с включённой SSR-фикстурой
главной. Обычный запуск сохраняет сценарии восстановления после ошибки SSR.

```powershell
$env:PLAYWRIGHT_HOME_CATALOG_FIXTURE = "1"
npm run test:e2e -- catalog-sort --project=chromium --grep "guest home hydrates"
```

`infinite-recovery-model.spec.ts`
проверяет тела последовательных запросов, граничные значения курсора, окончание
выдачи и запоздалый ответ при смене параметров.

`product-search-session.spec.ts` проверяет отсутствие `includeAdult`, bearer
header для авторизованного поиска, гостевую выдачу, ответы для несовершеннолетней
и взрослой mock-сессий, недействительный токен и обновление кэша после входа
и смены аккаунта. `adult-category.spec.ts` и мобильный сценарий категорий
проверяют локальное предупреждение без передачи возрастного флага серверу.

`product-detail-access.spec.ts` проверяет публичные HTML/metadata/RSC,
загрузку карточки 18+ после инициализации сессии, вход с возвратом, повтор
после ошибок, изоляцию при смене аккаунта и истечении сессии, перепроверку
после смены категории и переходы между карточкой и checkout по истории внутри
документа. Синтетические `pagehide` и `pageshow` проверяют скрытие карточки и
чтение текущих cookie при восстановлении документа. Галерея проверяется с
прямыми URL для закрытой карточки и с `srcset` оптимизатора для обычной.
Нативное восстановление из bfcache остаётся непроверенным. В пробе Edge
браузер повторно загрузил документ по сети. В смежном сценарии
`mobile overlays stay accessible and close without losing the page` ожидание
диалога «Категории» падало в общем и изолированном прогонах.

Сценарии v1.43 в `product-detail-access.spec.ts` проверяют bearer для трёх
вариантов изображения, Blob URL вне публичного оптимизатора, очистку при
выходе, изоляцию подсказок при смене аккаунта и отбрасывание устаревшего
розыгрыша после 403 и переходов по истории. Границы розыгрышей проверяются
в `giveaway.spec.ts` и `giveaway-boundary.spec.ts`. Эти сценарии используют
фикстуры. Локальная QA-01 подтвердила CORS refresh на реальном v1.43.
Контракт описан в [API и авторизации](./api-and-auth.md#карточка-товара-и-серверный-доступ-18).

`admin-product-card.spec.ts` проверяет вход в ADMIN-редактор из витрины,
смену категорий с контрольным чтением, возврат и ограничения 18+.

`external-purchase.spec.ts` покрывает покупку `EXTERNAL_PRODUCT` из поиска
и избранного, отсутствие внешнего перехода, гостевую авторизацию, запрет
покупки своего товара и SSR-детали с `count=null`. `checkout-stock.spec.ts`
проверяет изменение количества без лимита, доставку разных продавцов и
создание обычного заказа на внешний товар; ошибка `PRODUCT_NOT_PURCHASABLE`
остаётся обрабатываемой без предложения перейти в Telegram. Read-only
управление внешними товарами проверяется в `user-products-stock.spec.ts`.
Все операции записи в этих сценариях выполняются на mock API.
`checkout-preorder.spec.ts` также проверяет внешний товар с предоплатой и без неё: предварительные суммы и payload создания заказа. `order-payment-model.spec.ts` и `order-payment.spec.ts` проверяют готовые суммы заказа при количестве больше одного и намеренно отличающихся полях товара, в том числе на мобильном viewport. `order-details.spec.ts` проверяет тексты подтверждения и перечитывание обоих вариантов следующего статуса.

## Accessibility и touch

Playwright-регрессия для accessibility проверяет:

- видимые labels auth-полей, программную связь ошибок, пять именованных OTP
  inputs и динамические имена password visibility;
- keyboard-управление avatar upload/delete, счётчиками количества, очисткой
  цены, fullscreen-галереей и раскрываемыми settings cards;
- отсутствие вложенных `button` в изменённых составных controls и нативные
  disabled-состояния;
- mobile touch targets самостоятельных controls не меньше `44×44 px`;
- размеры application shell: compact top bar `56 px`, medium top bar `64 px`,
  desktop header `119 px`; safe-area inset добавляется поверх этих значений;
- нижнюю навигацию `64 px` плюс `safe-area-inset-bottom` и отсутствие
  перекрытия последнего доступного элемента страницы.

ESLint требует явное accessible name у `IconButton`. Общего automated
accessibility scan (например, axe по матрице routes/states) пока нет.

## Mobile application shell

`theme-colors.spec.ts` проверяет на `320/393/1280 px` контраст гостевых кнопок,
подсказок, ссылок, подписей шапки и фокуса; активный цвет мобильной навигации
после CSS cascade; различимые обычную покупку и голубой предзаказ, их hover
и открытие гостевого диалога. Проверяются отсутствие переполнения кнопки
предзаказа и пересечения его бейджа с избранным. API каталога подменяется fixture-данными.
Это адресные regression checks, а не полный accessibility scan сайта.
Warning-сценарии дополнительно проверяют тёмный текст бейджей и кнопок
продления, hover, а также янтарные акценты и читаемые счётчики в сводках
«Покупок» и «Продаж». Подтверждение продления в тесте не отправляется.

`mobile-chrome-model.spec.ts` table-driven тестом проверяет pathname resolver:

| Маршруты                                                                  | Mobile chrome | Bottom nav | Mobile footer |
| ------------------------------------------------------------------------- | ------------- | ---------- | ------------- |
| `/`, `/catalog/search`, `/catalog/category/**`, `/favorites`, неизвестный | browse        | да         | да            |
| `/sellers/**`                                                             | context       | да         | да            |
| `/catalog/:id/detail`                                                     | context       | нет        | нет           |
| `/dashboard/**`                                                           | account       | да         | нет           |
| create/edit product, авторизованный `/checkout`                           | focused       | нет        | нет           |
| гостевой `/checkout` после инициализации сессии                           | browse        | да         | нет           |
| `/auth/login`, `/auth/register`                                           | auth          | нет        | нет           |
| about, contacts и legal routes                                            | context       | нет        | да            |

Model-тест также фиксирует приоритет create/edit перед общим dashboard matcher,
category перед динамическим product detail, fallback для Back и нормализацию
trailing slash.

На гостевом `/favorites` mobile footer сокращён до контактов, юридических ссылок
и копирайта. `guest-shopping.mobile.spec.ts` проверяет оба гостевых экрана на
`320/375/393/599/600/768/899/900/1280 px`: заголовки, отсутствие overflow,
размеры кнопок, доступность перехода в каталог над нижней навигацией, active state,
отсутствие hydration errors и сохранение desktop-композиции.
`auth-return-path.spec.ts` проверяет на `393/1280 px` возврат в корзину и избранное
после переключения login/register, входа и регистрации с подтверждением почты.
Запросы авторизации и регистрации подменяются mock API. Негативные model cases
покрывают внешние URL, backslash, закодированные варианты, нормализацию пути и
auth loops; browser case проверяет удаление небезопасного redirect при переходе
между формами.

Для корневого `/dashboard` resolver отключает отдельное меню разделов;
на вложенных account-маршрутах оно остаётся доступным.

Browser-регрессия mobile shell должна выполняться на `320`, `393`, `599`,
`600`, `768`, `899` и `900 px` и проверять:

- top bar, footer, нижнюю навигацию и active state по route-матрице;
- размеры `56/64/119 px`, CSS offsets и safe areas;
- отсутствие horizontal overflow и перекрытия контента;
- fullscreen search без категорий, сохранение query и keyboard navigation;
- categories dialog с поиском сверху, drill-down, Back/Escape, retry и возврат
  фокуса;
- отсутствие hydration mismatch и desktop-регрессию header, inline search и
  categories drawer.

Safe-area сценарии используют `Emulation.setSafeAreaInsetsOverride`. Нижняя
навигация не должна запускать order/product запросы только ради profile badge.

`mobile-categories.mobile.spec.ts` проверяет загрузку taxonomy, error/Retry,
empty state с доступным поиском, переход в leaf-category и progressive link
при modified click, а также отступы age gate и прокрутку на коротком экране.
Сценарии shell также покрывают Back/Forward внутри меню,
закрытие desktop overlays при переходе ниже `900 px` и повторный вход после
выхода через мобильное меню профиля.

`dashboard-home.mobile.spec.ts` покрывает прямые ссылки главного кабинета и их
порядок, доступность навигации при загрузке/ошибке профиля и retry, отсутствие
мобильных плиток и прогресса, пустые и неполные данные рейтинга. Проверяются
touch targets, keyboard focus, отсутствие overflow на граничных ширинах,
desktop-композиция, сохранение ввода при resize, возврат и сохранение формы
через mock API, выход и свежие данные после повторного входа. На `393×727`
профиль и первые четыре ссылки должны помещаться над нижней навигацией;
последняя кнопка должна быть доступна после прокрутки.

## Настройки и безопасность

Мобильные настройки и безопасность проверяются в
`settings-security.mobile.spec.ts` с mock API из `helpers/settingsAccount.ts`:

- четыре видимые вкладки, текущий заголовок, активный «Профиль» и сохранённое
  меню вложенного маршрута; отсутствие overflow на `320/393/599/600/768/899/900 px`;
- skeleton, ошибка и retry адресов, доставки, оплаты, связи и справочника валют;
  пустые данные отличаются от ошибки, запись незагруженной формы недоступна;
- сохранение ввода между вкладками, при resize и фоновом refetch; частичный
  успех, повтор только оставшихся изменений и отсутствие дублирующего create
  после ошибки итогового чтения;
- disabled controls при сохранении, пометка удаления, работа панели сохранения
  над нижней навигацией, адресный CRUD с подтверждением удаления;
- password autocomplete, постоянное требование к паролю, keyboard visibility,
  `44×44 px` для иконок, валидация, ошибка с сохранением ввода и очистка после успеха.

Смена пароля и запись настроек в этих сценариях выполняются только на mock API.
Реальные клавиатуры и password managers требуют отдельной проверки на устройстве.

`settings-empty-lists.spec.ts` проверяет доменные `404` при отсутствии реквизитов
и контактов: доступную пустую форму, создание первой записи, её загрузку после
перезагрузки страницы и удаление последней записи. Отдельно проверяются
`401`, `403`, посторонний `404`, `500` и сетевая ошибка: форма не открывается
для редактирования, повторная загрузка восстанавливает сохранённые настройки.
Все записи выполняются на mock API.

## Серверный checkout F15–F16

QA-06 в `checkout-cart.mobile.spec.ts` задерживает ответы preview и сравнивает
координаты счётчика и строки суммы в пределах ширины экрана. Проверяются
изменение количества, ввод, применение и удаление промокода, ошибка, повтор
расчёта, исключение позиции и длинные серверные суммы разных валют.

F15–F16 используют `checkout-submit-model`, `checkout-submit-lifecycle` и
регрессии `checkout-delivery-groups`, `checkout-address`, `checkout-stock`,
`checkout-preorder`, `checkout-cart.mobile` и `payment-lifecycle`. Фикстуры
проверяют тело и заголовки checkout, порядок позиций, точность денежных строк,
повтор с тем же UUID, ошибку чтения после POST и повторное согласие при stale.
Гонки выхода и смены аккаунта воспроизводятся остановкой между записью
IndexedDB и отправкой. Ручная сверка снимает отметку без отправки заказа.
Финальное ревью также проверяет отказ чтения, записи и очистки IndexedDB, ручную сверку
при утрате тела, запоздавшие ответы BOOKED и refresh после выхода, пропущенное
межвкладочное уведомление и повреждённый ID, округляемый JSON.parse.

Для серверной приёмки нужен изолированный Java `v1.43` с подтверждённым digest,
активным checkout-контрактом и успешной Flyway V1.36. На QA-FINAL-B2 проверен
профиль `default`. После подготовки DEV из раздела выше запускать
`npm run test:integration:real -- checkout-promo --reporter=list --output=test-results/f15f16-java`.
Для исторических скидок и групповой отмены запускать
`npm run test:integration:real -- qa-final-b2 --reporter=list`.
Для отдельного локального стенда задать `FIGURZILLA_DEV_BACKEND_CONTAINER` и
`FIGURZILLA_DEV_BACKEND_PORT`. Нужны три разные синтетические учётные записи,
адрес покупателя и доставка продавца. Набор проверяет соответствие порта контейнеру
перед запросами.
Для `qa-final-b2` при использовании новых синтетических ролей передать их ID
через `B2_BUYER_ID` и `B2_SELLER_ID`, а данные входа — через существующие
переменные окружения harness. Короткая история заказов позволяет проверить
браузерные сценарии без задержек больших списков DEV.
Для жизненного цикла F19 запускать
`npm run test:integration:real -- qa-final-b3 --reporter=list`. Набор определяет
ID участников через профиль, проверяет расчёты и контрольные GET обеих ролей,
создаёт синтетические платёжные доказательства только для платных заказов.
Проверка scheduler рассчитана на локальный PostgreSQL в контейнере
`postgres-with-cron`: перед изменением `created_at` проверяются маркировка,
участники, ID собственных заказов и отсутствие чужих просроченных броней.
Она ожидает автоматические циклы scheduler, поэтому занимает до 13 минут.
Отдельная браузерная проверка устаревшей отмены и активной корзины ждёт
ещё один автоматический цикл (до 7 минут).
Manifests сохраняют ID, значения расчёта, версии условий, статусы и остатки;
созданные этим прогоном промокоды отключаются при завершении сценария.
Отдельно проверять реальные корзину, заказы и остатки
после конкурентного replay и отказа одной позиции, а также браузерный refresh
из origin checkout. При конфликте или утрате снимка поддержка сверяет результат
по покупателю и UUID через доступные оператору серверные данные. Покупатель
может завершить сверку только после её подтверждения. Результаты фикстур и
реального API фиксируются отдельно.

## Новый адрес в checkout

`checkout-address-model.spec.ts` проверяет однозначное сопоставление нового
активного адреса с вводом, нормализацию пробелов/регистра, исключение старых и
удалённых адресов, отсутствие выбора по порядку или максимальному ID.

`checkout-address.spec.ts` с mock API покрывает создание первого и дополнительного
адреса, отмену без потери выбора товаров/доставки/комментария, точные payload
адреса и заказа, блокировку оформления во время сохранения и перечитывания,
сохранение ввода после отказа `POST`, повтор только `GET` после подтверждённого
создания и ошибки загрузки, возврат к списку без сохранённого выбора после
ошибки перечитывания, ручной выбор при неоднозначном результате и форму без
горизонтального overflow на viewport `393×727`.
Правила сценария описаны в [api-and-auth.md](./api-and-auth.md#адрес-доставки-в-checkout).

## Мобильная корзина и доставка

`checkout-cart.mobile.spec.ts` проверяет карточки на ширинах
`320/375/393/599/600/768/899/900/1376 px`: отсутствие horizontal overflow,
длинные названия, суммы предзаказа и touch targets. Проверяются независимые
способы доставки продавцов, применение и отмена черновика, Escape и возврат
фокуса, сохранение выбора при resize и исключении товаров, суммы доставки,
loading/error/retry/empty и единственный бесплатный способ. Коррекция остатка
проверяется через mock `PUT` и контрольное чтение корзины; исключение товара
с нулевым остатком не отправляет изменение количества.

Существующие `checkout-address.spec.ts` и `checkout-delivery-groups.spec.ts`
выбирают доставку через новый диалог и продолжают проверять сохранение выбора
и соответствие `transferId` продавцу при оформлении.

## Мобильные покупки, продажи и создание товара

`orders.mobile.spec.ts` проверяет единственный список и приоритет заказов, быстрые
фильтры обеих ролей, применение/отмену/сброс фильтров, empty/loading/error/retry,
полное название в деталях и историю с `null`-комментарием. Проверяются ширины
`320/393/599/600/768/899/900`, отсутствие overflow, первый action над нижней панелью,
touch targets и keyboard focus. `order-details-model.spec.ts` дополнительно
проверяет мобильный приоритет и фильтр подтверждений без изменения входного массива.

Регрессия `AWAITING_PAYMENT_APPROVAL` покрыта в `order-details-model.spec.ts`,
`order-details.spec.ts`, `orders.mobile.spec.ts` и `admin-extended.spec.ts`.
Моки проверяют смешанные списки, активную сводку, ролевые фильтры, этап перед
сборкой, историю и предыдущий статус обращения, а также доступность действий.

`create-product.mobile.spec.ts` проверяет поиск и множественный выбор категорий
с подтверждением, сохранение значений при resize, расположение цены и валюты,
панель публикации и переход к незаполненному полю. Mock API покрывает публикацию
обычного товара и предзаказа, сохранение ввода после ошибки, загрузку/удаление фото,
восстановление черновика и retry фото, отказ localStorage, retry категорий и
подтверждение очистки с возвратом без потери данных. Уведомление об ошибке не должно
перекрывать повторную публикацию. Мутации выполняются только на mock API.

`mobile-chrome-model.spec.ts` фиксирует заголовки покупок, продаж и создания,
сохраняя прежние правила «Моих товаров» и редактирования. Регрессия shell и
авторизованных контролов проверяется существующими `mobile-rendering.mobile.spec.ts`
и `accessibility-authenticated-controls.spec.ts`. Реальную экранную клавиатуру
и поведение Safari следует дополнительно проверять на устройстве: resize Chromium
не заменяет такую проверку.

## Order flow: этапы 1–5

Регрессия Stage 08: `checkout-submit-model.spec.ts`, `checkout-submit-lifecycle.spec.ts`,
`checkout-stock.spec.ts`, `checkout-address.spec.ts`, `checkout-delivery-groups.spec.ts`.
Lifecycle-тесты исполняют hook с настоящими QueryClient, scope и quantity store:
отложенный ответ, повторный submit/remount, смена сессии, неизвестные исходы,
проверка свежего snapshot и повтор только отказавших позиций.
Браузерные mocks проверяют явный пустой выбор после refetch/изменения количества,
удаление последнего выбранного товара, потерю ответа принятой записи, 5xx,
смешанный результат и блокировку повторного оформления после возврата из покупок.
Сценарий разрешённого Retry использует доменный отказ `400 + COUNT_INVALID`;
500 больше не моделирует заведомо безопасный повтор. После этапа выполняется
полный e2e, а также lint, typecheck, architecture:check, build и HTTP smoke.

Изменения финансового отображения и lifecycle заказа проверяются на трёх уровнях.

Model/contract tests должны покрывать:

- обычный заказ, предзаказ и `EXTERNAL_PRODUCT` с количеством `1` и больше `1`, с предоплатой и без неё;
- серверные строки товаров, доставки, итога, подтверждённой оплаты и остатка, включая частичный расчёт, нулевую доставку и версию 0;
- точное форматирование больших сумм, валюты и scale, режим чтения старых заказов и known=false;
- точное сравнение остатка с итогом и сохранение независимых сумм при повреждении поля;
- смену условий во время ORDER-upload и конфликт условий с перечитыванием без повторного POST;
- выбор цепочки по `order.prepaymentAmount`, а не `availability`, и отсутствие повторного умножения серверных сумм;
- активные статусы, включая `AWAITING_PREPAYMENT_APPROVAL`;
- ISO 8601, текущий `DD.MM.YYYY HH:mm:ss` и невалидные даты, одинаковый порядок при сортировке и отображении;
- единое правило safe tracking URL: только абсолютные HTTP/HTTPS адреса.

Playwright с mock API должен проверять:

- скрытие реквизитов и копирования при сбое обновления, смене статуса и противоречивом остатке, а также восстановление после успешного чтения;
- сохранение административного комментария при фоновом изменении статуса, запрет устаревшей отправки и изоляцию черновика заказа;

- суммы, количество и тексты обычного заказа и предзаказа в checkout, карточках, деталях, оплате и отправке;
- описание последующих платёжных этапов после checkout любого товара с предоплатой;
- для полной оплаты — loading, error с retry, empty, один и несколько платёжных счетов; автоматический выбор единственного счёта и обязательный ручной выбор из нескольких;
- ошибки `403`, `409`, `500` и network failure на действиях этапов 2–5 без закрытия диалога и потери введённых данных;
- перечитывание заказов после сетевой ошибки с неизвестным результатом без имитации успешного перехода;
- один денежный POST при потере ответа, повторном открытии и проверках прежнего статуса или другого чека;
- один upload и один POST при HTTP 200 с пустым телом, `null`, чужим или строковым ID, в том числе после повторного открытия и контрольного GET;
- позднее получение чека по ID и новой записи нужного этапа в истории, отсутствие записей попыток при просмотре 100 заказов;
- скрытие реквизитов, копирования и выбора файла в повторно открытой форме во время общей отправки;
- сохранение блокировки после позднего HTTP 503 и изоляцию попыток оплаты и предоплаты при смене сессии;
- один POST продавца при двух быстрых нажатиях, Escape, клике по фону и повторном монтировании формы;
- покупательские POST /payments/prepayment и /payments/full с точной версией, без старых денежных переходов; предоплату без реквизитов и ручной повтор с сохранённым imageId после доказанного отказа;
- отсутствие DELETE ORDER при замене/закрытии/ошибке; после upload разрешено локально отказаться от черновика; повторное использование при изменении суммы требует явного подтверждения;
- блокировку status request для невалидного tracking URL.

Для изменений order flow выполняются:

```bash
npm run lint
npm run typecheck
npm run architecture:check
npm run build
npm run test:smoke
npm run test:e2e
```

Перед полным `npm run test:e2e` допустим запуск релевантных Playwright specs для быстрого feedback. `test:smoke` требует уже запущенное приложение, как описано выше.

Тесты checkout с фикстурами проверяют три службы, границы адреса, отдельные
форматы доставки, общий массив для товаров разных продавцов, неполный ответ
с ID, ошибки остатков и потерю ответа. Успешный запрос убирает подтверждённые
позиции, ошибка сохраняет корзину. Покупки, продажи и заказы агента проверяют
сохранённые службу и адрес при отсутствии цены доставки и логотипа.
Регрессии с задержанным BOOKED проверяют редактирование количества и выбора,
возврат к исходному количеству, добавление другой позиции и сверку с GET,
временно пропустившим изменённую строку. Отдельно проверяются общая ошибка
пакета, поздний отказ после смены аккаунта и черновик адреса в обоих режимах.

На staging с реальным backend отдельно проходят обычный заказ и предзаказ с количеством больше одного по цепочке от `BOOKED` до `COMPLETED`. Проверяются роли, условный результат этапа 2, финансовый snapshot, даты с timezone, lifecycle остатка `PREORDER`, обязательность и приватность payment proof, object-level доступ к реквизитам и отсутствие дублей заказа после timeout/retry. Credentials, содержимое реквизитов и подтверждений оплаты не выводятся в отчёты и логи.

Эта матрица подтверждает только этапы 1–5. Пункты 6–7 открытия и завершения спора потребуют отдельного acceptance.

## Границы текущего набора

Состояние на 2026-09-08:

- набор включает HTTP smoke, desktop Playwright, model/contract tests и
  curated mobile Chromium scenarios;
- browser projects: Desktop Chrome и `mobile-chromium` на профиле Pixel 5
  (`393×727`, mobile UA, touch);
- `*.mobile.spec.ts` запускаются только в mobile project; desktop suite в нём
  не дублируется;
- mobile rendering покрывает SSR без JavaScript, hydration diagnostics,
  route-aware shell, сохранение DOM/state на `599/600`, `899/900`,
  `1375/1376`, смену ориентации, safe areas, horizontal overflow и overlay
  interactions;
- целевой `mobile streamed SSR fallback exposes progressive navigation without JavaScript`
  с SSR fixture проверяет именованную ссылку на главную и загрузку mobile logo
  без привязки к generated hash, затем навигацию, skeleton и его геометрию;
- проверки холодной загрузки шапки в `mobile-rendering.mobile.spec.ts` ожидают
  lossless `logo-mobile*.webp` (44/88/132 px для DPR 1/2/3) на мобильных
  и `logo-desktop.webp` на десктопе, без загрузки
  логотипа другого варианта шапки;
- Lab CLS вычисляется через `PerformanceObserver` по session-window алгоритму;
  CI gate — `≤0.1`. LCP и transfer size сохраняются как диагностика, но пока
  не имеют hard budget;
- standalone-прогон 2026-07-28 дал CLS `0` для `/about` под Slow 4G /
  CPU ×4 и CLS `0` для fixture product detail. Диагностические значения этого
  запуска: LCP `784 ms` / transfer `447,368 B` для `/about` и LCP `224 ms` /
  transfer `626,659 B` для product detail; это локальные Lab-данные, не
  production field p75. Внешний тег Яндекс Метрики в E2E заменяется локальным
  пустым ответом и в transfer size не входит;
- browser-сценарии в основном подменяют API и auth cookies;
- session lifecycle покрывает initialization, login/logout, общий refresh для
  конкурентных `401`, один retry и redirect при refresh failure;
- часть `*.spec.ts` является model/contract tests без browser flow, но запускается через Playwright;
- browser API по умолчанию остаётся недоступным `127.0.0.1:9`, а SSR success
  product detail проверяется локальным fixture; real-backend сценарий не
  проверяется;
- coverage threshold, Firefox/WebKit и automated accessibility gate отсутствуют;
- CI публикует отдельные отчёты и test-results каждого shard с retention `7` дней.

Lab CLS не заменяет production field p75. Набор хорошо ловит frontend
regressions, но не является production acceptance.

## Release acceptance на staging

Перед полноценным production с реальными пользователями один release candidate должен пройти на staging с совместимым backend и изолированными тестовыми данными:

1. register с юридическим уведомлением и ссылками, verify, login, refresh, logout и password reset;
2. seller settings с success, empty и каждой ошибкой загрузки;
3. create/edit обычного, preorder и external товара без потери contract fields;
4. image upload и приватный доступ к payment proof;
5. cart, остатки, доставка по продавцам и полный checkout;
6. buyer/seller order lifecycle, payment, shipping, cancel, review и role-based details;
7. timeout/retry/idempotency и запрет покупки собственного товара на backend;
8. anonymous adult product на главной, search, seller, related, direct detail и sitemap;
9. auth redirect sanitizer, session teardown и отсутствие cross-account cache/draft;
10. HTTP status, canonical и `noindex` для invalid/private/adult routes.

Минимальная browser-матрица публичного релиза:

- desktop Chromium;
- mobile Chromium на поддерживаемом viewport;
- WebKit/Safari для критичных buyer/auth flows;
- automated accessibility scan плюс keyboard smoke;
- отдельный mobile/desktop performance замер.

Результат staging acceptance должен быть привязан к Git SHA и immutable image digest. Без этой связи локальный или CI-прогон не является доказательством готовности конкретного production artifact.

## Границы редактора

`product-edit-access.spec.ts` проверяет принадлежность товара, авторизованные
detail/metadata, повторное редактирование после смены категории, отказы API,
отсутствие чужих операций записи и смену аккаунта в соседней вкладке.

Stage 11 проверяется `product-form-mapping`, `product-contract-v129`,
`editor-boundaries-model`, `editor-boundaries` и `route-boundaries` specs.
Они покрывают edit count 0/null/положительный, nullable admin prepayment → 0,
дробные и невалидные деньги/счётчики, loading/missing/mismatched edit target,
отсутствие неправильных GET/PUT и нормализацию admin page/agent.
`route-boundaries` проверяет SSR без JavaScript, metadata/noindex и фактический
HTTP status; 200 допустим для streamed not-found, 404 до начала потока.
Временный core/metadata отказ проверяется отдельно от отсутствующего товара.

SSR fixture содержит товары 920 (core 404), 921 (503), 922 (metadata 404),
923 (успех без изображений); `/__test/requests` предоставляет счётчики запросов
только тестового сервера. HTTP smoke использует успешный fixture product 901.
При внешнем `TEST_BASE_URL` для route specs нужно дополнительно задать
`PLAYWRIGHT_FIXTURE_API_URL` на этот локальный fixture; иначе они пропускаются.
Проверки этапа: lint, typecheck, architecture:check, build, HTTP smoke и указанные
specs; admin/dashboard/auth regression выполняется по общей матрице выше.

## Уход из dirty-форм

Stage 17: `unsaved-changes.spec.ts` проверяет add/edit адреса, профиль,
настройки, пароль и edit товара на mock API: Link header/bottom navigation,
локальный Back/Cancel, браузерные Back/Forward и reload, accept/cancel,
сохранение ввода/фото/URL, image-only dirty, блокировку upload/save и отсутствие
предупреждения после сохранения, программный поиск из header и закрытие
категорий без потери формы. `image-identity.spec.ts` явно подтверждает уход
для проверки освобождения blob URL edit; `product-publication.mobile.spec.ts`
дополнительно проверяет Back/Link при pending edit, `dashboard-home.mobile.spec.ts`
подтверждает отмену правок перед повторным открытием профиля. Проверяется отсутствие чувствительного ввода
в localStorage, sessionStorage и history state. Сценарии профиля и товара
покрывают мобильную геометрию; полный e2e включает существующие mobile specs.
`avatar-replacement.spec.ts` проверяет блокировку Back во время upload и
подтверждённый discard после завершения; прежний Back с pending больше не
размонтирует редактор. Проверки поздних upload/reset/смены scope остаются
в `avatar-upload-model.spec.ts`.
После этапа обязательны lint, typecheck, architecture:check, build,
HTTP smoke на запущенном приложении и полный `npm run test:e2e`.

## Корзина на карточках

Stage 21: `cart-card-work-model.spec.ts` проверяет одного владельца проекции,
80 query observers/два membership consumer на 40 карточек, cached mount,
одинаковый snapshot, ручное подтверждение без карточек, смену scope и teardown.
Hooks чтения исполняются с контролируемыми query/React adapters; QueryClient,
QueryObserver, quantity store и lifecycle mutation настоящие. Отдельный
`cart-quantity-store-model.spec.ts` фиксирует no-op и восстановление validation
при прежних counts, сохраняя проверки revisions/rollback.

Сравнение исполнения исходных hooks до/после для 40 карточек (80 consumers):
effects синхронизации 80 → 0, reconciliation первого snapshot 80 → 1,
quantity reads для totals 6400 → 0, чтения price для totals 3200 → 0.
Persist writes 0 → 0: persistence уже удалён в Stage 06. Это счётчики работы
в модельном прогоне, без утверждения выигрыша в миллисекундах.

`checkout-stock.spec.ts` дополнительно проверяет 40 карточек в браузере:
общие подтверждённые counts, один initial GET, rollback, stock limit и logout.
Существующие сценарии покрывают delayed PUT/GET, переход из каталога и retry
stock validation; `private-data-model.spec.ts` и `private-data.spec.ts` — изоляцию
при смене аккаунта. Запуск: `npx playwright test cart-card-work-model
cart-quantity-store-model checkout-stock private-data --project=chromium`;
также `checkout-cart.mobile.spec.ts` в `mobile-chromium`.
Обязательны lint, typecheck, architecture:check, build и HTTP smoke.
Все записи используют mock API, реальный backend не проверяется.

## Documentation-only

Если менялись только Markdown-файлы, достаточно проверить diff, ссылки и соответствие коду. Полный test suite не требуется.

## Локальные артефакты и очистка

`.next/` и `tsconfig.tsbuildinfo` пересоздаются инструментами; очищать их можно
при остановленных dev/build/test-процессах. После удаления `.next/` перед
production-like запуском требуется `npm run build`.

`playwright-report/` и `test-results/` содержат результаты последнего прогона.
Перед очисткой сохранять нужные отчёты. При уборке 29.10.2026 эти каталоги
и `debug.log` перенесены без изменения содержимого в родительскую папку
`../.local/artifacts/frontend-cleanup-2026-10-29/`, вне frontend-репозитория.

`.cache/` содержит в том числе manifests и свидетельства проверок, на которые
ссылаются документы. Не удалять её целиком как обычный кеш; сначала сверять
ссылки и сохранять необходимые материалы. Локальные архивы не входят в clone
репозитория и сами по себе не подтверждают прохождение нового прогона.

## Владение приватными данными

Stage 09: `npx playwright test image-identity order-payment private-data-model --project=chromium`
и `npx playwright test create-product.mobile --project=mobile-chromium`.
`image-identity.spec.ts` проверяет пропуски первой/средней metadata, точные image IDs
в PUT/DELETE, блокировку upload при failed/pending restore, retry, очистку с поздним
restore, пустые/невалидные upload-ответы и владение blob URL при edit/create unmount.
`order-payment.spec.ts` также проверяет отказ невалидного upload и повтор того же файла
с единственным валидным ID в payment payload. API подменён; реальные файлы и платежи
на backend не создаются.

`private-data-model.spec.ts` исполняет lifecycle subscription, настоящие TanStack
mutations и hooks с управляемыми promises: logout/expiry/A → B, сохранение scope
при refresh, поздний GET, optimistic rollback, ручной refresh корзины и запрет
отправки операции старого scope. `private-data.spec.ts` проверяет в браузере
профиль B после выхода A, отсутствие чужого и legacy draft при reload,
сохранение ввода после refresh и очистку при автоматическом завершении.
`create-product.mobile.spec.ts` использует draft с подтверждённым owner.
Все API в этих сценариях подменяются; реальный backend не проверяется.

## Согласия при регистрации

`registration-flow.spec.ts` проверяет число и payload браузерных запросов
регистрации и resend, конфликт email на desktop и mobile, повтор после отказа,
возврат к подтверждению без регистрации, cooldown и дневной лимит, а также вход
с `WAITING_VERIFY` и подтверждение по возвращённому ID. Все запросы подменяются.

`registration-consent.spec.ts` проверяет два изначально выключенных обязательных
чекбокса только на регистрации, отдельные ошибки и их снятие с клавиатуры,
сохранение ввода, отсутствие запроса без обоих согласий и единственную отправку
с неизменённым payload. Сохранены проверки подтверждения email, оформления
юридических ссылок и открытия документов в новых вкладках без переключения согласий.
Проверки геометрии и снимки формы выполняются при ширине 1280 и 393 px.
Запуск: `npm run test:e2e -- tests/e2e/registration-consent.spec.ts --project=chromium`.

## Отзыв по заказу

Запуск `npm run test:e2e -- order-review controls-focus open-forms --project=chromium`.
`order-review-model.spec.ts` проверяет сочетания роли, статуса и полей отзыва,
включая старые ответы. `order-review.spec.ts` проверяет публикацию из `FAILED`
без комментария при ширинах 1280 и 393 px, защиту при задержке записи,
восстановление доступа после обоих конфликтов, таймаут с записью и без неё,
сбой контрольного чтения, поздний GET и смену аккаунта. `product-reviews.spec.ts`
проверяет пустой, пропущенный и `null`-комментарий на 393 и 1280 px.
В браузерных сценариях API подменяется.

Регрессии F05-C в seller-payment-review и seller-review-evidence-model независимо меняют чек, историю, баланс и статус. Проверки версии используют сырой JSON списка заказов, включая дробь, округляемую JavaScript.

В `payment-review-finance.spec.ts` обе роли проходят проверку расхождения суммы до POST и контрольные GET при уменьшении подтверждённой предоплаты. Модельные сценарии охватывают промежуточные решения и совпадающие номера заказов разных агентов.

Регрессии F05-D в `admin-payment-review.spec.ts` и мобильном сценарии проверяют административные URL, тела и количество POST. Фикстура позволяет независимо менять серверный заказ, расчёт, изображение, автора и историю, задерживать ответ и имитировать потерю связи. В `admin-payment-review-cache-model.spec.ts` наблюдатели считают контрольные GET для общей страницы, агента и участника и проверяют изоляцию чужих ключей.

В `payment-lifecycle.spec.ts` покупатель, продавец и ADMIN работают с одним заказом в отдельных браузерных контекстах. Сценарии начинаются в checkout и заканчиваются доступностью отзыва. Фикстура принимает запись с ожидаемой версией, ведёт общую историю и выдаёт предопределённые денежные строки. Отдельные тесты задерживают конкурирующие запросы до получения обоих решений или до изменения доставки. Для проверки транзакций БД нужен отдельный прогон на изолированном Java-стенде с профилем `legacy`.

При проверке платежей в Firefox и WebKit используйте локальный порт фикстуры, разрешённый браузером. Для версий заказа и числовых полей истории необходима поддержка `JSON.parse` с `reviver.context.source`. Нативная поддержка начинается с Chromium 114, Firefox 135 и Safari/iOS 18.4. На более раннем движке проверьте, что при недоступной исходной записи версии интерфейс блокирует отправку. [Данные совместимости MDN](https://github.com/mdn/browser-compat-data/blob/main/javascript/builtins/JSON.json)
При приёмке F05-E обычный заказ прошёл в Chromium 158.0.8127.18, Firefox 159.0 и WebKit 27.2 из Playwright. Мобильные проверки выполнялись в эмуляции Chromium. Физические устройства Apple и нижние версии браузеров отдельно не проверялись. Релизная матрица проекта включает desktop/mobile Chromium и WebKit/Safari для критичных сценариев покупателя и авторизации.

### Самостоятельная отмена покупателем (F06)

`customer-cancellation-model.spec.ts` проверяет статусную матрицу, согласованность расчёта, wire-ответы и резервы заказа. `customer-cancellation.spec.ts` использует независимые фикстуры списка покупок и обращений. Проверяются реальные запросы браузера, смена типа действия после оплаты и восстановление только чтением при потере ответа, 408, 503, повреждённом ID и недоступном контрольном GET. Проверяются также запрет replay после 401, Enter и requestSubmit, конкурирующее предъявление чека и смена аккаунта на каждом этапе запроса. Дополнительные сценарии remount и смены аккаунта находятся в `order-cancel-recovery.spec.ts`.

Регрессии F06 охватывают смену OPEN, задержанные ответы и очистку кэша на настоящем QueryClient, 409 без ID, расхождение решения с заказом, московский формат истории и смешанные ответы с повреждёнными числовыми ID. Браузерные тесты проверяют счётчики записей во время сверки и после нового явного решения.

### Обращения и совместимость операций (F08-B)

Регрессии F08-B проверяют потерю ответа при рассогласованных GET, повторное открытие ADMIN-карточки через 310 секунд, адресное решение при неполной истории и конфликтующие записи F05/F06/F08. В браузерных сценариях считаются бизнес-POST/PUT, включая попытки после закрытия формы; отдельный сценарий использует две вкладки одного ADMIN для проверки сообщения о Telegram-ссылке.

### Полноэкранный просмотр доказательств и обновление остатков (F08-D)

`admin-order-cases.spec.ts` проверяет три группы приватных изображений,
исходный `data:`-источник, адресный запрос чека, Escape и возврат фокуса,
недоступное изображение, потерю доступа и завершение сессии.
`admin-order-cases.mobile.spec.ts` проверяет открытие по касанию и закрытие
доказательства апелляции без ID чека.

`admin-order-cases-model.spec.ts` проверяет обновление каталога, товара и
корзины текущего scope по подтверждённому одобрению отмены, в том числе при
сбое контрольного GET и при восстановлении потерянного POST через чтение.
Отдельные проверки удерживают старые запросы всех трёх групп и контрольный GET.
Точный POST отменяет старые запросы сразу, а потерянный ответ требует
подтверждения через GET. Поздние ответы не перезаписывают актуальные остатки.
Тесты охватывают отказ и исходы без восстановления резерва. На изолированном
Java v1.39 с профилем `legacy` требуется проверить ограниченный остаток,
`count=null`, повторное решение и отсутствие повторного возврата после
апелляции. Пограничные форматы Telegram проверяются отдельно на ADMIN PUT.
