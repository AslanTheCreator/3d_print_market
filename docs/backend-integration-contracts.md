# Контракты интеграции backend

Текущий frontend — 1.29.0, HEAD `690c9e6`; целевой DEV v1.43, Java `legacy`, принятие Kotlin `modern` не подтверждено. Backend находится в отдельном репозитории. Пути ниже относительно настроенного API_BASE (внешний префикс может включать `/internal-api/v1`); HTTP/сессии/кэш описаны в [API и auth](./api-and-auth.md), сценарии — в [Core flows](./core-flows.md).

Доказательства различаются по силе:

- B1–B4/N1–N2 — ответы backend 15.10.2026 и OpenAPI/JAR v1.36; отдельные параметры повторно прочитаны 16–20.10.2026. Схема не доказывает business validation, rights или atomicity.
- F01–F10/F05/F06/F08 — контракт Java v1.39, контроллеры, JAR/код и OpenAPI. При устаревшем описании используются подтверждённые более поздние изменения.
- QA-FINAL-B1/B2/B3/C01-A — адресные реальные проверки DEV v1.43, digest `sha256:a9f30c23d540dee13813b96e5c1c766eefaa1b400cd5a3c187e03a73c297d492`. Результаты и пределы проверки — [Testing](./testing.md#интеграционная-приёмка). Fixture-прогоны подтверждают frontend, а не права backend.
- Неподтверждённые гарантии и предлагаемые контрактные изменения, включая C01-B, хранятся в [Backend backlog](./backend-backlog.md). Номер Docker-версии и OpenAPI info.version (версия схемы 1.0) не взаимозаменяемы.

## Заказы

| Запрос | Контракт |
| --- | --- |
| `GET /order/customer`, `GET /order/seller` | FindOrderResponse[] текущего участника |
| `GET /admin/actions/agent-orders?page=0&size=50` | FindOrderResponse[] всех агентов, ADMIN |
| `GET /admin/actions/agents/{agentId}/orders?page=0&size=50` | FindOrderResponse[] конкретного агента, ADMIN |

Оба ADMIN списка поддерживают необязательный одиночный `status`; без параметра возвращается очередь без фильтра статуса. Отдельный участнический GET одного заказа не подтверждён; контрольное чтение использует соответствующий список и ID. ADMIN списка заказов использует root sellerId для агента. Массивы без content/totalPages; конец страницы по числу исходных строк, не по отфильтрованным UI-строкам.

| Поле FindOrderResponse | Семантика |
| --- | --- |
| orderId, actualStatus, sellerId/sellerLogin | Фактический статус, продавец/агент; login может отсутствовать |
| product | Снимок товара: название, единичная цена, currency, availability и заказанное количество count; product.imageId — главное фото (nullable), не mainImageId |
| transfer, deliveryCarrier, deliveryAddress, deliveryUrl | Снимок доставки и совместимые поля; nullable, tracking только абсолютный HTTP(S) |
| totalPrice, prepaymentAmount | Старые суммы, не определяют точный платёж; готовые суммы за всё количество, не повторно умножать |
| termsVersion, calculation | Версия условий от 0, серверный расчёт: goods/delivery/total/paid/remaining отдельно, currency+scale |
| canCancel, hasConfirmedPayment | Разрешение прямой отмены и признак подтверждённых денег (может быть null) |
| images, paymentProofImageId, histories | ID файлов заказа, ID текущего чека (null до предъявления, отсутствие = неизвестно), история status/comment/changedAt |
| canLeaveReview, reviewId | Серверное состояние отзыва, nullable ID |
| promotion | Исторический снимок скидки, nullable checkoutId; не lookup текущего промокода |

Статусы: BOOKED, AWAITING_PREPAYMENT, AWAITING_PREPAYMENT_APPROVAL, AWAITING_PAYMENT, AWAITING_PAYMENT_APPROVAL, ASSEMBLING, ON_THE_WAY, DISPUTED, COMPLETED, CANCELLED, FAILED. CANCELLED не тождествен FAILED (спор в пользу покупателя), последний не доказывает возврат денег. Старые POST /order/{id}/FAILED и /order/orders/{id}/dispute/COMPLETED не используются; не заменять новые API историческим /order/{id}/ASSEMBLING для чека в споре. Даты истории допускают ISO и legacy `dd.MM.yyyy HH:mm:ss` (Europe/Moscow); курсор каталога сохраняется исходной строкой.

### Расчёт, доставка и платёжные операции

- `calculation` — отдельные decimal goodsAmount, deliveryAmount, totalAmount, confirmedPaidAmount, remainingAmount, currency, scale, known. Неизвестная доставка null, бесплатная 0. Не выводить недостающую сумму из исторических полей. Проверять точность, валюту, paid + remaining = total, непротиворечивость и актуальную termsVersion. Плановая предоплата старого Float не задаёт точный перевод. В v1.39 OpenAPI number против Java STRING; клиент сохраняет decimal string или исходную JSON-лексему без округления.
- `PUT /order/{id}/delivery` (seller), `PUT /admin/actions/agents/{agentId}/orders/{id}/delivery` (ADMIN) принимают expectedVersion (0 допустим), carrier, address, decimal string deliveryAmount или null, optional reason; допустимые стадии BOOKED/AWAITING_PREPAYMENT/AWAITING_PAYMENT. Ответ ID заказа. `GET .../{id}/terms-history` возвращает общую историю, DELIVERY_CHANGED — payload.before/after.
- Покупатель: `POST /order/{id}/payments/prepayment`, `POST /order/{id}/payments/full` с JSON imageId/expectedVersion. Seller: `POST /order/{id}/payments/review/{approve|return}`; ADMIN: `/admin/actions/agents/{agentId}/orders/{id}/payments/review/{approve|return}`. Approve только expectedVersion; return также reason 1–500 trimmed. HTTP 200 и точный целочисленный ID заказа. payment submit/review, изменение доставки — versioned. Старые status endpoint для платежа не заменяют эти операции.
- PAYMENT_SUBMITTED: payload expectedVersion и imageId в корне; PAYMENT_APPROVED/RETURNED: `request.expectedVersion`, `imageId`, `confirmedPaidAmount` в корне; reason в request. ID события/автора/чека/версия — исходные целочисленные лексемы. Неоднозначные ID/версии/владельцы файла не подтверждают его назначение; отсутствие отдельной стадии в историческом событии не восполняют предположением.
- `POST /order/{id}/dispute/payment-evidence`: expectedVersion, imageId, optional reason; HTTP 200 с ID заказа. Связывает ORDER-файл с исходным OPEN DISPUTE, увеличивает termsVersion, заказ остаётся DISPUTED; проверка и результат решения отдельны.
- Обычное подтверждение seller вызывает `POST /order/{id}/AWAITING_PREPAYMENT`; actualStatus приходит из GET. В v1.43 (B3) при предоплате/изменении доставки/resolve с покрытым итогом известной доставки сервер может перейти непосредственно в ASSEMBLING. При известном нулевом остатке в AWAITING_PAYMENT frontend не требует повторный чек, предлагает сверку. Для бесплатного ASSEMBLING нужны известные согласованные нули total/paid/remaining и версия.
- Отзывы (F07, Java v1.38+): POST /reviews, целая оценка 1–5, optional comment до 500. Заполненный reviewId означает «Отзыв оставлен»; reviewId:null + canLeaveReview:true — buyer COMPLETED/FAILED. Legacy без обоих полей — buyer COMPLETED, отсутствие сведений не доказывает отсутствие отзыва. REVIEW_ALREADY_EXIST/ORDER_NOT_TERMINATED вызывают контрольное чтение; не дублировать POST.

### Изображения и приватность ORDER

`GET /images/metadata?ids=...` для обычных product/avatar возвращает id, originalUrl, mediumUrl, thumbnailUrl, width, height, contentType; сопоставлять по id, не по позиции. F01 использует снимок product.imageId; не подставлять чек вместо фото. Отсутствие ID/файла — placeholder, остальные данные доступны.

OpenAPI v1.36: `GET /images?ids=...` — ImageResponse (fileName/contentType/imageData base64), без ID. Для ORDER обязателен authClient даже при optional Authorization общего API. `POST /images?tag=ORDER&entityId={orderId}` с multipart files и bearer; entityId обязателен для ORDER по business rule. TEMPORARY ID читается как ACTIVE после привязки. Generic API/DELETE не допускают ORDER, хотя OpenAPI перечисляет tag; очистка непривязанных файлов — backend. Отдельный известный proof ID читается адресно; orderImages/caseImages/чек/товар — разные группы.

Реальные v1.36 проверки: участники и ADMIN читают разрешённые ORDER, foreign USER и anonymous получают 200 [] для недоступного ID, ограниченный AGENT — 403; public metadata не раскрывает ORDER, DELETE отклонён. Это свидетельство конкретной версии, не универсальная гарантия storage. v1.43 продуктовые варианты описаны ниже.

## Схема обращений и розыгрышей (OpenAPI v1.36)

`OrderStatus` включает `CANCELLED`; `FAILED` остаётся отдельным значением.
`ProductAvailabilityType`: `PURCHASABLE`, `PREORDER`, `EXTERNAL_PRODUCT`, `GIVEAWAY`.
`ProductStatus`: `ACTIVE`, `AWAITING_GIVEAWAY`, `TIME_EXPIRED`, `BLOCKED`, `DELETED`.

В перечисленных ниже новых object-схемах нет `required`. Поэтому новые DTO
не требуют заполнения всех полей, включая вложенный `product`, связи и
`orderCase`. Ответы дополнительно допускают `null` как защитную политику чтения:
OpenAPI не уточняет nullable, и эта терпимость не утверждает серверную гарантию.
Отсутствие поля не преобразуется в пустой массив, ноль или `false`.
Существующие DTO и обязательность полей seller-формы не ослаблены.

### Обращения (`entities/order`)

| Схема | Поля и wire-типы (все optional) |
|---|---|
| `OrderCase` | `id`, `version`, `orderId`, `openedBy`, `resolvedBy`: integer int64; `kind`: string; `state`: `OPEN / RESOLVED`; `openingComment`, `telegramUrl`, `resolutionComment`: string; `previousOrderStatus`: OrderStatus; `outcome`: `BUYER / SELLER / CANCELLED / REJECTED / LEGACY`; `createdAt`, `resolvedAt`: date-time |
| `OrderCaseDetail` | `orderCase`: OrderCase; `orderStatus`: OrderStatus; `buyerId`, `sellerId`, `productId`, `paymentProofImageId`: integer int64; `count`: integer int32; `totalPrice`, `prepaymentAmount`: number float; `currency`: Currency; `orderImages`, `caseImages`: integer int64[] |
| `OrderCaseSummary` | `caseId`, `orderId`, `openedBy`: integer int64; `kind`: string; `state`: `OPEN / RESOLVED`; `openingComment`: string; `createdAt`: date-time; `orderStatus`: OrderStatus |

В актуальной схеме `currency` — enum `USD/EUR/GBP/JPY/CNY/RUB/CREATE`;
по N2 это валюта товара на момент заказа (`productCurrency`), а не текущего товара.
Логинов участников и признака назначения каждого файла в деталях нет.
`paymentProofImageId`, `orderImages` и `caseImages` сохраняются раздельно.
В `FindOrderResponse` добавлено `paymentProofImageId`: integer int64, с описанием
null до заявления оплаты; поле есть в списках обеих пользовательских ролей и ADMIN.
Оба поля подключены в читаемых frontend DTO на этапе 4, optional/null для старых
ответов. Признак OPEN в текущих списках отсутствует; см. C01-B.

| Запрос | Подтверждённая структура |
|---|---|
| `GET /order/{orderId}/cases` | OrderCaseDetail[] |
| `GET /admin/actions/order-cases` | OrderCaseSummary[]; query `state` (default OPEN), `limit` (default 50), `offset` (default 0) |
| `GET /admin/actions/order-cases/{caseId}` | OrderCaseDetail |
| `POST /order/{orderId}/cancellation-request` | Обязательный query `comment`; без `imageIds` |
| `POST /order/orders/{orderId}/DISPUTED` | Обязательный query `comment`, optional query `imageIds`: integer int64[] |
| `POST /order/{orderId}/payment-appeal` | Обязательный query `comment`, optional query `imageIds`: integer int64[] |
| `PUT /admin/actions/order-cases/{caseId}/telegram-url` | Обязательный query `url` |
| `POST /admin/actions/order-cases/{caseId}/resolve` | Обязательные query `outcome`, `comment`; caseId передаётся в path, не в body |
| `POST /order/{orderId}/CANCELLED` | JSON CloseOrderRequest: `closureReason`, `comment`; orderId только в path |

В OpenAPI параметр `resolve.outcome` включает `LEGACY`. Документ требований
явно запрещает новое решение с ним: `OrderCaseOutcome` допускает чтение
`LEGACY`, а `OrderCaseResolutionOutcome` и `ResolveOrderCaseRequest` исключают его.
`kind` в схеме — произвольная строка; закрытый frontend union
`CANCELLATION_REQUEST | DISPUTE | PAYMENT_APPEAL` взят из backend-документа.

### Розыгрыши (`entities/product`)

| Схема | Поля и wire-типы (все optional) |
|---|---|
| `GiveawaySettingsRequest` | `enabled`: boolean; `telegramUrl`, `rules`, `homeText`: string; `startAt`, `endAt`: date-time; `winnersCount`: integer int32 |
| `GiveawayResponse` | `productId`: integer int64; `name`, `description`, `telegramUrl`, `rules`, `homeText`: string; `imageIds`: integer int64[]; `startAt`, `endAt`: date-time; `winnersCount`: integer int32; `status`: ProductStatus |
| `AdminGiveawayProductResponse` | `product`: raw Product; `imageIds`: integer int64[]; `categories`: CategoryDto[] с `id`, `name` (без обязательного дерева `childs`) |

Raw Product содержит существующие товарные поля, `used` и
`giveawayEnabled`, `giveawayTelegramUrl`, `giveawayStartAt`, `giveawayEndAt`,
`giveawayWinnersCount`, `giveawayRules`, `giveawayHomeText`. Последние имеют
соответственно boolean, string, date-time, date-time, integer int32, string,
string. `giveawayEnabled` не выводится из `status`.

| Запрос | Подтверждённая структура |
|---|---|
| `GET /giveaways/active`, `GET /giveaways/products/{productId}` | GiveawayResponse |
| `GET /admin/actions/giveaways/history` | Product[]; query `page` (default 0), `size` (default 50) |
| `GET /admin/actions/giveaways/{productId}` | AdminGiveawayProductResponse |
| `PUT /admin/actions/giveaways/{productId}` | JSON GiveawaySettingsRequest непосредственно, без `{ giveaway: ... }` |
| `POST /products`, `PUT /admin/actions/agents/{agentId}/products/{productId}` | JSON CreateOrUpdateProductRequest: `name`, `description`, `price`, `prepaymentAmount`, `categoryIds`, `count`, `currency`, `originality`, `availability`, `used`, `externalUrl`, `giveaway`, `imageIds`; `giveaway` ссылается на GiveawaySettingsRequest |

`AdminGiveawayProductRequest` — отдельный структурный вариант последней схемы
с `availability=GIVEAWAY`. Остальные поля optional согласно OpenAPI: это не
утверждение о минимальном валидном запросе; правила B3 ниже подтверждены отдельным ответом.
Он подключён к POST /products только административной формой этапа 10.
`ProductCreateModel` и `EditableAvailability` допускают только
`PURCHASABLE | PREORDER`; runtime seller mapper отклоняет также `GIVEAWAY`.
`AdminProductInput` явно различает EXTERNAL_PRODUCT и GIVEAWAY с вложенными настройками.
Обычная seller-модель не расширена. Связи преобразованного товара читаются из полного
AdminGiveawayProductResponse, а не публичного /product/{id}.

20.10.2026 повторно проверены OpenAPI PUT /admin/actions/agents/{agentId}/products/{productId},
CreateOrUpdateProductRequest и AdminGiveawayProductResponse: существующий endpoint,
вложенный GiveawaySettingsRequest и N1 GIVEAWAY_WINDOW_OVERLAP. Success body по-прежнему
не используется. Реальные записи backend не выполнялись; контракт не изменялся.

OpenAPI включает техническое значение валюты `CREATE` в raw Product и
CreateOrUpdateProductRequest. Оно сохранено только в новых административных
wire-моделях розыгрыша; общий `Currency` и варианты seller-форм не расширены.
Назначение `CREATE` и влияние поля `used` backend-документ не объясняет:
новая бизнес-логика для них не добавлена.

### B3 — создание и правила GIVEAWAY

20.10.2026 повторно прочитаны POST /products и CreateOrUpdateProductRequest работающей
OpenAPI: обязательная Authorization, JSON с вложенным GiveawaySettingsRequest,
400 GIVEAWAY_WINDOW_OVERLAP. Успешный response body не описан и UI не извлекает из него ID.
Правила минимального payload подтверждены ответом B3; при сверке схемы реальные записи не выполнялись. Последующий real DEV v1.36 подтвердил сценарий создания.

ADMIN создаёт через POST /products с availability=GIVEAWAY и вложенным giveaway;
продавцу приходит 403 ACCESS_DENIED. Продавецкие реквизиты/соцсеть не требуются.

| Поля | Подтверждённое правило |
|---|---|
| price, currency | Можно опустить: сервер установит 0 и RUB |
| count | Можно опустить; сохраняется null. Переданные 0/отрицательное отклоняются до обнуления |
| prepaymentAmount | Не передавать; сохраняется null, переданное значение проходит общую проверку |
| categoryIds, imageIds, externalUrl | Связи optional, допустимы пустые массивы; externalUrl не требуется |
| name, description | Хранение допускает null; заполнить для видимой карточки |
| giveaway.enabled | При создании default true; при true endAt должен быть в будущем |
| telegramUrl | Обязательная HTTPS-ссылка на точный t.me/telegram.me с непустым путём |
| startAt, endAt | Обязательные ISO 8601 с timezone; startAt < endAt |
| winnersCount, rules, homeText | Положительное целое число; обязательные непустые тексты |

Периоды включённых розыгрышей не пересекаются; отключение скрывает выдачу,
но не отменяет проверку корректности настроек. Плановый статус AWAITING_GIVEAWAY,
начавшийся ACTIVE.

## Матрица обращений и отмены

Согласованы B1/B2/B4/N1/N2 15.10.2026, существенные расширения F06/F19 применены позднее.

| Действие | Условия и ответ |
| --- | --- |
| Прямая отмена buyer | canCancel=true, hasConfirmedPayment=false, согласованный нулевой paid; POST /order/{id}/CANCELLED JSON {comment}; ответ ID заказа. Для бесплатного ASSEMBLING подтверждены права обеих сторон F19. |
| Прямая отмена seller | BOOKED или подтверждённый бесплатный ASSEMBLING по F19; JSON CloseOrderRequest {closureReason, comment} для обычной seller отмены, действующий групповой payload — ниже. |
| CANCELLATION_REQUEST | Buyer — подтверждённые деньги, canCancel=false, допустимый статус; seller — AWAITING_PREPAYMENT без proof или AWAITING_PAYMENT без proof и prepaymentAmount null/0. F18 допускает индивидуальный запрос при отказе групповой отмены, включая BOOKED; F19 — бесплатный допустимый заказ. OPEN, статус сохраняется, imageIds отсутствует. |
| DISPUTE | Buyer/seller своего заказа; платные: AWAITING_PREPAYMENT_APPROVAL, AWAITING_PAYMENT, AWAITING_PAYMENT_APPROVAL, ASSEMBLING, ON_THE_WAY и paymentProofImageId не null. Бесплатный согласованный ASSEMBLING/ON_THE_WAY — без чека. OPEN, DISPUTED; optional imageIds. |
| PAYMENT_APPEAL | Только buyer CANCELLED, нет OPEN, никогда ранее PAYMENT_APPEAL даже RESOLVED. OPEN, DISPUTED; optional imageIds. |
| ADMIN resolve | Только OPEN, непустой comment; cancellation CANCELLED/REJECTED, dispute BUYER всегда для допустимого OPEN, SELLER только при previousOrderStatus=ON_THE_WAY, appeal BUYER/SELLER возвращает CANCELLED. LEGACY исключительно чтение. |
| ADMIN CANCEL | `POST /admin/actions/agents/{agentId}/orders/{orderId}/CANCEL?comment=...` для агента, исходный BOOKED → CANCELLED. CONFIRM/SHIP отдельные (BOOKED/ASSEMBLING). Human ADMIN bearer, не agent token. |

Один OPEN на заказ, непустой comment в действующем контракте, ответ create cancellation request — ID обращения, endpoints dispute/appeal — проверять подтверждённый wire response. Свежие GET заказа и cases после записи; при 409 OPEN нет ID конфликтующего обращения. Автор, версия и связь с заказом/агентом проверяются, одинаковые попытки одной роли в разных вкладках могут неразличимы. Не утверждать возврат денег: UI не выполняет финансовый refund, отдельного API нет. Backend atomicity и новые разрешения — [backlog](./backend-backlog.md).

В реальном B3 v1.43 F19 проверены paid/preorder/free переходы, scheduler и конкуренция. Склад: обычный reserve уменьшается при BOOKED; отмена free ASSEMBLING и CANCELLED cancellation request восстанавливают, REJECTED нет. DISPUTE BUYER из ASSEMBLING восстанавливает; из ON_THE_WAY BUYER/SELLER не восстанавливают. PREORDER при проверенных данных не резервирует; count=null не уменьшается. Повтор resolve 409 не даёт повторного stock effect. Это подтверждено на конкретной матрице, не полная спецификация всех складских переходов.

## Checkout и промокоды (F15–F18)

- `POST /order/promo/preview`: {items:[{productId,count}], code?}, все выбранные позиции включая иных продавцов. code optional, одна строка; scope quote — товар/количество, не доставка. Сервер объединяет повторные позиции, сортирует по productId. Сопоставлять по productId, использовать normalized code и quote исходного набора.
- `POST /order/BOOKED`: JSON массив с addressId + transferId или deliveryCarrier (OZON/YANDEX/RUSSIAN_POST) и deliveryAddress, товары/количество и комментарий в подтверждённом payload; `X-Checkout-Quote`, `Idempotency-Key` UUID, optional `X-Promo-Code`. HTTP успех — массив уникальных положительных integer ID на позицию в порядке productId. Retry точного тела/ключа после неизвестного исхода только по явной команде, не новый UUID. Серверный legacy contract требует миграцию V1.35.
- Preview: eligibleGoodsAmount — стоимость применимых товаров до скидки, при отсутствии кода null; discountAmount — суммарная скидка, строки по позициям с originalGoodsAmount/discountAmount/goodsAmount в currency/decimal. Доставка отдельно. Не применять скидку к другой валюте, доставке или ещё раз к серверному goodsAmount. Preview не устанавливает окончательную предоплату.
- Исторический promotion у buyer/seller/ADMIN: код, исходная стоимость и скидка, checkoutId UUID/null; после отключения/удаления промокода сохранён. Отображение только с согласованным расчётом goods = original - discount. Группа F18 определяется UUID и сторонами. `409 ORDER_PROMO_GROUP_REQUIRED` требует явного согласия после сверки всей группы. `POST /order/{id}/CANCELLED` с JSON {comment,cancelPromoGroup:true}, HTTP 200 с ID исходного заказа. `ORDER_PROMO_GROUP_CANNOT_CANCEL` → индивидуальный запрос отмены, если доступен. Для групп: исключать CANCELLED/FAILED и DISPUTED с OPEN PAYMENT_APPEAL; не считать отсутствующую строку отменённой. В v1.43 B2 подтверждены реальные группы, сохранность скидки и независимых заказов. Внутренний rollback и потеря ответа после записи не подтверждены.
- Бюджет доставки checkout рассчитывается один раз на выбранного продавца, не является серверным расчётом каждого заказа. Backend обязательства BE-P1-03.

### Административные промокоды

| Запрос | Данные |
| --- | --- |
| GET /admin/promocodes | page zero-based, size 1–100, фильтры sellerId/status, массив без total |
| GET /admin/promocodes/{id} | Карточка |
| POST /admin/promocodes | code, sellerId, currency, minGoodsAmount, discountAmount, expiresAt; HTTP 201 |
| PATCH /admin/promocodes/{id}/status | JSON {enabled:boolean} |
| DELETE /admin/promocodes/{id} | HTTP 204 |

code 1–64 латинские буквы/цифры/underscore/hyphen, minGoodsAmount ≥0, discountAmount >0, decimal strings до двух знаков, RUB/USD/EUR/GBP/JPY/CNY, expiresAt ISO с timezone. Эффективный status, не только enabled: ACTIVE можно отключить, DISABLED включить, EXPIRED нельзя включить. PROMO_CODE_DUPLICATE 409 отображается у кода. Проверять роль и actual response, не угадывать итог.

## Каталог, цены и 18+

- ProductAvailabilityType PURCHASABLE/PREORDER/EXTERNAL_PRODUCT/GIVEAWAY; ProductStatus ACTIVE/AWAITING_GIVEAWAY/TIME_EXPIRED/BLOCKED/DELETED. EXTERNAL_PRODUCT: count=null неограниченный, count=0 нет доступного остатка; externalUrl в публичном ответе null. Seller create/edit модели только PURCHASABLE/PREORDER, admin/import отдельно.
- `POST /products/find` шесть сортировок DATE_ASC/DESC, PRICE_ASC/DESC, SELLER_RATING_ASC/DESC, независимо от справочника SORT_BY. Первая page size/sortBy; следующая lastId и ровно lastCreatedAt/lastPrice/lastSellerRating по выбранному режиму. lastCreatedAt исходная строка, 0/null cursor сохраняются. Не сортировать отдельные порции клиентом; серверный порядок и фильтры обязательны. `/products/names/find?name=...` авторизованным передаётся bearer; includeAdult отсутствует.
- Product detail гостевой SSR `GET /product/{id}`; при 403 ADULT_CONTENT_RESTRICTED только нейтральное metadata/noindex, клиент после восстановления сессии проверяет через authClient. Возраст решает backend, не cookie локального gate.
- v1.43: public metadata id, originalUrl/mediumUrl/thumbnailUrl, width/height/contentType. Варианты `/images/{id}/{variant}` на точном origin API, отдельно проверяют JWT, no-store, без redirect; недоступный metadata/images ID отсутствует в массиве, GET variant 404. Публичный GET использует guest, authClient — подтверждённую сессию. Старые product-bucket paths блокируются до optimizer cache; warmed legacy cache и 18+ adult ADMIN остаются непроверенными (B1). Для редактора ADMIN обычный товар F13 имеет отдельный сценарий, права зависят от типа/доступа; полная protected relations гарантия — BE-P1-05.

## Ошибки

Структурированная форма `{code,message,status,timestamp,details}`; нормализовать и не-JSON/network errors. Логика использует подтверждённую пару code/status, message — безопасное пояснение. Не любую 400/409 считать одним бизнес-кодом. Точный ID из response и контрольный GET для write, неизвестный результат не равен отказу. Полнота кодов OpenAPI не доказана.

| Код или статус | Обработка |
| --- | --- |
| 401 TOKEN_INVALID_OR_EXPIRED, 403 ACCESS_DENIED | Сессия/права, чувствительные mutations без replay |
| 404 ORDER_NOT_FOUND/PRODUCT_NOT_FOUND/IMAGE_NOT_FOUND | Актуализировать данные, image placeholder; привязка кодов к отдельным case операциям требует подтверждения |
| 400 BAD_REQUEST/INVALID_REQUEST/ORDER_PAYMENT_INVALID/INVALID_TRANSFER/COUNT_INVALID | Поле/этап/правило, непустой comment, повтор чтения по сценарию |
| OUT_OF_STOCK/NOT_ENOUGH_STOCK/PRODUCT_NOT_PURCHASABLE | Перечитать корзину/остаток/товар, блокировать неизвестный stock |
| 409 ORDER_TERMS_STALE, ORDER_LEGACY_RECONCILIATION_REQUIRED | Свежие условия, ручное согласие; legacy сверка ADMIN |
| 409 ORDER_CASE_ALREADY_OPEN | Сверка существующего OPEN, конфликт не содержит caseId |
| 409 PAYMENT_APPEAL_ALREADY_EXISTS, ORDER_CASE_ALREADY_RESOLVED | Не дублировать, читать историю/решение |
| 400 ORDER_CASE_INVALID_TRANSITION, ORDER_CASE_INVALID_OUTCOME | Проверить статус/вид/previousOrderStatus, сохранить ввод |
| 400 GIVEAWAY_WINDOW_OVERLAP | Ошибка дат |
| REVIEW_ALREADY_EXIST, ORDER_NOT_TERMINATED | Закрыть форму, читать заказы/отзывы |
| PARTICIPANT_ALREADY_EXISTS, VERIFICATION_COOLDOWN, VERIFICATION_DAILY_LIMIT | Email-specific ошибка; cooldown с подтверждённым retryAfterSec, limit отдельно |
| PROMO_CODE_INVALID/NOT_FOUND/DISABLED/EXPIRED/NOT_APPLICABLE/MINIMUM_NOT_MET/DISCOUNT_TOO_HIGH | Сохранить code/экран, предложить проверить/убрать; порог из message |
| CHECKOUT_QUOTE_REQUIRED (400), CHECKOUT_QUOTE_STALE (409) | Новый расчёт и явное подтверждение |
| CHECKOUT_REQUEST_KEY_REQUIRED (400), CHECKOUT_REQUEST_KEY_CONFLICT (409) | UUID и при конфликте ручная сверка прежней попытки |
| ORDER_PROMO_GROUP_REQUIRED/CANNOT_CANCEL (409) | Группа или разрешённая индивидуальная отмена |

## Ограничения C01-B

v1.43 GET списков покупок/продаж содержит actualStatus, termsVersion, paymentProofImageId, histories, images, но не summary OPEN/актуального возврата. Даже при OPEN и неизменном ASSEMBLING отсутствие поля не доказывает отсутствие обращения; отказ записи 409 ORDER_CASE_ALREADY_OPEN наблюдался. Новая сессия использует адресные чтения и scoped наблюдения. Полноценные подсказки в строке до открытия деталей без N+1 требуют [C01-B](./backend-backlog.md#c01-b--списки-и-история-заказов).

ADMIN v1.43 для обычного продавца: agent terms-history 404 PARTICIPANT_NOT_FOUND, participant terms-history под ADMIN 403 ACCESS_DENIED. Для ранее созданного заказа агента 200 с пустой history. До авторизованного обычного route ADMIN может отображать известные изображения с предупреждением и повторным чтением, но полную классификацию истории гарантировать нельзя. Непустая история ADMIN проверена отдельно на fixture.

Согласованные B1–B4/N1–N2 и их историческое происхождение сохранены в реестре. Дополнительные ограничения OpenAPI v1.36/v1.39: missing required/nullable, для некоторых успешных POST/PUT не задана схема, enum LEGACY и ORDER DELETE шире business rules, CREATE/used не объясняют бизнес-семантику. Использовать текущие DTO и не угадывать значения. Для атомарности/идемпотентности платежей, case ID при 409, точной плановой предоплаты и legacy money — [Backend backlog](./backend-backlog.md).
