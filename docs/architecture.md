# Архитектура

## Структура

```txt
app/          Next.js routes, layouts, metadata, errors, route handlers
src/app/      providers, theme, app-level config и analytics
src/widgets/  крупные блоки страниц
src/features/ пользовательские сценарии и действия
src/entities/ доменные модели, API и entity UI
src/shared/   общая инфраструктура, utilities и нейтральный UI
tests/        smoke и e2e
docs/         документация
```

Корневой `app/` отвечает за маршрутизацию. Route-файлы должны оставаться тонкими: получать параметры, настраивать metadata и собирать нижние слои.

Product/giveaway detail, seller edit и admin product/agent routes проверяют положительный
safe integer до загрузки. Category route проверяет ID каждого slug. Неверный
синтаксис вызывает `notFound()` вне catch; временная ошибка загрузки остаётся
ошибкой с retry. Для admin pagination неверный page нормализуется в 0,
невалидный agent filter исключается. SSR not-found добавляет `noindex`;
после начала streaming ответ может иметь HTTP 200 вместо 404.
Возврат из другого маршрута в карточку товара по истории внутри документа
повторяет гостевой SSR через `router.refresh()` и сохраняет общие провайдеры.
Поддерживаемые карточки товаров ботов открывают существующий ADMIN-редактор
после серверной проверки профиля, товара и списка ботов. Возврат в ту же
карточку валидируется по ID и запрашивает свежий документ.
Правила доступа и кэширования описаны в
[API и авторизации](./api-and-auth.md#карточка-товара-и-серверный-доступ-18).

Асинхронные route-сегменты с серверной загрузкой данных используют локальный
`loading.tsx`, который делегирует отображение skeleton соответствующему widget.
Главная страница изолирована в route group `app/(home)/`, чтобы её fallback не
применялся к остальным маршрутам; публичный URL остаётся `/`.

## FSD-границы

```txt
app -> widgets -> features -> entities -> shared
```

- **`shared`**
  - Ответственность: HTTP clients, config, общие hooks, нейтральные types и UI.
  - Зависимости: только внешние пакеты.
- **`entities`**
  - Ответственность: доменные API, query keys, модели и небольшой UI.
  - Зависимости: `shared`.
- **`features`**
  - Ответственность: действия, формы и сценарии.
  - Зависимости: `entities`, `shared`.
- **`widgets`**
  - Ответственность: композиция экранных блоков.
  - Зависимости: `features`, `entities`, `shared`.
- **`app`**
  - Ответственность: routes, providers и app config.
  - Зависимости: все нижние слои.

Правила:

- не импортировать верхний слой в нижний;
- между слайсами использовать `index.ts`, если public API существует;
- не делать cross-feature imports без существующего обоснованного паттерна;
- внутри слайса допустимы короткие относительные imports;
- `@x` использовать только для узкого межслайсового контракта entities.

Проверка границ настроена в `steiger.config.mjs`. `npm run architecture:check`
запускает Steiger для `src`; все recommended rules обязательны, кроме
`fsd/insignificant-slice`. Эта эвристика отключена, потому что фактический
app layer находится в корневом `app/`, вне `src`.

Корневой `app/` не входит в автоматическую область Steiger. Направление его
импортов, тонкость route-файлов и композиция нижних слоёв проверяются вручную
при review.

## Импорты

Алиасы из `tsconfig.json`:

```json
{
  "@/shared/hooks": ["./src/shared/lib/hooks"],
  "@/shared/types": ["./src/shared/model"],
  "@/*": ["./src/*"]
}
```

Для кода из `src/` предпочтителен `@/...`. Новые aliases не добавляются без отдельного решения.

## Владение кодом и состоянием

| Область | Владелец |
| --- | --- |
| Routes, layouts, metadata, SSR error | Корневой `app/` |
| Providers, theme, analytics | `src/app/` |
| Композиция страниц и крупных блоков | `widgets` |
| Пользовательские сценарии, формы и lifecycle действий | `features` |
| DTO/API/query keys, policy/mapping | `entities` |
| Общий UI, hooks, config, HTTP | `shared` |

- `entities/order` владеет order DTO, cases, payment/delivery policy/API и query keys. `widgets/orders` компонует карточки, историю и детали. `features/order-payment` владеет File, upload, общей формой PaymentReviewDialog/PaymentDialog (включая mode dispute); `features/order-delivery-terms` — формой и резервом доставки; `features/order-case-create` — пользовательскими формами обращений. Ролевой контекст передаётся композицией.
- `entities/image` содержит metadata/ORDER DTO, API, scoped queries, attachImages и идентификацию по ID. `shared/lib/image` — нейтральная загрузка источника и Blob lifecycle; generic upload/cleanup исключает ORDER. Core DTO не зависят от загрузки изображений; image errors/retry локальны. Контроль приватного доступа — [API и auth](./api-and-auth.md#изображения-заказа).
- `entities/session` владеет store/auth/API/hooks и refresh; общий Axios в shared связан через `AuthSessionAdapter` в app provider. `shared/ui/AuthRequiredDialog` получает onLogin от feature; redirect policy — session public API. `PrivateDataBoundary` передаёт нейтральный PrivateScopeContext; entities не импортируют session из соседнего слайса. `usePrivateMutation` и scope.key охраняют write/settlement. Backend state — QueryClient; scoped cartQuantityStore — optimistic projection, единственный bindCartQuantityProjection на boundary. `useCartChecks` отдаёт membership и число позиций, consumers не синхронизируют весь store. Подтверждённое количество и stock принадлежат cart query.
- `entities/product` владеет search/filter/sort/giveaway DTO/query/policy. `widgets/product-catalog` получает active giveaway независимо от списка, через leadingContent; детали `/giveaways/[productId]` — GiveawayDetailsWidget в `widgets/product-details`. Seller/editor не расширяются административными моделями. InfiniteScroll нейтрален и получает tail pause/error/retry callback.
- `@/shared/types` содержит только Currency. Данные и права, query keys, private cache, конкурентность описаны в [API и auth](./api-and-auth.md).

## Административная панель

- Маршруты `/admin/orders`, `/admin/order-cases`, `/admin/products`, `/admin/products/[productId]`, `/admin/agents`, `/admin/agents/[agentId]`, `/admin/giveaways`, `/admin/giveaways/new`, `/admin/giveaways/[productId]`, `/admin/promocodes`; /admin перенаправляет на orders. Отдельного route деталей заказа нет, Drawer; route бота композит orders/products/settings через slots.
- Widgets admin-shell/admin-orders/admin-products/admin-agents/admin-agent-details собирают features admin-access, admin-product-management, admin-order-action, admin-order-case-management, admin-agent-settings, admin-giveaway-management. Очередь обращений — в admin-orders, формы Telegram/resolve и guard — feature. AdminImages переиспользуется; DTO и policy — entities/order/agent/image. Promo UI и giveaway history/settings/create — admin-products (без нового widget-слайса), promo DTO/rules — entities/promo-code.
- AdminProductInput discriminated EXTERNAL_PRODUCT/GIVEAWAY; полная admin snapshot для GIVEAWAY, связи и guard в entities/product, две feature формы без cross-feature imports. Seller формы не участвуют. Опции периода/включённости вместо обычного prolong/restore GIVEAWAY.
- URL хранит фильтры/page/case, safe returnTo сохраняет контекст. AdminProducts draft search: debounce 300ms/Enter, reset page, изменения filter не теряют draft, собственные URL ack не откатывают ввод, Back/Forward отменяет debounce.
- RequireAuth + AdminAccess проверяют свежий scoped профиль; не монтировать protected widgets до подтверждения. Общий QueryProvider не пересоздаётся при переходе витрина/admin, память текущих операций сохраняется; hard reload/другая вкладка не гарантируют её. AppLayout /admin без storefront shell/analytics, desktop ≥900 sidebar/table, mobile drawer/cards, order fullscreen; внутренние Links с prefetch=false. При пересечении границы AppLayout сначала размонтирует прежнюю ветку (crossingBoundary/useLayoutEffect), сохраняя корневые providers. MetrikaHead только production storefront: после unmount отменяет отложенный init и destruct активного счётчика; external script не подключается в admin. Подробности [ADMIN API](./api-and-auth.md#административный-api).
- C07-A1: `AdminShell` сохраняет общий topbar и рабочую страницу при изменении desktop sidebar 232/64 px. Клиентское предпочтение раскрытия хранится под отдельным ключом localStorage, читается через SSR-совместимый `useSyncExternalStore` с fallback в памяти документа. На ширине ниже md монтируется мобильный Drawer с общей конфигурацией маршрутов и независимым состоянием открытия. Путь и активный пункт определяются по сегментам pathname; существующие route/session guards и logout сохранены.
- C07-A2: `shared/ui/admin-workspace` содержит компоненты заголовка, поверхности, панели фильтров и пагинации без доменных зависимостей. `AdminOrders` владеет URL-фильтрами, scoped query, выбором заказа и lifecycle единственного Drawer. `AdminOrderFilters` отображает очереди и селекторы, `AdminOrderList` — MUI Table или карточки по md breakpoint с общими компонентами товара и расчёта. Финансовая модель, статусы и пакетное чтение metadata остаются в entities; глобальная тема и `AdminShell` общие для существующих сценариев.
- C07-B1: `AdminOrderDetail` — единое адаптивное дерево внутри правого Drawer шириной до 1080 px, с фиксированной шапкой и собственной вертикальной прокруткой. CSS container query распределяет информационную и операционную части по двум колонкам при доступной ширине содержимого от 930 px; при меньшей ширине порядок секций задаёт DOM. `AdminOrderActions`, `AdminPaymentReview` и `DeliveryTermsEditor` остаются единственными владельцами действий. `AdminOrderList` передаёт идентичность кнопки открытия в `AdminOrders` для восстановления фокуса после remount таблицы/карточек. Сортировка истории по дате и парсер ISO/legacy даты переиспользуются из entities/order; прежние импорты пользовательских моделей сохранены. В терминальных состояниях пустая карточка действий скрывается CSS по наличию интерактивного содержимого, предупреждений и маркера активной операции; владельцы операций остаются смонтированными.
- C07-B2: `AdminOrderCases` компонует общие AdminPageHeader, AdminWorkspaceSurface, AdminWorkspaceFilters и AdminPagination; `AdminCaseList` содержит семантическую MUI Table и компактные карточки. ResizeObserver измеряет фактическую ширину списка, включая состояние Sidebar; таблица используется от 900 px. Один `AdminCaseDetail` вне адаптивного списка сохраняет экземпляр в пределах session/caseId. Идентичность кнопки открытия и session обеспечивают восстановление фокуса после адаптации; fallback — рабочая область.



## UI и формы

AuthDialog измеряет visualViewport после фактического монтирования MUI portal
через callback ref. AuthForm принимает необязательный submitButtonRef;
страницы login/register передают его в VerificationCodeDialog как
restoreFocusRef, чтобы после закрытия вернуть фокус submit, который был
disabled во время запроса. Уведомления в открытом Dialog размещаются внутри его доступного дерева и не перекрывают действия.

Модель административного редактора товара подписана на session profile:
восстановление ADMIN после reconnect обновляет доступность сохранения без
размонтирования формы. Принятый/неизвестный PUT по-прежнему требует чтения
результата до повторной записи.

Фильтр цены в `product-catalog` открывается кнопкой (click/Enter/Space).
Draft берётся только из применённого диапазона; доступные цены — placeholders,
пустая граница остаётся незаданной. Apply и reset закрывают поверхность,
Escape/закрытие отменяют draft. MUI Popover/Drawer управляют входом, удержанием
и возвратом фокуса; обе поверхности — именованные диалоги. Mobile Drawer
имеет высоту по содержимому и прокрутку в пределах viewport.

`ProductCatalog.emptyState` позволяет consumer задать описание и действие
пустой выдачи; по умолчанию текст нейтрален к типу товара. Поиск предлагает
сбросить запрос/цену, категория — сбросить цену или перейти на главную.
Loading/error имеют приоритет над empty; при `leadingContent` пустая выдача
по-прежнему показывает только ведущие карточки.

`ProductPriceDisplay` требует `currency` из товара; карточки каталога и собственных
товаров передают её явно. Цены, предоплата и остаток в карточках и деталях используют
общий `formatPrice`, как корзина и оплата: исходная валюта, до двух дробных знаков,
без конвертации и изменения расчётов.

- использовать Material UI и тему из `src/app/config/theme.ts`;
- сначала проверять готовые компоненты в `src/shared/ui`;
- не размещать API-вызовы и бизнес-логику в `shared/ui`;
- для нетривиальных форм использовать React Hook Form;
- API-зависимый UI должен обрабатывать loading, error, empty и success;
- skeleton должен повторять геометрию и responsive-layout своего success-state;
- неизвестные до ответа условные секции не резервируются как обязательные;
- доменные и экранные skeletons размещаются рядом с entity/widget, а нейтральные
  компоненты из `shared` получают loading UI через слот;
- payload и validation rules не менять без подтверждённого backend-контракта.

Цветовые роли общие для всех viewport: `primary.main` и `secondary.main`
сохраняют фирменные розовый и голубой; `primary.dark` используется для
розовых заливок с белым текстом, `palette.accent` — для контрастного текста
на светлых подложках. `preorder` задаёт голубые кнопки и бейджи предзаказа;
цвет избранного — розовый, error/success обозначают служебные состояния.
Warning использует янтарные заливки и светлые подложки с тёмным
`warning.contrastText`; `warning.main` и `warning.dark` не используются для
мелкого текста на белом фоне. Это правило относится также к статусам заказов,
остаткам товаров, продлению и уведомлениям.
Сброс стилей ссылок находится в `MuiCssBaseline`, внутри CSS-слоя MUI,
чтобы не перекрывать цвета кнопок-ссылок и выбранной навигации.
Фокус использует непрозрачную обводку; шапка задаёт тёмный цвет через
`--focus-ring-color` для контраста на голубой поверхности.

## Responsive rendering

Тема задаёт единый набор breakpoints: `xs=0`, `sm=600`, `md=900`,
`lg=1376`, `xl=1536`. Для описания режимов используются границы compact
`<600`, medium `600–899` и wide `>=900`; двухколоночная карточка товара
включается с `lg=1376`.

SSR-visible UI строится CSS-first: сервер и первый клиентский render должны
иметь одно DOM-дерево, а размеры, порядок и видимость представительных
элементов задаются responsive `sx`, Grid/Flex и media queries в CSS.
`useMediaQuery`, UA detection и серверное угадывание viewport не используются
для выбора JSX-ветки, текста, количества детей или загружаемого asset.

`window.matchMedia` допустим только после mount для поведения без изменения
первоначального DOM, например для scroll listener, либо в момент открытия
разных overlay surfaces. Responsive изображения с разными файлами оформляются
через art direction (`picture`/`source`), чтобы браузер не загружал оба варианта.

Списки покупок и продаж используют единый CSS-responsive DOM и общую модель
`OrdersWidget`. Сначала вычисляются scoped evidence/recovery и счётчики по
полному списку, затем фильтрация, сортировка и клиентская страница из 20 заказов.
`useOrderListSignals` читает кэш через адресный dispatcher PERF-01-B: привязанные
к заказу изменения обновляют соответствующую проекцию, без GET cases/history
и без Query observers для всех строк. Существующий batched запрос image metadata
сохраняет политику C02. Отсутствие evidence не подтверждает отсутствие обращения.

Ключ заказа сохраняет lifecycle `OrderListEntry` при смене страницы. Если
заказ временно не отображается, сохраняется только host активного диалога
или незавершённой операции с доступным recovery. Обычная карточка размонтируется.
Резервы и технические проверки остаются в текущем private scope, а общие детали
берутся из полного списка и при исчезновении заказа используют последний
согласованный снимок текущего private scope с предупреждением, контрольным
GET и заблокированными новыми действиями. Отсутствие строки не подтверждает
результат незавершённой операции. Закрытые формы остаются ленивыми через
`useRetainedMount`. Resize сохраняет выбранную выдачу и открытые формы.

В C06-B `OrderCasesSection` сохраняет единый lifecycle адресной истории
cases/terms, обращений и прикрепления доказательства. `OrdersWidget` сохраняет
action host выбранного `orderId` в текущем private scope даже вне видимой
страницы. `CustomerActions` и `SellerActions` отображают дополнительные
триггеры и recovery через React portals в привязанные к выбранному заказу
DOM-области деталей. Открытие действия из списка или деталей использует тот же
экземпляр формы, включая замену чека, отмену и проверку оплаты. Новые действия
в деталях учитывают актуальность списка и адресной истории. Композиция
использует одно адаптивное дерево, `OrderDetailGroup` и отдельное
`OrderDetailCalculation`, использующее прежний `getOrderPaymentBreakdown`.
Содержимое сворачиваемых групп остаётся смонтированным; финансовые диалоги
используют прежний `OrderCalculationSummary`. Доставка сохраняет собственный
редактор и адресную историю, ADMIN — существующие agent/session guards.
`CompactImageGallery` отображает ORDER-файлы миниатюрами 96 px и открывает
существующий `FullscreenImageViewer` для текущей группы. Классификация
`getOrderCaseImageGroups` и одиночные scoped GET известных чеков сохраняются;
привязка batch-ответа к ID по порядку не производится. Обычная галерея товара
сохраняет прежний вариант. В ADMIN компактный `AdminImages` включён только
для деталей заказа, где известные чеки отделены от нейтральных вложений.
Пользовательская композиция C06-B использует представления общих компонентов
для участников сделки; данные, версии и адресные anchors продолжают участвовать
в исходных проверках. Ошибка декодирования ORDER-файла передаётся в состояние
раскрытия раздела; повтор использует существующее scoped чтение. Ролевой выбор
прямой отмены и исключение дублирующего нового запроса используют
`promoCancellationMode`; групповой fallback остаётся в исходном action host.

### Route-aware application shell

Для витрины `AppLayout` получает pathname и состояние гостевой сессии и через чистый resolver выбирает mobile chrome:
`browse`, `context`, `account`, `focused` или `auth`. Конфигурация определяет
родительский заголовок и fallback для Back, наличие нижней навигации, mobile
footer и меню кабинета; маршрутизация App Router при этом не дублируется и не
перестраивается.

На ширине `<900` верхняя панель занимает `56 px` в compact и `64 px` в medium
плюс `safe-area-inset-top`. На wide сохраняется desktop header `119 px`.
Нижняя навигация высотой `64 px` плюс `safe-area-inset-bottom` содержит
«Главная», «Категории», «Корзина», «Избранное» и «Профиль» и показывается только
на разрешённых resolver'ом маршрутах. Browse-экраны и продавец сохраняют
нижнюю навигацию; product detail, авторизованный checkout, auth и редактор товара используют
focused/context chrome без неё. Dashboard использует account chrome, а
информационные страницы — context chrome с footer.

После инициализации сессии гостевой `/checkout` использует browse chrome с
поиском и нижней навигацией, без mobile footer. Гостевой `/favorites` сохраняет
browse chrome; `Footer` получает `mobileCompact`, который до `900 px` оставляет
контакты, юридические ссылки и копирайт вместо полной навигации. Desktop footer
сохраняет прежнюю композицию. Гостевые состояния обеих страниц имеют заголовок
раздела и уточнённые тексты на всех размерах; тематические иконки, вертикальные
кнопки `48 px` и отдельный переход в каталог применяются только до `900 px`.

На мобильном `/dashboard` widget `dashboard-home` показывает компактный профиль
и прямой список разделов; прогресс заполнения и плитки обзора скрыты до `900 px`.
Список остаётся доступным при загрузке и ошибке данных профиля, но скрывается
во время редактирования. Skeleton повторяет компактный профиль, ошибка позволяет
повторить его загрузку. Корневой маршрут не открывает отдельное меню кабинета;
на вложенных account-маршрутах меню сохраняется. Desktop-композиция не меняется.

Для `/dashboard/purchase`, `/dashboard/sales`, `/dashboard/products/new`,
`/dashboard/settings` и `/dashboard/security`
resolver задаёт отдельный `title` текущего раздела: Header выводит его как `h1`
на мобильных, а `parentLabel` остаётся названием назначения Back. Повторный
PageHeader этих экранов скрыт до `900 px`; правила «Моих товаров» и edit-маршрута
сохраняются.

В `dashboard-settings` до `900 px` четыре короткие вкладки видны одновременно;
посещённые панели остаются смонтированы и сохраняют ввод при переключении и resize.
Маркеры вкладок показывают несохранённые изменения. Начальное раскрытие карточек
на desktop восстанавливается после mount; на мобильных карточки начинаются
свёрнутыми, открытие одной закрывает остальные без сброса полей.
Ошибки справочников и пользовательских настроек имеют retry и блокируют запись;
загруженная форма остаётся смонтирована при ошибке фонового запроса.

Локальный `useSettingsDraft` хранит базу сравнения React Hook Form отдельно от
изменяющегося Query cache. Фоновая загрузка не заменяет dirty-ввод. Мутации
выполняются последовательно; после них выполняется чтение подтверждённых данных.
При частичном успехе введённые значения сохраняются, повтор отправляет только
отличия от подтверждённой базы. Если итоговое чтение не удалось, новые записи
блокируются до retry чтения: create-контракты не возвращают ID. Выключение
существующего способа обозначается как удаление после сохранения. Черновики
реквизитов и пароли не сохраняются в browser storage.

Панель сохранения активной вкладки появляется на мобильных при изменениях,
учитывает shell offsets и Visual Viewport, резервирует место под собой и передаёт
свой отступ уведомлениям. Адресная форма использует собственные действия;
компактное отображение адресов включается только настройками. `dashboard-security`
сохраняет существующий контракт смены пароля, поддерживает password autocomplete,
постоянную подсказку требований и ошибку запроса внутри формы. Успех очищает поля
и сбрасывает их видимость, ошибка сохраняет ввод.

В `widgets/orders` мобильная композиция содержит один список: сначала заказы,
требующие действия, затем остальные активные и завершённые. Фильтры и сортировка
локальны и используют загруженные заказы и доменные правила; отдельные запросы
для счётчиков не выполняются. На мобильных доступны быстрые фильтры и диалог
с применением выбора, компактные loading/error/empty states с retry и ссылками.
Desktop-композиция переключается CSS; общий диалог деталей сохраняется при resize
и занимает весь экран ниже `900 px`. Некорректный комментарий истории пропускается.

Начальная ошибка заказов показывает error/retry; ошибка фонового чтения сохраняет
список и открытые формы. Локальный context `widgets/orders` блокирует новые действия
до успешного retry, не прерывая pending-запись и её результат. Feature-диалоги оплаты
и подтверждения принимают `actionsAvailable`, `onRetry`, `retryPending`: загрузку можно
повторить внутри открытого диалога. Остальные order-диалоги читают context
внутри widget. Cancel/review используют только переданный open-state: все способы
закрытия защищены pending guard, reset выполняется при следующем открытии или после
выхода анимации того же открытия. Поздний callback не меняет новое открытие.
`useOrderCancelAction` получает актуальный заказ и роль; `cancelOrder` возвращает
promise settlement и принимает callback успеха конкретной операции. Feature
повторно проверяет BOOKED по props и scoped query cache, сохраняет состояние
неопределённого результата и предоставляет отдельный GET-повтор. Ввод остаётся
в локальном состоянии диалога. Правила отмены и временная ADMIN-политика B4
описаны в [api-and-auth.md](./api-and-auth.md#отмена-получение-отправка-и-группы).

История обращений принадлежит `entities/order`: public API экспортирует
`orderCasesApi`, `useOrderCasesQuery`, `OrderCaseCard`, `getOrderCaseImageGroups`
и cases keys. Карточка получает известные имена участников и slot изображений;
не импортирует widget или соседнюю entity. `widgets/orders` собирает карточки,
приватные галереи и синхронизацию статуса со списком. `OrderImagesSection`
переиспользует защищённый транспорт ORDER для нейтральных изображений заказа,
обращения и отдельного достоверного подтверждения оплаты. Правила запроса,
идентичности файлов и восстановления описаны в
[api-and-auth.md](./api-and-auth.md#история-обращений).

Admin-редактор сохраняет последнюю подтверждённую базу связей и смонтированную форму
при ошибке фонового чтения или mapping. Новые save/restore заблокированы до успешной
загрузки; dirty-поля не заменяются refetch. База привязана к session и ID товара.

Мобильный create-режим `widgets/create-product-form` использует компактную загрузку
фото, отдельный диалог поиска и множественного выбора категорий, а также закреплённую
панель публикации с переходами к незаполненным полям. Выбор категорий применяется
по «Готово». Состояние React Hook Form сохраняется при resize; edit-режим и desktop
сохраняют прежнюю компоновку. Очистка непустой мобильной формы требует подтверждения.
Статус локального черновика отличает успешное сохранение от хранения только в памяти
и ошибки удаления. Ошибка восстановления фото сохраняет их ID, блокирует публикацию
и позволяет повторить загрузку. Контракт формы и правила валидации не изменены.

Отправка create/edit принадлежит экземпляру формы: синхронная блокировка исключает
повторную запись, а поля, категории, фото и сброс недоступны до завершения операции
и перехода. Ошибка записи сохраняет ввод. Подтверждённый edit обновляет baseline
полей и imageIds до cleanup; смена режима/товара создаёт новый экземпляр формы.
Правила завершения и очистки черновика описаны в [api-and-auth.md](./api-and-auth.md).

Mobile search открывается отдельным fullscreen dialog без категорий. Пункт
«Категории» открывает другой fullscreen dialog, где поиск товаров расположен
над иерархией категорий. Overlay surfaces используют `100dvh`, safe areas,
focus trap и возврат фокуса; desktop search и categories drawer сохраняются.

Выбор подсказки в header сбрасывается при изменении данных того же query.
Enter проверяет актуальную строку; если выбранной подсказки уже нет, выполняется
поиск по введённому тексту, как при отсутствии выбора.

Геометрия shell задаётся CSS-переменными `--shell-top-offset`,
`--shell-bottom-offset` и `--shell-sticky-top`. Контент, sticky/fixed controls,
уведомления и overlay gates должны использовать эти offsets вместо локальных
чисел. Закреплённая панель формы измеряет свою высоту и положение экранной клавиатуры
через Visual Viewport; её отступ `--shell-fixed-action-offset` на `html` поднимает
уведомления выше кнопки публикации и удаляется при размонтировании. Route-dependent bottom offset задаётся на корневом элементе через
`GlobalStyles`, чтобы его наследовали и MUI portals. Корневой viewport включает
`viewport-fit=cover`.

## Уход из форм

`AppProviders` устанавливает общий guard из `shared/lib/navigation` для Link,
нативных ссылок, Back/Forward и beforeunload. Формы регистрируют актуальные
dirty/pending через `useUnsavedChanges`; pending блокирует клиентский уход.
`useGuardedRouter` используется в header, мобильных категориях и форме товара:
push/replace требуют подтверждения, программные Back/Forward блокируются при
pending до вызова роутера. Guard использует публичный History API с собственной
числовой меткой позиции, сохраняя состояние Next; приватные router internals
не подменяются. При отмене истории URL восстанавливается до показа подтверждения,
UI не размонтируется; подтверждение разрешает один переход.

Настройки учитывают все посещённые вкладки, включая add/edit адреса.
Локальные закрытия адреса и профиля используют тот же механизм: `AddressForm`
сбрасывает ввод только если `onCancel` не вернул `false`. Профиль и edit товара
учитывают изменения фото; подтверждённое сохранение снимает dirty guard.
Пароли и реквизиты остаются только в памяти. Create сохраняет прежний draft;
его upload защищён guard без дополнительной персистенции.

## Уведомления и модальные окна

`shared/ui/notification` сохраняет единый `useNotification`. Уведомления через
MUI Portal размещаются в активном видимом Dialog, внутри его accessibility tree
и FocusTrap, в потоке содержимого без перекрытия действий. Закрытие уведомления
с клавиатуры возвращает focus внутрь Dialog. Вне Dialog используется глобальный
Snackbar со штатным слоем темы. Доменных зависимостей в `shared/ui` нет.
Регрессии P2-1 описаны в [Testing](./testing.md#интеграционная-приёмка).

## Проверки

Steiger использует recommended-конфигурацию. Для `fsd/segments-by-purpose`
исключены только каталоги `src/app/providers` (композиция React providers
приложения) и `src/shared/assets` (существующие логотипы и иконки).
Это локальное исключение для сложившейся структуры, а не рекомендация создавать
новые assets-сегменты: новые ресурсы следует размещать рядом с использующим их UI.
Остальные правила в этих каталогах и проверка имён других сегментов сохраняются.
Прежнее отключение `fsd/insignificant-slice` не изменено.

После соответствующих кодовых/архитектурных изменений:

```bash
npm run lint
npm run typecheck
npm run architecture:check
```

Дополнительные проверки описаны в [testing.md](./testing.md).
