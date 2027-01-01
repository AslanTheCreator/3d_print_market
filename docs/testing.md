# Testing

## Стратегия

Использовать самый дешёвый уровень, который проверяет требование: model/contract tests для чистой policy, decimal/IDs, races и состояния; browser fixtures для наблюдаемого UI/lifecycle; standalone для SSR/hydration/runtime; real DEV для backend contracts, прав, конкуренции и business transitions. Источники команд — `package.json`, `playwright.config.ts`, `playwright.real.config.ts`, CI и scripts. Не смешивать уровни PASS.

- При изменении кода обычно нужны lint, typecheck, architecture:check. Routes/server-client/env/production behavior дополнительно build. User-facing критичные изменения — целевые browser tests; полный standalone regression только при широком влиянии, release gate или обоснованном риске.
- До изменения определить scope, критерии и затронутые регрессии. Успешные проверки не повторять без изменений соответствующего кода/условий. Ошибку классифицировать по доказательству (test, infrastructure, product, requirement); partial/fail/skipped/flaky/retry не выдавать за чистый PASS. Непрерывное расширение review scope не требуется.
- Сохранять независимые риски при объединении тестов. Контрольные promises/clock/event gates и точные assertions request count, payload/reservation, итоговое UI/cache состояние предпочтительнее sleeps и точного внутреннего DOM/CSS. На race использовать настоящие store/hooks, QueryClient, Axios где это важно. Не ослаблять проверку, не увеличивать retries/timeouts только ради зелёного прогона.
- Не начинать дополнительные интеграционные проверки для документационного статуса. Для неподтверждённых требований — NEEDS VERIFICATION в соответствующем backlog.

## Команды

| Команда | Назначение |
| --- | --- |
| `npm run lint` | ESLint app/src/proxy, max-warnings=0 |
| `npm run typecheck` | Next typegen + strict tsc noEmit |
| `npm run architecture:check` | Steiger src; корневой app проверяется review |
| `npm run test:smoke` | Node smoke, запущенное приложение (TEST_BASE_URL, default localhost:3000) |
| `npm run test:e2e` | Playwright tests/e2e, desktop и curated mobile |
| `npm run test:e2e:mobile` | mobile-chromium |
| `npm run test:e2e:ui` | Playwright UI |
| `npm run build` | Next production |
| `npm run test:standalone` | Existing build, SSR fixture + standalone server, smoke/e2e; optional --shard=N/4 |
| `npm run test:docker -- <image>` | Реальный Docker runtime, user/node/npm/libatomic/sharp/optimizer/SSR CSS/HTTP |
| `npm run test:integration:real -- <spec>` | Отдельный opt-in, пишет только в изолированный проверенный локальный DEV |

### Fixture и standalone

```bash
npm ci
npx playwright install chromium
npm run test:e2e
# Для production-like:
npm run build
npm run test:standalone
# Целевая регрессия:
npx playwright test order-case-lifecycle --project=chromium --retries=0
```

Playwright: Desktop Chrome — chromium, excludes *.mobile.spec.ts; mobile-chromium — Pixel 5 (393×727, touch/mobile UA), только *.mobile.spec.ts, fullyParallel=false, retries=0. Desktop CI retries=2, workers=1, local retries=0. Model/contract specs находятся в tests/e2e и запускаются обычным Playwright; отдельного model gate/package script сейчас нет. CI forbids only; для независимого VP указывать --retries=0 и recording результатов.

Default fixture: `scripts/playwright-api-fixture.mjs`, port PLAYWRIGHT_FIXTURE_API_PORT (порт приложения +1), health /health; app PLAYWRIGHT_PORT (3000), webServer readiness /api/config, command configurable PLAYWRIGHT_WEB_SERVER_COMMAND. Browser API fallback 127.0.0.1:9, SSR API fixture; PLAYWRIGHT_API_BASE_URL может переопределить. TEST_BASE_URL отключает штатный запуск обоих серверов; для fixture-dependent specs задать PLAYWRIGHT_FIXTURE_API_URL и обеспечить соответствующий fixture. Без него такие тесты могут быть skipped, что не подтверждает полный PASS. Не применять smoke/e2e к нерелевантной среде как real acceptance.

Standalone runner ждёт fixture, копирует `public` и `.next/static` в runtime, запускает приложение и smoke/browser suite, останавливает свои процессы. Windows Sharp DLL включается output tracing. Fixture создаёт временное `public/__playwright-image-sizing.png` (1200×1200), штатно удаляет его. Для внешнего standalone такой asset должен быть доступен до проверки optimizer. CI использует собственные порты 3010/3011 и одну сборку.

При ручном production-like запуске:

```powershell
$env:PORT='3101'
node scripts/playwright-api-fixture.mjs
# В другом терминале
$env:API_BASE_URL='http://127.0.0.1:3101'
$env:CLIENT_API_BASE_URL='http://127.0.0.1:9'
$env:ALLOW_LOCAL_API_URL='true'
npm run build
$env:PORT='3100'
$env:HOSTNAME='127.0.0.1'
npm run start:standalone
# В терминале проверок
$env:TEST_BASE_URL='http://127.0.0.1:3100'
$env:PLAYWRIGHT_FIXTURE_API_URL='http://127.0.0.1:3101'
npm run test:smoke
```

Повторять только затронутые проверяемые условия. При reuseExistingServer самостоятельно подтвердить origin, artifact, fixture/локальные API и версию; не считать reuse доказательством setup. В E2E настоящий backend не используется по умолчанию. Аналитика в fixture заменяется безопасным ответом, во время реального CORS — CDP блокировка без interception.

## Критичные регрессии

В таблице приведены группы существующих spec-файлов (имена без .spec.ts). Browser и model защищают разные уровни. При расширении сценария сохранять соответствующую защиту. Исторические FTA ID и backlog — [Frontend backlog](./frontend-backlog.md#исторический-реестр-тестовых-замечаний-fta).

| Область | Specs | Защищаемая регрессия |
| --- | --- | --- |
| Auth и поколения | session-lifecycle, refresh-queue-model, auth-boundaries/model, session-cross-tab, private-data/model, admin-session-model | Single-flight timer/init/401, logout/login A→B, late login/verify (FTA-034), generation AbortSignal, timeout/abort leader/queue удаляют subscriber, токены/store/redirect/число replay, storage отказ, scope и ввод одинаковой сессии, private queries/mutations и draft owner, cross-tab события |
| Регистрация/redirect | registration-consent, registration-flow, auth-return-path, login-identifier, auth-dialogs.mobile, product-search-session | Два checkbox только регистрации, сохранение ввода, один register/verify/resend по намерению, WAITING_VERIFY/cooldown/daily limit, sanitize redirect/return без auto-repeat, гостевой cache → взрослый → другой аккаунт, focus и viewport |
| HTTP и диагностика | http-preparation/model, query-retry-model, safe-diagnostics, backend-fixture-contracts, backend-integration-contract-model | Runtime config deadline/body abort, concurrent config и retry after failure, late response не кэшируется, абсолютный/relative base при replay, safe serializer synthetic secrets, точные ошибки, retry policy (server/network один, auth/forbidden/validation нет, явные overrides отдельно) |
| Каталог/поиск | catalog-sort, catalog-filter-empty, search-input/model, infinite-recovery-model, read-recovery, product-contract-v129, external-purchase, own-product-purchase | 6 sorts + exact cursor (null/0/original date), reset first page, async suggestions/keyboard, одно- или двусторонняя price range и пустой фильтр, unknown data/SSR retry, tail pause/retry, finite/infinite order, EXTERNAL_PRODUCT nullable count, запрет собственной покупки |
| C04 | catalog-sort, catalog-filter-empty, giveaway, search-input, unsaved-changes, read-recovery | DATE_DESC главной, условные controls подтверждённой пустой выдачи, активный фильтр и retry, отсутствие tips, blur при принятой навигации и сохранение фокуса при отказе guard, фактическое чтение розыгрыша |
| 18+ и media | product-detail-access, product-edit-access, core-images, image-identity, image-sizing, order-product-photos, local-images-config-model | Guest SSR 403/noindex, bearer/session key, scoped metadata/variants, focus/reconnect/bfcache/social account change, no stale Blob, delayed source/real variants, error vs empty, ORDER/product split, product.imageId by ID, protected editor identity, local MinIO opt-in, revoke URL |
| C02 | product-detail-access (C02, QA-05), core-images (C02), image-access-model | Последовательные focus checks, один GET API variant на check, старый URL отозван, сохранённый скрытый `<img>` без src, один skeleton до декодирования, изменённые байты того же URL, отказ и повторное успешное чтение, unmount cleanup. Protected detail focus/reconnect: вариант читается после успешного detail, отсутствует при pending/denied. Checkout и собственный товар сохраняют DOM lifecycle; guest/private keys и отмена чтений проверяются на model-уровне. |
| Корзина | cart-quantity-store-model, cart-card-work-model, checkout-stock, list-mutations/model, user-products-stock | Единственный projection owner/membership, SET revisions, mounted debounce→queued PUT→GET (FTA-036), late response не перезаписывает latest, неselected insuff stock не блокирует выбранные, explicit empty selection, rollback и error feedback, overlapping favorite mutations; PB-01 cart DELETE отдельно |
| Checkout F02/F15/F16 | checkout-submit-model, checkout-submit-lifecycle, checkout-delivery-model/groups, checkout-address/model, checkout-stock, checkout-preorder, checkout-cart.mobile, financial-display | Address create/read ambiguity, несколько поставщиков/один delivery per seller, quote currency/decimal, body+headers+UUID, stale explicit confirmation, duplicate/unknown result, ID lexemes, IndexedDB failure/lost body/manual support recovery, session/lock races, confirmed write failed read/remount (FTA-037), partial selection, success screen, stable UI layout QA-06 |
| C03 | checkout-cart.mobile, checkout-address, address-management, checkout-stock, checkout-preorder, checkout-submit-lifecycle | Компактные итоги и пустой адрес desktop/mobile, отсутствие пустых promo-областей, устойчивость количеств и цен, keyboard/touch, профиль адресов, автоматический возврат при подтверждённых оставшихся строках, полный успех при пустой корзине, retry чтения без BOOKED, сохранение явного выбора, контрольное чтение после journal и очереди количества, конкурентное добавление и изменение из соседней вкладки, новый расчёт, journal/session gates |
| Профиль/редакторы | avatar-upload-model, avatar-replacement, product-form-mapping, image-identity, editor-boundaries/model, product-publication-model/mobile, create-product.mobile, save-confirmation/model, settings-empty-lists, address-management, settings-security.mobile | Owner/target/role checks до mutation, 0/null, safe integer/currency, picture IDs при partial metadata/restore, upload failure/late response/unmount, draft restore, PUT success/DELETE fail cleanup-only retry, no duplicate submit/persistence позднего успеха, error vs empty settings, minimal changes |
| Dirty/controls | unsaved-changes, open-forms, controls-focus, accessibility-authenticated-controls/interactions, accessibility-touch-targets.mobile, theme-colors, notification-dialogs | Dirty/pending Link/router/back/forward/reload/close, сохранение открытой формы при background error, native focus/error/labels, keyboard/44px/contrast, уведомление внутри активного dialog и возврат focus, no duplicate DELETE/POST |
| Доставка F03 | order-delivery-terms/model/recovery/mobile, order-cache-consistency-model | Версия 0, decimal/null delivery, role/sellerId, stale draft, адресная history, timeout/recovery, fresh calc blocks payment, отмена прежнего чтения, без массового ADMIN GET и replay PUT |
| Оплата F04/F05, F17 | order-payment/model, order-payments-api-model, payment-lifecycle, payment-review-finance, seller-payment-review/mobile, seller-review-evidence-model, admin-payment-review/mobile, admin-payment-review-cache-model, order-promotion/model | Точность calculation/history, unknown vs zero, exact ID/termsVersion, proof/stage/reason, changed terms/payment guard, no extra POST/reupload, coupled delivery/cancel/review, seller+ADMIN scoped, историческая скидка и privacy, no lookup текущего промокода |
| Отмена/обращения F06/F08/F18 | customer-cancellation/model, order-cancel/recovery, order-case-create/model, order-case-lifecycle/recovery/transport, order-cases/model, promo-cancellation/model | Права role/status, known OPEN/409, single APPEAL, no new incompatible writes, ID/source/actor/evidence/history, unknown status ≠ retry, exact group/checkoutId/expected rows, stale confirmation, individual fallback, резервы между remount |
| F08-C спор/cache | order-dispute-payment/model, order-cache-consistency-model, admin-order-cases-model, order-images/model, order-missing-category | ORDER upload single exact ID, stale contexts, присоединение proof к исходному DISPUTE, raw GET vs display-cache, observed terminal facts, page rows/serverCount, поздние противоречивые version/actor/file, исчезнувший owner, accepted vs unknown; resolution during POST сохраняет proof, no stale/duplicate write |
| F19 | order-lifecycle/model, order-case-create, promo-cancellation, order-details/model, order-dialog-lifecycle-model, orders.mobile | Нулевой расчёт, covered remainder, free cancel/dispute без чека, серверный actualStatus, reserve action/cancel, stale после auto-cancel, shared stock/refetch once, обычная shipping/receipt и review policy |
| C01-A | order-cases/model, order-payment/model, customer-cancellation, order-case-lifecycle, order-lifecycle, admin-order-cases, private-data, orders.mobile | known/unknown C01-B, история платёжных доказательств, повтор imageId, новая подача, изменившийся OPEN и status, отказ GET/смена сессии, отсутствие конфликтного POST и N+1, CR-C01-01–04 (return full с двумя счетами в новой сессии, errors history/accounts, identity, lower-bound version, ambiguous events) |
| ADMIN | admin, admin-extended, admin-product-card, admin-cancel-close/recovery/model, admin-order-cases/mobile/model, admin-case-telegram-recovery, admin-storefront-navigation | Fresh role и access after focus, forged IDs/agent owner, scoped query, pending vs accepted/unknown, сохранение формы при role denial/return, raw details/author/outcome, Telegram dirty baseline, ORDER gallery/viewer, обычные товары агента/ADMIN и невозможность чужого write |
| Promo/GIVEAWAY | admin-promo-codes/model, admin-giveaway/model/create/create-model/conversion/conversion-model/navigation, giveaway/model/boundary/boundary-model, backend-integration-contract-model | Promo codes validation, status/expired/duplicate, paging; seven settings/ISO timezone, overlap, create/PUT unknown recovery, owner/relations complete, conversion and observation, no reverse, public 404 vs errors, no purchase hooks, safe Telegram, boundary start/end with delayed GET, no polling |
| UI/SSR | mobile-rendering.mobile, mobile-chrome-model, mobile-categories.mobile, guest-shopping.mobile, dashboard-home.mobile, checkout-cart.mobile, orders.mobile, mui-ssr, product-reviews, anonymous-access, route-boundaries | CSS-first DOM/hydration, breakpoints 599/600, 899/900, 1375/1376, orientation/safe areas/CLS, SSR no JS, mobile logo art direction, progressive link fallback, actual visible streaming card (hidden copy allowed), product review text/date/focus, guest/admin shell |

Модельные группы в таблице с `/model` обозначают соответствующие -model specs, остальные — одноимённые существующие browser specs. Для денежных операций проверять полный фактический payload, запрет повторной записи после 401/refresh/reconnect, stale scope/role, recovery только GET и освобождение резерва лишь при доказанном исходе. Для F05/F06/F08 с 401 на записи использовать `tests/e2e/helpers/caseRefresh.ts`: новый JWT того же владельца, проверка cookies/поколения/ввода и нулевого replay. Для FTA-034/036 обязательны observable state и request counts.

### Performance и accessibility

- `image-sizing` проверяет currentSrc/clientWidth/transfer и достаточный source card grid при DPR1/2, включая границы auto-fill, max-width и 393/600/900/1376/1504 px. Нужен настоящий fixture optimizer. B34 исторический Lab 07.10.2026: 1376 px DPR1 source w640→256, transfer 159600→29340 B, clientWidth 200 px; DPR2 w1080→640, 305988→159600 B. Mobile logo WebP lossless 44/88/132 px; cold Pixel 5 transfer 60531→11288 B, CLS 0; не field LCP. Полный исторический B34 run 582 pass/8 fail, изменённый spec перепроверен, не чистый общий PASS.
- Mobile Lab CLS (session windows PerformanceObserver) gate ≤0.1; LCP/transfer диагностические, hard LCP/INP/bytes budget отсутствует. CI Chromium не заменяет production field CWV и Safari/WebKit. PERF-01 — отдельная подтверждённая деградация больших списков, методика и результаты в [Frontend backlog](./frontend-backlog.md#perf-01--большие-списки-заказов-p1-open).
- Accessibility: native controls/labelled fields, keyboard/FocusTrap/Escape/return focus, contrast и touch 44×44, mobile viewport в т.ч. текст 200%. Общий automated accessibility gate пока не подтверждён.
- C06-A/PERF-01-C: `orders-pagination-model` проверяет полный набор, приоритеты scoped evidence и границы 0/1/20/21/>200; `orders-pagination` — единое responsive-дерево, счётчики, смену страницы/сортировки/фильтра, изменение payload через GET, актуальность последнего снимка и контрольное чтение при исчезновении заказа, private scope, recovery отзыва, pending cancellation и recovery вне страницы с точным payload и количеством записей. Desktop-геометрия и `orders.mobile` проверяют компактные фильтры, touch targets ≥44, доступность первого действия в 393×727, ручную смену страницы, фокус и прокрутку. Ролевые действия проверяются адресными order/payment/case/review/terms/session регрессиями, визуальные состояния — standalone fixture.
- PERF-01-C: сравнивать чистый `ca3e001` и кандидата на одинаковом lockfile, Chromium и synthetic fixtures по 218 продаж и 237 покупок, пять production-прогонов каждой роли. Помимо бюджетов PERF-01, измерять page transition, число монтируемых карточек (≤20 в основном списке), observers/listeners/fibers, network/body/UI timings, observer lifecycle reads, mobile и малый список. N+1 cases/history не допускается, детали читаются адресно. Fixture-измерения отделять от real DEV и field metrics.
- C06-B: `c06b-details` проверяет адаптивную композицию покупок, продаж и ADMIN, 1280/393/320 px, точные суммы и free order, размер миниатюр, полноэкранную навигацию и возврат фокуса, раздельные запросы зарегистрированных чеков и нейтральных файлов, блокирование неоднозначного одиночного ответа, смену аккаунта с открытым просмотрщиком, переход из обращения к свёрнутому историческому чеку, возврат подтверждения и сохранение черновика при сворачивании истории доставки во время pending PUT без повторной записи. Ролевые проверки охватывают основное действие каждого этапа, запуск подтверждения получения из списка и деталей с одной записью, общий черновик отмены и recovery после потери ответа. Контроль открытия деталей считает адресные GET cases/history и время до готовности сводки и вложений, без повторного baseline PERF-01-C. Сценарии `order-cases`, `order-delivery-terms`, `order-dispute-payment`, `order-case-create`, `order-images`, `order-promotion` и `orders-pagination` подтверждают ранее установленные контрактные и lifecycle-гарантии на production fixture; реальный backend отдельно.
- Streaming SSR QA-07: ровно одна видимая карточка товара на завершении stream, до него допустима скрытая копия DOM. Для нестабильных двух mobile SSR cases при изменении механизма — до пяти последовательных прогона без retry; до завершения hydration не подменять native link behavior.
- C06-B, уточнения после проверки владельца: `c06b-details` проверяет штатный запрет редактирования доставки, порядок сведений о товаре, обратную хронологию с сохранением равных timestamps и комментариев, компактный бесплатный заказ с промокодом и доступным основным действием, отсутствие параллельного запроса при прямой отмене, единственную запись запроса при отсутствии права прямой отмены, раскрытие чека при ошибке декодирования и успешное чтение корректного пустого изображения. Проверки версий остаются в адресных регрессиях доставки и CR-01 с проверкой технического атрибута снимка вместо видимой подписи. `promo-cancellation` покрывает групповой fallback, `admin-order-cases` — сохранение представления истории ADMIN.
- C07-A1: `admin-shell` проверяет desktop sidebar 232/64 px, постоянную геометрию FIGURZILLA, шесть внутренних маршрутов и вложенный активный маршрут, tooltip, reload, fallback при недоступном storage, сохранение URL и открытого диалога при сворачивании, отсутствие дополнительных API-чтений, mobile Drawer и восстановление фокуса, logout. Адресные проверки `admin`, `admin-giveaway-navigation`, `admin-storefront-navigation`, `session-cross-tab` покрывают responsive-геометрию, сохранение документа, navigation/recovery и отзыв ADMIN. Скриншоты после анимаций относятся к production fixture.
- C07-A2: `admin-orders-workspace` проверяет запрос без `status` по умолчанию, четыре очереди, произвольный статус, agent/page в URL, reload, сброс в общей очереди и у фиксированного бота, пагинацию, возврат к началу списка, состояния загрузки и ошибки с блокировкой обоих способов открытия, точные суммы, отсутствие версии, неизвестную доставку, промокод, отзыв и ошибки изображений. Набор из десяти синтетических заказов с девятью изображениями, созданными ImageGen для fixture, проверяет 320/393/768/1280/1440 px, 44 px touch targets, переключение sidebar, один metadata-пакет и отсутствие дополнительных API-чтений при адаптации. Визуальные материалы — production standalone с fixtures. Адресные регрессии операций используют явно выбранный `BOOKED`, когда проверяется выпадение из фильтра, и принятую навигацию «Обращения».
- C07-B1: `admin-order-details-workspace` проверяет ширину Drawer до 1080 px, одно- и двухколоночную композицию, закреплённую шапку, 44 px touch targets, доступность основной кнопки на первом экране 393×727, возврат фокуса по номеру/кнопке после адаптации, свёрнутые секции, стабильные timestamps, защищённый просмотр товара/чека и отдельное чтение вложений, отсутствие новых API-чтений при resize, точные/неизвестные/несогласованные суммы, бесплатный и завершённый заказ, сохранение черновика доставки при адаптации, state неизвестного исхода и замену ADMIN-аккаунта в том же документе с новым чеком и пустым черновиком. Визуальные материалы для 1440/1280/393 px и состояний операций относятся к production standalone synthetic fixtures. Для общих компонентов дополнительно проверяются затронутые сценарии пользователя, форматирование и порядок истории. CR-01–04 добавляют адресные проверки явного отсутствия платежей, неизвестной истории, ошибки защищённого чека, точности legacy-предоплаты, компактной бесплатной сводки с промокодом и видимости recovery после терминального перехода.
- C07-B2: `admin-order-cases-workspace` проверяет 320/393/768/1024/1280/1440 px, обе конфигурации Sidebar, 44 px touch targets, отсутствие overflow и новых чтений при resize, OPEN по умолчанию и RESOLVED, пустую очередь, URL/reload/Back/Forward, прямое обращение, два способа открытия, выделение строки и фокус после адаптации, грязный черновик, неизвестные и отсутствующие данные, неверные даты, длинный комментарий, loading/error/retry и смену ADMIN-аккаунта в том же документе. Неполные позиции страницы, пустая следующая страница и сохранение recovery проверяются затронутыми `admin-order-cases` и mobile-сценариями. Визуальные материалы — шесть production standalone synthetic fixture скриншотов, девять открытых обращений в допустимых состояниях.
- C07-B3: `admin-case-details-workspace` проверяет 320/393/768/1024/1280/1440 px, 44 px controls, обе конфигурации Sidebar, один адресный GET деталей, один публичный lookup на каждого уникального участника, отсутствие lookup в очереди и новых чтений при resize, точное сопоставление ID, отсутствие/неоднозначность ответа и scope смены ADMIN. Проверяются три вида обращений и ограниченные исходы, завершённое/LEGACY, точность финансов, текущие/исторические/возвращённые чеки, просмотр и фокус, черновик, recovery. CR-01 добавляет адресный сценарий reconnect для неизменных файлов, смены содержимого и группы, повторного декодирования после ошибки, отказа чтения и восстановления фокуса; CR-02 проверяет fallback участников, нейтральное описание недоступных доказательств и единственное предупреждение о блокировке повторной отправки. Девять production standalone synthetic скриншотов используют два сгенерированных изображения повреждённой фигурки в тестовых fixtures и явно обозначенные DEMO чеки. Затронутые `admin-order-cases`, `admin-case-telegram-recovery`, mobile и model проверки покрывают guards, POST/PUT, конфликты, lost-response и scoped invalidation.
- C07-C1: `admin-products-workspace` проверяет все статусы и очереди, URL и фильтрацию до страницы, восстановление returnTo общего списка и фиксированного бота, public links обычных товаров/розыгрышей, контекстные команды с подтверждением и отказом, сохранение операции при смене фильтра/resize, актуального владельца и смену ADMIN при preflight, частичную выдачу, точность цены/неизвестную валюту, нулевой/null остаток и приватное чтение preview. Сетевой контроль проверяет список на бота, превью только текущей страницы и неизменность запросов при Sidebar/resize; размеры 320/393/768/1024/1280/1440, семь скриншотов production standalone с существующими synthetic JPEG. Затронутые поисковые, bot-product-editor, giveaway conversion/navigation и protected card регрессии сохраняются. CR-01 проверяет чужую запись при наличии корректной записи владельца, идентичные и конфликтующие дубликаты (в том числе один ID у разных владельцев), отсутствие ложной пустой выдачи, адресное повторное чтение и восстановление действий.

## Интеграционная приёмка

### Реальный DEV: подготовка и границы

`tests/real` отделён от fixture config. Запускается только для согласованного локального DEV, создаёт синтетические записи (в том числе ORDER images, заказы, кейсы, продукты), не очищает чужие данные и не совершает реальные переводы. Не запускать против PROD. Версия/digest контейнера, активный профиль/миграции, локальные DB/S3, порт и SMTP проверяются до записей. Успех фиксировать по реальным GET обеих ролей/свежему server outcome, не mock. Real Chromium: workers=1, retries=0, trace/screenshots/video off. Manifests `.cache/backend-stage12/manifests/` сохраняют только безопасную информацию; результаты запусков не отправляются наружу. При failure сохраняется факт и новая попытка создаёт новые fixtures.

Main Compose вне репозитория в родительской папке; frontend `docker-compose.integration.yml` используется как overlay при подготовке локального sink. Проверить, что это соответствующий локальный состав инфраструктуры. Не менять существующие volumes/чужие сервисы и не возвращать внешний SMTP во время проверки.

```powershell
node scripts/dev-smtp-sink.mjs
# В другом терминале, для согласованного локального DEV:
docker compose -f ../docker-compose.yml -f docker-compose.integration.yml up -d --no-deps backend
```

Указать защищённые локальные env `ADMIN_LOGIN/PASSWORD`, `CODEX_TEST_BUYER_LOGIN/PASSWORD`, `CODEX_TEST_SELLER_LOGIN/PASSWORD` по правилам harness из tests/real/backend.mjs; значения не печатать. Использовать отдельные synthetic buyer/seller и agent/category fixtures по подтверждённым сценариям. Optional FIGURZILLA_DEV_BACKEND_CONTAINER/PORT для изолированного стенда; guard сопоставляет контейнер и port. Для real app production build + start: CLIENT_API_BASE_URL/API_BASE_URL=http://localhost:8081, ALLOW_LOCAL_API_URL=true (при build и runtime), HOSTNAME=localhost PORT=3000. Origin http://localhost:3000 принципиален для CORS. Проверять digest и Flyway/quote contract, не только тег.

```powershell
$env:FIGURZILLA_DEV_INTEGRATION='true'
npm run test:integration:real -- c01-a
# Другие целевые наборы по scope:
npm run test:integration:real -- qa-final-b1
npm run test:integration:real -- checkout-promo
npm run test:integration:real -- qa-final-b2
npm run test:integration:real -- qa-final-b3
npm run test:integration:real -- browser-cors --grep "refresh CORS"
```

- Real harness не регистрирует page/context.route, HAR или mock. Блокирует внешнюю Метрику CDP Network.setBlockedURLs до goto каждой страницы. Даже unrelated Playwright route может синтезировать 204 preflight; CORS PASS требует настоящих OPTIONS, refresh и protected retry. Не имитировать успешный preflight.
- QA-FINAL-B1: `--grep "real product ownership"`; minor с `--grep "registered minor"` и отдельными B1_MINOR_LOGIN/PASSWORD/ID. Foreign image upload/real image transport failure используют подтверждённый B1_PRODUCT_ID; CDP моделирует network без подмены ответа. ADMIN cannot use bot editor — B1_OWNER_PRODUCT_ID. Guard проверяет владельца, status и локальность.
- B2: synthetic buyer/seller ID через B2_BUYER_ID/B2_SELLER_ID при новых ролях; короткая история помогает отделить UI perf. Проверять quote/promo, UUID retry, изменённую цену/code, несколько продавцов, exact discounts, group cancel, unaffected orders и stock.
- B3: scheduler на изолированном PostgreSQL container postgres-with-cron: перед изменением timestamps проверить маркер/свои IDs/участников и отсутствие чужих просроченных BOOKED, ожидать реального автоматического cron (до 13 мин, дополнительный browser case до 7 мин); прямой вызов SQL не подтверждает scheduler. Без модификации финансовых снимков. Контроль GET обеих ролей и stock, защита OPEN, fresh BOOKED и иных статусов, stale action без POST.
- После прогона отключить свои giveaway/promocodes, очистить только явно созданные разрешённые fixtures; историю заказов сохранять согласно harness/решению владельца. Отчёт не включает credentials, private text, evidence images и персональные данные.

### Сохраняемые результаты приёмки

Результаты привязаны к прошедшему прогону; DOCS-01 новых тестов не выполняет.

| Срез | Наблюдавшийся результат | Ограничения |
| --- | --- | --- |
| v1.36 этап 12, 22–29.10.2026 (base ad97152, digest sha256:d2864829404d893ecd623e539c0b789abf93e688cf767772e780fa4c6a31b3bb) | 32 PASS/1 FAIL real, 1085 PASS mock/model, 15 smoke; после P2-2 без interception 36 PASS/1 FAIL; Astra frontend этапы 1–12, P2-1/02 PASS | Real отмены обеих ролей/ADMIN и wrong agent, виды cases/outcomes, repeat appeal/resolve, evidence, права ORDER, giveaway timing/settings/conversion проверены. BE-12-01 FAIL, browser recovery BLOCKED; BE-12-02 отдельный redaction FAIL, не второй failed test. В параллельном запуске regression и real были таймауты, последовательный целевой real прошёл остальное. Отсутствие любой внешней телеметрии backend/Telegram webhooks не подтверждено. |
| F08-C, v1.39 frontend fixtures | Финальный исторический 618/619, 17/17 HTTP smoke. После конкретной regression resolution during POST — focused 1/1, models 63/63; ранее 144/144 профильные модели | Полный смежный rerun после последнего исправления не выполнялся. Raw GET и display-cache различаются; concurrency между вкладками/backend атомарность не доказаны fixtures. |
| QA-FINAL-B1, DEV v1.43, base 86cb31b | ACCEPTED WITH LIMITATIONS, QA-03/QA-05, ownership, media, minor, ADMIN boundary. QA-FINAL-B1-final.json: desktop/mobile refreshCors PASS, OPTIONS 200, refresh 200, protectedRetry 200 (digest a9f30c…) | F12-R BLOCKED: adult ADMIN detail и все variants (возраст ADMIN не подтверждён); NOT RUN: warmed legacy product-bucket после перевода товара в 18+. CORS для другого origin/редактора и redaction не закрываются по этому PASS. |
| QA-FINAL-B2, DEV v1.43 (коммит 2a9ec16) | Real promo snapshot buyer/seller/ADMIN с сохранением скидки после disable/delete, группы, индивидуальный запрос BOOKED и ADMIN, конкурентные запросы и stock, checkout | Внутренний rollback после записи и настоящая потеря ответа после успешной записи не воспроизведены. Unknown recovery — fixture evidence. |
| QA-FINAL-B3, DEV v1.43 (base 2a9ec16, commit f3661a1, 23.12.2026) | ACCEPTED WITH LIMITATIONS; F19-A/B/C PASS на адресных API и browser scenarios; actualStatus, decimal/BigInt, free, paid/preorder, covered amount, reduction delivery, resolve, repeats, concurrency и scheduler | Не полный production E2E; первоначальная ошибка UI ожидания под открытым dialog зафиксирована, адресное продолжение завершено. Исходный Java source недоступен, изучены JAR/OpenAPI/SQL. Persistent order dialog recovery after hard reload вне scope. |
| C01-A, DEV v1.43 (accepted patch на f3661a1, commit 690c9e6, 24.12.2026) | ACCEPTED WITH LIMITATIONS: два synthetic банковских счёта seller, возврат первого чека seller, новая сессия buyer, причина и предупреждение, one upload/one POST нового чека без выбора счёта, approve seller; обе роли ASSEMBLING и sequence SUBMITTED/RETURNED/SUBMITTED/APPROVED; временные счета удалены/GET empty | C01-B отсутствие list summary и ADMIN terms-history обычного заказа; PERF-01-A CLOSED; PERF-01-B ACCEPTED WITH LIMITATIONS; остаточные временные бюджеты на момент приёмки переданы в PERF-01-C. Не полная повторная серверная приёмка. |

v1.43 digest: `sha256:a9f30c23d540dee13813b96e5c1c766eefaa1b400cd5a3c187e03a73c297d492`. Для B3 PostgreSQL local 15.3, Flyway 1.36, Java default/legacy endpoints, MinIO локальный. У scheduler `process_expired_booked_orders()` наблюдалась cron `30 */5 * * * *`; advisory lock, row lock, OPEN exclusion, reserve restoration из реально отменённых. На B3 ordinary stock 8→7→8, PREORDER 8→8→8, fresh/other status без изменений, OPEN исключён до REJECTED и следующего цикла. У free cancel/approved cancellation и dispute ASSEMBLING/BUYER stock возвращался 8; rejected и ON_THE_WAY dispute оставались 7. Повтор resolve 409, stale 409, send vs dispute/cancel проверены, двойного stock restore нет. Mobile browser наблюдал отмену со stale dialog без нового POST и one cart refresh после отмены. Пример платного заказа: goods100.00+delivery12.34 → total112.34; final paid112.34/remaining0.00; preorder goods100+10 delivery, paid25/remaining85, после подтверждения — 110/0. Эти измерения не обещают атомарность всех других сочетаний.

P2-1: notification-dialogs (desktop 1280×900, mobile 393×400) проверяет role=alert внутри видимого Dialog, elementFromPoint, клавиатурное закрытие и возврат focus, однократный DELETE 500, password reset с доступными действиями. P2-2 устраняет interception синтетического preflight. Auth v1.43 QA-01 подтверждён позже, не переносить FAIL v1.36 на новый digest.

### Историческая приёмка аудита тестов

P00 — SELF_CHECK_COMPLETE, P01–P08 — independent PASS (коммиты 89ba9f9, ba08582, 1d09539); P04 принят для production standalone, dev focus replay React Strict Mode/MUI воспроизведён. P06 исторические причины FTA-017/055 не установлены, gates защищают нынешнее assertion, не закрывают причину. P07–P08 проверены 54 cases один attempt на production artifact; первый teardown завис, повтор завершился с exit 0. Не доказаны full suite, mobile, WebKit/real backend или backend exactly-once. P09 частичная matrix (69d0296), полный PASS отсутствует; P10+ и PB-01 не объявляются принятыми без своего доказательства. Состояние и ID FTA/B — в [Frontend backlog](./frontend-backlog.md). При историческом setup mismatch проверить installed manifests, lockfile и npm ls, не выводить причину failures из одного несоответствия. Не создавать новые независимые VP без причины.

## CI sharding

Workflow `.github/workflows/frontend-ci.yml`: PR и push master/main, concurrency cancels старый запуск. Checks: npm ci (Node .nvmrc), runtime audit high, typecheck/lint/architecture, production build, standalone artifact, Docker build с version/SHA и Docker runtime smoke. Один tar artifact .next/standalone/.next/static/public скачивается четырьмя E2E shards; каждый запускает smoke и test:standalone -- --shard=N/4, оба projects. fail-fast false, aggregate `Typecheck, lint, build` требует всех checks и shards. Artifact retention 1 day, Playwright report/test-results по 7 дней. При изменении discovery сверять --list --reporter=json по всем проектам/шардам, union без повторов и потерь.

## Release acceptance на staging

Тестовый релиз без реальных пользователей: успешный CI финального SHA + smoke того image/digest. Полный локальный suite не повторяется после CI без новых изменений. Public launch требует согласованного SHA/digest и совместимого backend/staging, изолированных ролей и матрицы:

1. Guest/underage/adult/buyer/seller/human ADMIN/AGENT: register/verify/login/refresh/logout/reset, consent, old token/revocation, CSRF/CORS, negative scopes, cross-account cache/draft и приватные файлы/реквизиты.
2. Catalog/search/names/seller/related/direct detail/favorites/basket/sitemap — 18+ policy и media; warmed legacy cache и adult ADMIN F12-R; ownership create/edit external/self purchase, stock/count/null, price filters.
3. Settings success/empty/error/retry, собственные и agent controls, protected edit categories/images, product create/edit and admin CRUD.
4. Checkout ordinary/preorder/external × quantities, seller groups, delivery/address, promo threshold/rounding, stale quote, concurrency last stock, retry exact UUID, rollback and lost response.
5. Buyer/seller/ADMIN lifecycle: F03–F08/F17–F19/C01, payment return/approve and history, dispute, appeal, free orders, group cancellation, scheduler/stock, reviews, non-duplicate requests, ADMIN role checks.
6. GIVEAWAY start/end, enabled/overlap, public/detail media, ADMIN create/convert and expiry/Telegram access.
7. HTTP status/canonical/noindex, keyboard/mobile/accessibility, observability and deployment smoke/rollback.

Desktop Chromium, mobile Chromium, WebKit/Safari critical buyer/auth, automated a11y + keyboard smoke, mobile/desktop performance. См. [Production readiness](./production-readiness.md). Release records include exact image digest/SHAs, результаты, ограничения.

## Обслуживание и локальные артефакты

Dependabot конфигурация в .github/dependabot.yml, workflow проверки текущих PR включает runtime vulnerability audit. Проверять lockfile/manifests, совместимость peer/runtime, исход конкретного CI; не ослаблять gate. Раздельные release/version changes по [Deployment](./deployment.md).

`.next/` и tsbuildinfo пересоздаются; удалять только при остановленных процессах, затем build для standalone. `playwright-report/`, `test-results/`, `.cache/` могут хранить нужные свидетельства, перед очисткой сохранить требуемое, не удалять .cache целиком как disposable. Локальные отчёты не входят в clone и не подтверждают новый run. Использовать обезличенные summary с версиями, без secrets и абсолютных локальных путей. Прежняя история доступна в Git.

## Documentation-only

Проверить `git diff --check`, scope (включая новые/удалённые файлы), внутренние Markdown links/anchors, соответствие фактам/коду и сохранение уникальных актуальных сведений. Если код/конфиги не менялись, lint, typecheck, build, smoke, E2E и реальные интеграционные тесты не нужны. После исправления конкретного дефекта перепроверить только затронутую документацию.
