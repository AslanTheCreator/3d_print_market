# Frontend backlog

Источник текущего плана — согласованный реестр ручной приёмки QA-FINAL-C и DOCS-01, HEAD `690c9e6`. Технический долг ведётся здесь. Доказательства предыдущих исправлений учитываются, но не превращаются в новые обязательства без проверки актуальности. Статусы: OPEN, IN PROGRESS, READY FOR REVIEW, WAITING BACKEND, NEEDS VERIFICATION, PARTIALLY FIXED, ACCEPTED WITH LIMITATIONS, CLOSED. Приоритеты из QA-FINAL-C сохраняются; для групп без согласованного приоритета он уточняется при постановке.

## План релиза v1.30.0

| Этап | Приоритет | Статус | Условие завершения |
| --- | --- | --- | --- |
| C01-A | — | ACCEPTED WITH LIMITATIONS | Консолидация обращений и возврата доказательств завершена и принята; ограничения C01-B сохранены |
| C01-B | — | WAITING BACKEND | [Три условия интеграции](./backend-backlog.md#c01-b--списки-и-история-заказов); затем адаптация и адресная приёмка |
| DOCS-01 | — | CLOSED | Консолидация и документационные проверки завершены; независимое ревью ACCEPTED |
| PERF-01 | P1 | OPEN | PERF-01-A CLOSED, PERF-01-B ACCEPTED WITH LIMITATIONS, PERF-01-C OPEN совместно с C06 |
| C02 / C-BUG-05 | P1 | PARTIALLY FIXED | C02-A ACCEPTED WITH LIMITATIONS, C02-B WAITING BACKEND (BE-P1-18) |
| C03 | P2 | CLOSED | C-BUG-01, C-UX-18, C-UX-23 FIXED, независимое кодовое и визуальное ревью ACCEPTED |
| C04 | P2 | CLOSED | C-BUG-04, C-UX-13, C-UX-20, C-UX-21, C-UX-22 FIXED, независимое кодовое и визуальное ревью ACCEPTED |
| SEC-01 | P1 | PARTIALLY FIXED | SEC-01-A CLOSED, SEC-01-B ACCEPTED WITH LIMITATIONS; SEC-01-C ACCEPTED WITH LIMITATIONS, SEC-01-D ACCEPTED (остаточный риск), TEST-01 CLOSED, Docker runtime smoke PASS на SHA SEC-01-C/D |
| C05 | P2 | CLOSED | C-UX-14, C-UX-15, C-UX-16 FIXED, независимое кодовое и визуальное ревью ACCEPTED (0/0/0/1) |
| TEST-02 | — | OPEN | Адресная диагностика 5 FAIL и 1 FLAKY исходного Frontend CI SEC-01-C/D |
| C06 | — | OPEN | Покупки и продажи, предварительное согласование дизайна |
| C07 | — | OPEN | ADMIN, предварительное согласование концепции и отдельных контрактов |
| C08 | — | OPEN | Публичные розыгрыши, предварительное согласование дизайна |
| Финальная приёмка и выпуск | — | OPEN | По [release gates](./production-readiness.md) и [процедуре выпуска](./deployment.md) |

Следующий этап — передача единого списка требований backend и продолжение независимой frontend-разработки. C01-B не блокирует независимые задачи.

## PERF-01 — большие списки заказов (P1, OPEN)

Подтверждена существенная задержка UI на DEV backend v1.43, production build принятых изменений C01-A (база `f3661a1`, patch SHA-256 `0e9bdd165da3450bb3c7494c7174c4d1c524deb28a77779aacf564b468d2f8e3`; backend digest `sha256:a9f30c23d540dee13813b96e5c1c766eefaa1b400cd5a3c187e03a73c297d492`). Источники измерения: локальные артефакты `C01-A-PERF-01-report.md` и `C01-A-PERF-01-results.json` от 24.12.2026.

| Список | Заказов | JSON, байт | GET медиана, мс | Появление списка, с | Max long task, с |
| --- | ---: | ---: | ---: | ---: | ---: |
| Продажи | 218 | 347660 | 549 | 14,41 | 14,25 |
| Покупки | 237 | 375868 | 599 | 73,92 | 72,74 |
| Новый продавец | 1 | 1935 | 13 | 0,39 | 0,084 |
| Новый покупатель | 1 | 1936 | 12 | 0,61 | 0,090 |

Методика: 3 авторизованных GET до завершения body на роль, затем отдельный Chromium context 1280×900, login и полная навигация. Время UI от начала навигации, Long Tasks API (≥50 мс), бюджет наблюдения 90 с. Одна browser-выборка на аккаунт. Все 12 GET — 200; HTTP 5xx и pageerror не наблюдались. В больших списках DOM доступность кнопки деталей подтверждена, видимость открытого диалога в окне наблюдения — нет. После попытки открытия у продавца один GET history и один cases, у покупателя 0/0; роста GET историй пропорционально заказам не обнаружено. Два ERR_ABORTED list GET с неизвестной причиной. Сырые CDP дельты лёгких сценариев не сопоставимы при смене renderer.

PERF-01-A — **CLOSED**, ROOT CAUSE CONFIRMED. На `ad5f25b9` рассылка Query Cache observer lifecycle events тысячам подписчиков запускала `orderCaseEvidence`/`competingOrderWrite`, `getQueryData` и хеширование ключей. На тех же больших наборах исторический baseline `f3661a1` дал 6,57/23,96 с (продажи/покупки), `ad5f25b9` — 14,68/83,51 с. C01-A усилил ранее существовавшую проблему в 2,23/3,49 раза. Диагностическое исключение observer events уменьшило `getQueryData` с 19,33/77,36 млн до 121791/163777; эта инструментализация удалена.

PERF-01-B использует адресный dispatcher на QueryClient (exact/prefix, query и mutation state, связанные scoped keys), условное наблюдение истории возврата, ленивый mount action dialogs и первоначально активного responsive-дерева с сохранением уже активированных деревьев. Критичные операции продолжают использовать scoped cache и существующие проверки перед записью. Контроль до поздней оптимизации на исходной машине: 3,04/4,11 с, 3/3 cache listeners вместо 5712/6192.

Финальная большая fixture-серия на другом компьютере (Node 26.13.0, Chromium 158, 1280×900, Intel i5-1135G7, 8 logical CPU, 15,5 GiB) использует пять production-прогонов на роль с идентичными историческим количествами, распределениями статусов и размерами синтетического JSON. На DEV v1.43 доступны меньшие списки, 43 продажи (72813 байт) и 51 покупка (86772 байта); прямое сравнение с историческим DEV исключено.

Локальный baseline `ad5f25b9` собран из отдельного Git archive с тем же lockfile и Node/Chromium. По одному контрольному initial-list прогону на тех же fixtures: продажи 47874 мс, max long task 54479 мс, 5712 listeners, 2651 observers; отображение покупок не подтверждено за 180000 мс. Это локальное контрольное сравнение с большой fixture-серией, без повторного исторического профилирования C01-A.

| Показатель, мс (медиана / максимум) | Продажи 218 | Покупки 237 | Бюджет |
| --- | ---: | ---: | ---: |
| Первоначальный список | 3282 / 5258 | 5163 / 7360 | 3000 / 4000 |
| Открытие деталей | 974 / 1255 | 1499 / 1943 | 1000 / 2000 |
| Фильтр завершённых | 235 / 347 | 411 / 771 | 500 / 1000 |
| Восстановление всех | 1409 / 1790 | 2960 / 4279 | 500 / 1000 |
| Сортировка | 590 / 702 | 677 / 868 | 500 / 1000 |
| Фоновое применение изменённого fixture payload | 892 / 1126 | 1664 / 2050 | максимум 1000 |
| Long task, максимум | 1794 | 4051 | 500 |
| `getQueryData` (от выпуска ответа списка до завершения монтирования) | 24500 | 24893 | 500000 |
| Чтения `getQueryData` во время observer lifecycle events | 0 | 0 | 0 |

3 cache listeners на каждую роль, 456/845 Query observers, до открытия деталей 0 GET cases/history и по одному каждого вида при открытии. Отдельная mobile fixture покупок: 4890 мс список, 1108 мс детали, max long task 3014 мс. По одному fixture-заказу: 1773/1674 мс список, 417/517 мс детали, max long task 206/300 мс. Остаточный CPU профиль и размер React-дерева (44941/50756 fibers) указывают на синхронное монтирование и повторный render больших списков с MUI/Emotion, React и затратами приложений; адресная рассылка больше не доминирует. Для достижения всех бюджетов требуется отдельное обоснование дальнейшего сокращения объёма одновременного render и согласование scope.

Пять отдельных real DEV read-only прогонов на меньших списках: продажи — list 3523/5114 мс, details 563/593 мс, filter 140/152 мс, restore 512/786 мс, sort 428/483 мс, max long task 701 мс; покупки — 3273/3694, 510/763, 157/258, 731/859, 422/442, max long task 1125 мс соответственно. GET body медиана по трём чтениям 1400/1116 мс. Фоновая сверка продвинула query state и сохранила согласованную DOM-проекцию (119/174 и 124/149 мс); внешнее изменение real payload не проверялось. В real серии наблюдались aborted list/frontend requests, cases/history только при открытии деталей, HTTP 5xx и pageerror не зафиксированы.

Адресные проверки текущего frontend: 137/137 model, 62/62 desktop и 11/11 mobile production fixture, ещё 2/2 desktop и 2/2 mobile lifecycle на Next dev Strict Mode. Дополненная проверка cleanup обоих cache dispatcher прошла адресно, seller resize/recovery с проверкой возврата фокуса после закрытия диалога — на production и Next dev. Lint, typecheck, architecture:check, production build прошли. Первоначальная dev-регрессия через 127.0.0.1 была прервана после восьми таймаутов; целевые Strict Mode сценарии прошли через localhost, а вся выбранная production-регрессия — на standalone. Эти fixture-проверки подтверждают frontend-сценарии и проверки контрактов, real DEV использовался для чтения и performance.

PERF-01-B — **ACCEPTED WITH LIMITATIONS**. Независимое кодовое ревью полного `PERF-01-B-review-ad5f25b9.patch` (SHA-256 `26d83a7258da2aed7bae1767942451d0122cbc6099982de3dfd63a980b44ea73`) завершено, Blocker/Major/Minor/Nit — 0/0/0/0. Адресные подписки, сокращение observers и оптимизация lifecycle приняты. Общие бюджеты производительности больших списков достигнуты частично.

PERF-01-C — **OPEN**, оптимизация остаточной нагрузки рендеринга совместно с C06. В рамках будущего редизайна покупок и продаж рассмотреть сокращение одновременно монтируемого React/MUI-дерева с сохранением финансовых и security guarantees. Конкретное техническое решение требует отдельного согласования.

PERF-01 остаётся **P1 OPEN** и обязательным условием публичного запуска. Для закрытия действуют согласованные численные бюджеты, функциональные гарантии и [production readiness gate](./production-readiness.md). Field metrics и устойчивость под нагрузкой оцениваются отдельно.

## C02 — Стабильность изображений (P1)

- **C02-A — ACCEPTED WITH LIMITATIONS**. Независимое кодовое ревью `C02-review-ed13092.patch` (SHA-256 `a7d8b51f473d24f676a806955cf09f54aa931aa7e05259e4687371857bf73633`) завершено, Blocker/Major/Minor/Nit — 0/0/0/0. Устранение избыточных циклов загрузки в действующем контракте принято.
- **C02-B — WAITING BACKEND**. Дальнейшая оптимизация зависит от согласования [BE-P1-18](./backend-backlog.md#p1--контракт-и-интеграция), предложение остаётся OPEN. Обязательные серверные проверки доступа сохраняются. Нативное переключение окон ОС остаётся сценарием финальной ручной приёмки.
- **C-BUG-05 — PARTIALLY FIXED**. На production build `ed13092` и после C02 в browser fixture три последовательных перепроверки одного API-изображения каталога дали 4 GET варианта (включая initial), 1 GET metadata, 4 create/3 revoke Object URL и 3 события загрузки в обоих вариантах. Повторные монтирования DOM `<img>` сокращены с 3 до 0, монтирования skeleton с 6 до 3. Старая картинка и её URL скрыты и освобождены до успешной проверки; новый ответ с изменёнными байтами того же URL отображается, 404 удаляет изображение, успешная перепроверка восстанавливает его. При unmount созданные URL освобождаются. Аналогичный lifecycle подтверждён для собственного товара и checkout.
- В защищённой карточке на один focus cycle до исправления выполнялись 2 GET medium, один до завершения обязательной проверки карточки и второй после монтирования галереи. После изменения — 1 GET medium после успешной проверки карточки, 0 GET medium при pending/denied; тот же результат подтверждён для восстановления сети. Чтение detail и metadata сохранено. Gallery/fullscreen, QA-05, F12-R, private scope, размеры и fallback прошли адресные fixture-регрессии. На локальном DEV v1.43 с прежним digest guest/adult получали разрешённые варианты, guest/minor — 404 для существующего 18+ товара и пустую metadata, no-store без redirect. В реальном браузере при управляемом visibilitychange подтверждена перепроверка разрешённого изображения, у adult одна цепочка detail → metadata → medium; у minor галерея отсутствует. Headless-переключение вкладок через `bringToFront` не создало событий focus/visibility, отдельное воспроизведение OS-level переключения окон не подтверждено.
- Проверки: 13/13 C02/QA-05, 21/21 адресная browser/access регрессия, 4/4 выбранных lifecycle (включая новый сценарий собственного товара и усиленные assertions cleanup/reconnect/checkout), дополнительно 1/1 каталог с сетевым сбоем, отсутствующей metadata и восстановлением, 10/10 существующих model и 1/1 новый model отмены старых image bytes. На реальной гостевой главной подтверждены первоначальное изображение, новый разрешённый URL после visibilitychange и сохранение DOM-элемента. Lint, typecheck, architecture:check, production build и git diff --check прошли.
- Остаётся неизбежный период skeleton до успешной проверки доступа и декодирования нового ответа. API v1.43 передаёт бинарные данные с no-store при каждой проверке, включая неизменный вариант. Ранее полученные байты нельзя показывать до разрешения. Полное устранение этого перехода в действующем контракте не заявлено. Дальнейшую экономию повторной передачи и декодирования рассмотреть после согласования [BE-P1-18](./backend-backlog.md#p1--контракт-и-интеграция) с сохранением серверного доступа и проверок текущего scope.

## C03 — Checkout (P2)

- **C-BUG-01 — FIXED** — реализованы компактные итоги desktop/mobile с условными областями действий, статусов и скидок и строками стоимости по валютам.
- **C-UX-18 — FIXED** — мобильный блок адреса использует компактный режим селектора и уменьшенные responsive-отступы. Сценарий добавления адреса и контрольное чтение сохранены.
- **C-UX-23 — FIXED** — после успешного контрольного чтения и завершения journal оставшиеся товары автоматически отображаются в checkout с уведомлением и переходом в покупки. При подтверждённой пустой корзине сохраняется экран успеха. Вход с карточки ведёт в общий checkout. Ошибка чтения допускает retry только чтения; неизвестный исход требует сверки исходной попытки. Поведение описано в [Core flows](./core-flows.md#корзина-и-checkout) и [API & Auth](./api-and-auth.md#товары-и-доставка-в-checkout).
- В сопоставимом fixture без промокода и сохранённого адреса высота итогов в CSS px уменьшена с 679 до 331 при ширине 1440 и с 663 до 323 при ширине 393. Пустая карточка адреса при ширине 393 уменьшена с 331 до 196. Пройдены 8 целевых и 63 адресных browser-проверки checkout, 5 проверок финальной production-сборки на Node 26 (включая управление адресами в профиле). Проверены конкуренция вкладок, задержка чтения количества, ошибка журнала и повтор чтения без повторного BOOKED. Реальная интеграционная проверка DEV в scope C03 не выполнялась.
- **C03 — CLOSED.** Независимое кодовое и визуальное ревью ACCEPTED, Blocker 0, Major 0, Minor 0, Nit 0. Принят `C03-review.patch`, SHA-256 `471f430742e46cbb057eee71ce942b44226a561c0da3dde8a2620384d2ef5508`. Реальная DEV-проверка обычного частичного и полного оформления входит в финальную интеграционную приёмку v1.30.0 по действующим [release gates](./production-readiness.md).

## C04 — Каталог, поиск и пустые состояния (P2)

- **C-BUG-04 — FIXED** — skeleton розыгрыша зависит от фактической первоначальной загрузки. Штатный 404 `GET /giveaways/active` пропускает application error logging.
- **C-UX-13 — FIXED** — на главной закреплён серверный порядок DATE_DESC, сортировка в поиске, категориях и профиле продавца доступна при непустой выдаче.
- **C-UX-20 — FIXED** — удалены дополнительные tips из пустой корзины и избранного. Основные действия сохранены.
- **C-UX-21 — FIXED** — принятая поисковая навигация снимает фокус элемента конкретной формы и закрывает подсказки. Нативная мобильная клавиатура подлежит ручной приёмке.
- **C-UX-22 — FIXED** — controls подтверждённой пустой выдачи скрываются, активный фильтр цены доступен для изменения и сброса. Проверка backend QA-04 остаётся отдельной задачей.
- На исходной production-сборке воспроизведён skeleton при ещё не начавшемся чтении розыгрыша до гидратации. На сборке C04 проверены первоначальное чтение, 404/null, фоновая проверка и retry настоящей ошибки. Адресные browser-проверки каталога, giveaway, поиска, private scope, checkout и mobile history завершены успешно после устранения несовместимых условий fixture и раннего клика до гидратации. Пройдены 49 model-проверок и 2 проверки HTTP diagnostics, lint, typecheck, architecture:check, production build и diff check. Нативная мобильная клавиатура и real DEV остаются для финальной приёмки v1.30.0.
- **C04 — CLOSED.** Независимое кодовое и визуальное ревью ACCEPTED, Blocker 0, Major 0, Minor 0, Nit 0. Принят `C04-review.patch`, SHA-256 `d4a1edc2b0c019fbc79660d476a660864653279d0a45f292d4695359ae66fd2e`. Real DEV и нативное закрытие мобильной клавиатуры входят в финальную приёмку v1.30.0 по действующим [release gates](./production-readiness.md). Backend QA-04 остаётся отдельной задачей.

## SEC-01 — Уязвимости зависимостей (P1, PARTIALLY FIXED)

- SEC-01-A — CLOSED (SECURITY TRIAGE COMPLETE). Исходный HEAD `e14bc37ed350fff852831d5ca2f123ecad3f747b`, пять открытых GitHub alerts и шесть уникальных advisories в четырёх npm-пакетах. `GHSA-26pv-57r2-4g6r` (axios), `GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f` (cross-spawn), `GHSA-3924-r96c-gp9w` (minimatch), `GHSA-rfgr-cjwv-66j6` (semver; GitHub alerts #24/#25 auto_dismissed).
- SEC-01-B — ACCEPTED WITH LIMITATIONS: фактически установлены согласованные axios 1.22.0 (`^1.22.0`), cross-spawn 7.1.2, minimatch 11.0.10, semver 7.8.6 и 6.3.2. npm ci и полное дерево зависимостей прошли без peer-конфликтов; полный npm audit 4 пакета → 0, production audit 2 → 0, новых findings нет. `proxy-from-env` удалён штатным разрешением Axios; minimatch 3.1.5 сохранён. Новых постоянных overrides нет.
- На Node 26.13.0/npm 11.20.0 прошли lint, typecheck, architecture:check, production build и HTTP smoke standalone (17/17), конфигурация API/fixture health, проверка публичной оптимизации sharp и запрет legacy product-bucket. Model 81/91; все 10 ошибок воспроизведены на отдельной чистой копии исходного HEAD с исходным lockfile (8 — отсутствующий mock `../lib/orderCaseParty`, 2 — вызов mutation `onError` без обязательного `orderId`). Browser 51/53, оба таймаута refresh прошли изолированно 2/2. Успешный единый прогон всех 53 сценариев не подтверждён; model 81/91 остаётся неполным прогоном. Подтверждены HTTP diagnostics, исключение 404 активного розыгрыша, auth/refresh, отмена запросов, checkout quote/idempotency/recovery, денежные mutations без автоматического повтора, private cache, 18+ и API image variants. Root-relative URL normalization в Axios проверена на восьми вариантах без сетевых вызовов; произвольный абсолютный URL в низкоуровневом authClient остаётся поддержан существующим контрактом, защита API image URL проверена отдельно.
- Standalone содержит semver 7.8.6 в цепочке sharp 0.35.5. Дополнительно обнаружены `next/dist/compiled/semver` и `next/dist/compiled/cross-spawn` без полей version в локальных manifest; [исходный manifest Next.js 16.4.6](https://github.com/vercel/next.js/blob/v16.4.6/packages/next/package.json) указывает версии 7.3.2 и 7.0.3 соответственно. Эти версии входят в диапазоны GHSA-rfgr-cjwv-66j6, GHSA-ghv9-86vm-4v8m и GHSA-w3gc-668g-rf8f. npm audit встроенные копии не учитывает. Нулевой npm audit не доказывает отсутствие всех уязвимостей runtime. Проверенные вызовы Next.js используют доверенные диапазоны/команды, а cross-spawn advisory относится к Windows; эксплуатация через пользовательский ввод не подтверждена. Полное отсутствие уязвимых экземпляров runtime требует дополнительного согласования с учётом зафиксированной версии Next.js. Docker runtime smoke — BLOCKED BY ENVIRONMENT: Docker CLI отсутствует; проверку необходимо выполнить в доступном окружении. Dependabot PR #35/#32/#33 подлежат проверке после push, #31/#30 вне scope.
- Независимое кодовое ревью SEC-01-B — ACCEPTED WITH LIMITATIONS (Blocker 0, Major 0, Minor 0, Nit 0). Принят `SEC-01-B-review.patch`, SHA-256 `e4275500ddb8d2bb9c41eb4e7fed24d21085040b3329b4270a37488c5551caf9`.
- SEC-01-C — ACCEPTED WITH LIMITATIONS: Next.js и eslint-config-next 16.5.3, применимость декабрьских advisories и адресная приёмка ниже.
- SEC-01-D — ACCEPTED: оценка остаточного риска завершена, upstream monitoring сохраняется. Compiled semver и cross-spawn остаются в артефакте, выводы и условия пересмотра ниже.
- TEST-01 — CLOSED: на HEAD `1562a6ad092ce6cd1588ca7dcc1ee4110bfbf52c` (Node 26.13.0/npm 11.20.0) восстановлены восемь F08 model-fixtures в `tests/e2e/refresh-queue-model.spec.ts` подключением реального модуля orderCaseParty и две проверки safe diagnostics в `tests/e2e/safe-diagnostics.spec.ts` передачей корректных mutation variables и ожиданием асинхронных callbacks. Сохранены исходные assertions, добавлены проверки scoped keys, неизменности private cache обеих ролей при HTTP 400 и отсутствия лишних mutations. Адресно 10/10 PASS, единый итоговый прогон идентичных восьми spec из SEC-01-B — 91/91 PASS без failures, skips и retries. Независимое кодовое ревью ACCEPTED (Blocker 0, Major 0, Minor 0, Nit 0). Принят `TEST-01-review.patch`, SHA-256 `a328231533d321ba6fee716858160a54de4a9452360a6843975a4a33809ec39a`. Production-код, зависимости и конфигурация не изменены.
- SEC-01 — P1 PARTIALLY FIXED: управляемые npm-зависимости и декабрьские Next.js advisories исправлены, остаточные compiled advisories и проверка sharp override остаются условиями контролируемой приёмки. Docker runtime smoke на SHA SEC-01-C/D прошёл, общий CI FAILURE; открыта TEST-02. [Production readiness gate](./production-readiness.md) сохраняется.

### SEC-01-C — Next.js 16.5.3

- База `bdd2bf9375dec19c5e20e70c935c907c73d3b15d`, frontend 1.29.0, Node 26.13.0/npm 11.20.0. Согласованные точные next/eslint-config-next 16.5.3 установлены через npm. Lockfile обновил связанные `@next/env`, `@next/eslint-plugin-next`, восемь SWC platform packages до 16.5.3, `@swc/helpers` 0.5.24 и добавил `@next/safe-image-optimization` 0.0.5 с 11 платформенными optional packages. React/React DOM 19.3.1, TypeScript 5.9.3, ESLint 9.39.5, React types 19.3.0, postcss 8.5.23 и sharp 0.35.5 (сохранён override при upstream `^0.35.6`), axios 1.22.0, cross-spawn 7.1.2, minimatch 11.0.10/3.1.5, semver 7.8.6/6.3.2 сохранены. `npm ci`, полное дерево и адресный npm ls PASS без новых peer conflicts. Полный и production npm audit — 0, exit 0. npm сообщил существующие warnings deprecated eslint/tsconfck и allowScripts unrs-resolver (установка успешна).
- [Security release](https://nextjs.org/blog/december-2026-security-release), [16.5.0](https://github.com/vercel/next.js/releases/tag/v16.5.0), [16.5.1](https://github.com/vercel/next.js/releases/tag/v16.5.1), [16.5.2](https://github.com/vercel/next.js/releases/tag/v16.5.2), [16.5.3](https://github.com/vercel/next.js/releases/tag/v16.5.3) проверены. 16.5.0 меняет prefetch, App Router и image redirects, 16.5.1 исправляет proxy packaging, 16.5.2 содержит восемь security fixes, 16.5.3 — последующие backports, включая coverage duplicate query matchers. Более свежих опубликованных repo advisories для 16.5.3 при проверке не обнаружено. Все восемь ниже затрагивают диапазон 16.0.0–16.5.1 и исправлены в 16.5.2/16.5.3. Применимость условий оценена по коду, без эксплуатации.

| Advisory | Условия в Figurzilla | Статус 16.5.3 / мера |
| --- | --- | --- |
| [GHSA-4f2j-f7g9-g3gf](https://github.com/vercel/next.js/security/advisories/GHSA-4f2j-f7g9-g3gf) | Vercel platform credentials и Server Action redirect chain отсутствуют в self-hosted Docker и проверенных routes (Server Actions нет) | FIXED, сохранить проверку внутренних redirect destinations |
| [GHSA-rq6j-fh97-5944](https://github.com/vercel/next.js/security/advisories/GHSA-rq6j-fh97-5944) | Default `.next`, публичная статика отдельно, custom distDir не задан | FIXED, сохранять раздельную статику |
| [GHSA-88fg-wmqf-r2vf](https://github.com/vercel/next.js/security/advisories/GHSA-88fg-wmqf-r2vf) | Единственный app Route Handler `/api/config` возвращает конечный JSON, потокового producer нет | FIXED, при добавлении streaming GET пересмотреть HEAD |
| [GHSA-8887-pcm3-cj28](https://github.com/vercel/next.js/security/advisories/GHSA-8887-pcm3-cj28) | Self-hosted optimizer есть, same-origin upload Route Handler отсутствует. Возможность доставки произвольных TIFF bytes через разрешённое внешнее хранилище не подтверждена | FIXED, фактический transform bypass TIFF |
| [GHSA-7v27-pfr2-q832](https://github.com/vercel/next.js/security/advisories/GHSA-7v27-pfr2-q832) | Optimizer принимает разрешённые CDN/storage источники, доступность атакующих PNG bytes зависит от backend/storage validation | FIXED, transform ограничивает ширину/высоту PNG 65535 и возвращает оригинал при ошибке; сохранить backend file policy, remotePatterns, maximumRedirects=0 |
| [GHSA-v7pf-f7p7-pj9g](https://github.com/vercel/next.js/security/advisories/GHSA-v7pf-f7p7-pj9g) | App Router Link/prefetch есть. Проверенные динамические ссылки используют внутренние префиксы, encoded slugs и проверку post-auth redirect; внешние tracking/Telegram — anchors. Не выявлен путь произвольного cross-origin href в Link | FIXED, сохранять origin validation, внешние anchors и CSP |
| [GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh) | `proxy.ts` использует path-only matcher и наличие cookie; проверка `url` optimizer выполняется внутри proxy. Query-conditional matcher отсутствует, роли и object access проверяются backend | FIXED, сохранять backend authorization и существующий redirect guard |
| [GHSA-ccxq-p9j9-rxm5](https://github.com/vercel/next.js/security/advisories/GHSA-ccxq-p9j9-rxm5) | Turbopack используется, шрифты `next/font/local`, Google font fetch отсутствует | FIXED, сохранять локальные шрифты |

- Проверки новой сборки: TEST-01 идентичные 8 spec 91/91 PASS без retries/skips; lint, typecheck, architecture:check, production build, git diff --check PASS. Desktop адресно 45 PASS/1 штатный skip (home SSR требует opt-in), skipped home отдельно 1/1 PASS после включения `PLAYWRIGHT_HOME_CATALOG_FIXTURE=1` в fixture и тесте. Mobile 4/4 PASS. Нет failures/retries, единый desktop 46/46 не заявляется. Проверены SSR главной/категории/карточки, гидратация MUI/Emotion, App Router/back-forward/redirect, desktop/mobile search focus, guest/minor/adult/admin, logout/refresh/cross-tab и private scope, C02 image lifecycle и bearer variants, C03 частичная покупка, quote/idempotency/recovery, payment lifecycle и DISPUTE/BUYER. HTTP smoke standalone 17/17, `/api/config` соответствует локальной fixture-конфигурации, fixture health 200, Next Image PNG → WebP q=75/100 и legacy product-bucket 400 PASS. Сборка и запуск Next.js 16.5.3 подтверждены, standalone содержит sharp 0.35.5 и semver 7.8.6. `@next/safe-image-optimization` установлен как обязательная npm-зависимость Next.js, альтернативный experimental safe mode не включён, его package отсутствует в standalone. Docker runtime smoke — PASS на SHA `dd659d02ddaf1d0e6f334832c23c2e01c1a7b82c` по независимо проверенному [Frontend CI run 52349511341](https://github.com/AslanTheCreator/3d_print_market/actions/runs/52349511341). Локально проверка была BLOCKED BY ENVIRONMENT (Docker CLI не найден, стандартный путь Docker Desktop отсутствует). Install dependencies, Audit runtime dependencies, Typecheck, Lint, Architecture check, Production build, Docker build и Docker runtime smoke — PASS. Aggregate CI result — FAILURE: E2E 1829 PASS, 5 FAIL, 1 FLAKY, 1 SKIP. Production gate остаётся в силе.

- Независимое ревью SEC-01-C/D — ACCEPTED WITH LIMITATIONS (Blocker 0, Major 0, Minor 1, Nit 0). Принят `SEC-01-CD-review.patch`, SHA-256 `bb7852ba978652eb3087f58306e522e05356a5605c3d91fa9dde7dc42166cba2`.
- Minor независимого ревью: Next.js 16.5.3 декларирует optional dependency sharp `^0.35.6`, существующий override фиксирует 0.35.5. Адресная оптимизация изображений прошла, подтверждённой несовместимости нет. В sharp 0.35.6 присутствуют исправления утечек памяти и обработки изображений. До финальной приёмки v1.30.0 необходимо оценить актуальность sharp override, release notes, native dependencies и совместимость production runtime.

### SEC-01-D — остаточные compiled dependencies

- В installed и новом standalone `next/dist/compiled/{semver,cross-spawn}/index.js` присутствуют, manifest не содержит version. [Upstream manifest 16.5.3](https://github.com/vercel/next.js/blob/v16.5.3/packages/next/package.json) пинит 7.3.2 и 7.0.3. Фактические SHA-256 соответственно `06aae39c6ddd702bd80a5e1e6bdaf954f515fe00e29293fd4484970a5c839423` и `d491d28d390ba0da47cdf9b376f4adf1f1e1bec32ca2c201cbc2bfd6ea3119ce`, идентичны исходному standalone 16.4.6 и установленному 16.5.3. Версии выведены из tagged inputs и специфических фрагментов compiled source, не из отсутствующего version. Для semver сохранены старые `re`/`COMPARATORTRIM` replace, safeRe и scanner отсутствуют; для cross-spawn сохранены backtracking escape regex, cmd-shim-only double escaping, `/d /s /c`, отсутствуют `/e:on /v:off` и batchArgument. Сопоставлены с [semver 2023 fix](https://github.com/npm/node-semver/commit/717534ee353682f3bcf33e60a8af4292626d4441), [semver 2026 fix](https://github.com/npm/node-semver/commit/69b305d8a243c1ae9e0982dbe67217ab2bb9474b), [cross-spawn 2024 fix](https://github.com/moxystudio/node-cross-spawn/commit/5ff3a07d9add449021d806e45c4168203aa833ff), [Windows batch fix](https://github.com/moxystudio/node-cross-spawn/commit/244ffeaa8473de0080c93ebbf779bb953b94114b) и [command fix](https://github.com/moxystudio/node-cross-spawn/commit/d0ead352a7380492cbb0f6548fa86f19448323c9). Соответствующие backports в проверенном коде не обнаружены. [Upstream issue #83459](https://github.com/vercel/next.js/issues/83459) открыт, поддерживаемый fixed stable release для этих compiled copies не установлен.

| Advisory и исправленная upstream версия | Остаточный статус |
| --- | --- |
| [GHSA-rfgr-cjwv-66j6 / CVE-2026-137201](https://github.com/advisories/GHSA-rfgr-cjwv-66j6), semver 7.8.6 | PRESENT, REACHABILITY NOT CONFIRMED, range parsing |
| [GHSA-c2qf-rxjj-qqgw / CVE-2022-25883](https://github.com/advisories/GHSA-c2qf-rxjj-qqgw), semver 7.5.2 | PRESENT, REACHABILITY NOT CONFIRMED, Range ReDoS |
| [GHSA-3xgq-45jj-v275 / CVE-2024-21538](https://github.com/advisories/GHSA-3xgq-45jj-v275), cross-spawn 7.0.5 | PRESENT, REACHABILITY NOT CONFIRMED, backtracking escape regex в Windows shell path |
| [GHSA-ghv9-86vm-4v8m / CVE-2026-137199](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), cross-spawn 7.1.0 | PRESENT, REACHABILITY NOT CONFIRMED, Windows batch arguments |
| [GHSA-w3gc-668g-rf8f / CVE-2026-137197](https://github.com/advisories/GHSA-w3gc-668g-rf8f), cross-spawn 7.1.1 | PRESENT, REACHABILITY NOT CONFIRMED, Windows command detection/escaping |
| [GHSA-m6qr-m48x-3xhh / CVE-2026-137198](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) | NOT APPLICABLE к compiled 7.0.3: диапазон 7.0.4–<7.1.0, старая regex соответствует коду до регрессии удвоения; другие Windows advisories остаются |

- Достижимость: в standalone `server/config.js` использует `satisfies(process.versions.node, '>=24.13.1')` только в настройке Turbopack worker strategy, `compiled/conf` — фиксированный диапазон `>=10.12.0` и local config. `verify-typescript-setup`, `writeConfigurationDefaults` сравнивают локальную TypeScript version с константами, `parse-version-info` разбирает версии installed/latest/canary из dev metadata. В installed 16.5.3 дополнительные CLI `next upgrade` (`prepare-upgrade`: range из ответа npm advisory registry, `release-age`: локальные настройки package manager, включая yarn exclusions) могут разбирать внешние range; штатные команды фигурзиллы next upgrade не используют, эти call sites отсутствуют в проверенном standalone. `cross-spawn` используется `lib/helpers/install` для package manager и необходимых зависимостей, `runTypeScriptCli` для `process.execPath` и локальных CLI args, `next-test` для Playwright и CLI args, а новые upgrade/feedback helpers — для локальных команд/аргументов. `parseNonShell` возвращает исходные args на non-Windows и запускает cmd.exe escape только на Windows non-executable/forceShell. Linux CI/build/runtime не проходят этот Windows путь. В проверенных production routes и пользовательских данных Figurzilla не найден поток недоверенных range/command args, CLI и build inputs следует считать отдельной границей доверия. Это статическая оценка основных call sites и конфигурации, не доказательство недостижимости всех путей. Реальная эксплуатация не проверялась.
- Управление риском: сохранить поддерживаемый стабильный Next.js, Linux production/CI, доверенные локальные CLI/build inputs и registry, закрытый dev server; не запускать next upgrade/feedback с недоверенными параметрами или конфигурацией. Отдельно отслеживать upstream issue/advisories. Повторить оценку при выпуске официально исправленного stable Next.js, изменении доступности CLI/range/command inputs или production ОС/конфигурации. Остаточные compiled advisories не устранены npm override и не считаются FIXED. SEC-01-D принят в части завершённой оценки с документированным остаточным риском; принятие этого риска и допуск production не следуют из результата оценки.
## C05 — Header, footer и профиль (P2, CLOSED)

- **C-UX-14 — FIXED:** общие четыре группы footerColumns на mobile первоначально свёрнуты, раскрываются через кнопки с aria-expanded/aria-controls, Enter/Space и фокусом. Ссылки, включая контакты и юридические документы, остаются доступными, dashboard links сохраняют prefetch=false. Touch targets не менее 44 CSS px, footer и safe-area/bottom navigation сохранены. Специальный компактный guest favorites footer не расширен. На 393×852 высота обычного footer 633,6 → 292,8 CSS px (−53,8%), с раскрытой группой 432,8 px. Desktop 1440×900 — 259,9 px, исходный и новый screenshot footer побайтно идентичны.
- **C-UX-15 — FIXED:** локальная мягкая контактная тень под ногами desktop-динозавра через CSS `radial-gradient` в псевдоэлементе. Размер изображения 69×85 CSS px, положение логотипа и высота desktop header 119 CSS px при 1440×900 сохранены. Изменены 147 пикселей в области x=17–66, y=77–83 относительно desktop logo. Mobile header 56 px и logo 44×44, before/after mobile logo при DPR 1/2/3 побайтно идентичны; дополнительные эффекты не применялись. Навигация логотипом и C04 search focus проверены.
- **C-UX-16 — FIXED:** один h1, убраны декоративные иконки и дублирующие визуальные заголовки, внешний Paper и вложенная Grid-композиция заменены простой responsive grid без рамки. Два доступных role=group объединяют аватар и поля, AvatarUpload сохранён, локально уменьшен mobile padding. Статус и кнопка сохранения доступны без отдельной карточки. На 393×852 высота main 835,3 → 732 CSS px, кнопка сохранения теперь помещается над нижней навигацией. Desktop две колонки и ограничение ширины формы 960 px. RHF/defaultValues/validation, dirty/confirmLeave/markSaved, Back, pending/disabled/submit guard, private scope, upload/replacement/removal/preview, metadata retry, подтверждённое сохранение и отдельный retry cleanup сохранены. Payload и imageId contract сохранены.
- На базе `dd659d02ddaf1d0e6f334832c23c2e01c1a7b82c` (Next.js 16.5.3, Node 26.13.0/npm 11.20.0) прошли lint, typecheck, architecture:check, production build, git diff --check. На production standalone с fixture backend: 18/18 desktop, 9/9 mobile, 3/3 дополнительные адресные проверки private scope (2 model, 1 browser), всего 30 PASS без failures/skips/retries. Проверены keyboard validation и фокус, единственный h1, повторные mutations/dirty/pending, preview и ошибки upload/PUT/cleanup, metadata retry, late upload/scope disposal, logout/cross-tab. Добавлены assertions unique h1 и один footer regression на disclosure, ссылки, клавиатуру, 320px overflow, bottom bar и desktop/mobile logo navigation. Сопоставимые before/after screenshots сняты вне репозитория (1440×900 и 393×852, mobile logo DPR 1/2/3); collapsed/expanded footer с контактами и нижней навигацией визуально проверен. Real DEV, нативная клавиатура и общая release-приёмка остаются в scope финальной версии. [Production readiness gate](./production-readiness.md) сохраняется.

- Независимое кодовое и визуальное ревью C05 — ACCEPTED (Blocker 0, Major 0, Minor 0, Nit 1). Принят `C05-review.patch`, SHA-256 `c8fc97098fed11c358eac85efbb5dffde3401974ae3e332016763839c5aa8c4d`. Результат адресных проверок 30/30 PASS сохранён; единственный Nit устранён уточнением описания C-UX-15.

## TEST-02 — Адресная диагностика исходного CI (OPEN)

- Независимо проверенный [Frontend CI run 52349511341](https://github.com/AslanTheCreator/3d_print_market/actions/runs/52349511341) на SHA `dd659d02ddaf1d0e6f334832c23c2e01c1a7b82c`: Aggregate CI result FAILURE, E2E 1829 PASS, 5 FAIL, 1 FLAKY, 1 SKIP, Docker build/runtime smoke PASS.
- `accessibility-interactions.spec.ts` — 1 FAIL, `editor-boundaries.spec.ts` — 1 FAIL. Предположительная причина — устаревшие fixtures, несовместимые с согласованным поведением пустой выдачи C04; требуется подтверждение.
- `order-delivery-terms-recovery.spec.ts` — 3 FAIL, причина требует адресной диагностики. `admin-cancel-close.spec.ts` — 1 FLAKY.
- TEST-02 OPEN, исправления и повторный прогон в C05 не выполнялись. Production readiness gate сохраняется.
## C06 — Покупки и продажи

- **C-UX-01** — переработать детали заказа buyer/seller/ADMIN: миниатюры 80–120 px, группировка изображений по назначению, полноэкранный просмотр, история платёжных доказательств, сворачиваемые второстепенные разделы.
- **C-UX-06** — компактный блок доставки: служба, адрес, стоимость, доступные действия и сворачиваемая история. termsVersion не является основной пользовательской информацией.
- **C-UX-17** — переосмыслить дизайн и UX покупок/продаж на desktop/mobile: карточки, статусы, приоритеты, фильтры, действия, оплата, доставка, обращения.

Концепцию дизайна согласовать с владельцем проекта до реализации. Сохранить подтверждённые денежные/ролевые правила, приватность, recovery и ограничения C01-B. Совместно с [PERF-01-C](#perf-01--большие-списки-заказов-p1-open) рассмотреть сокращение одновременно монтируемого React/MUI-дерева.

## C07 — ADMIN

- **C-UX-03** — имена участников обращения и ссылки на профили вместо ID при наличии подтверждённого контракта/маршрута.
- **C-UX-04** — пересмотреть обязательность комментария ADMIN. Предложение: при одобрении отмены необязателен; при отклонении отмены, разрешении спора и рассмотрении апелляции обязателен. Отдельное согласование и проверка backend-контракта; до этого действует текущая обязательность.
- **C-UX-05** — все заказы по умолчанию в общей очереди и заказах конкретного бота. Быстрые фильтры «Все», «Новые», «Предоплата», «К отправке».
- **C-UX-08** — все статусы товаров по умолчанию.
- **C-UX-09** — кликабельные миниатюра и название товара открывают публичную карточку в новой вкладке с безопасным rel; отдельное редактирование и ограничения доступа сохранены.
- **C-UX-10** — даты розыгрышей с точностью до минуты по МСК; исходные даты сохраняются при редактировании.
- **C-UX-11** — локализовать статусы розыгрышей, показывать имена владельцев и ссылки при наличии маршрута; статус товара, период розыгрыша и состояние публичного отображения различаются.
- **C-UX-19** — переосмыслить дизайн административной панели. Концепцию согласовать отдельно.

## C08 — Публичные розыгрыши

- **C-UX-12** — переработать карточку розыгрыша на главной и деталь: выразительная маркетинговая композиция, приз, сроки, условия, количество победителей, призыв к участию.

Концепцию дизайна согласовать отдельно. Использовать только поддерживаемые backend возможности.

## Остальной технический долг и продуктовые риски

| ID | Приоритет | Статус | Условие |
| --- | --- | --- | --- |
| FE-PUBLIC-01 | P0 | OPEN | `SellerProfileHeader.tsx`: временное одинаковое описание и 126 отзывов в текущем коде, применяемые при отображении. Заменить подтверждёнными полями или убрать до публичного запуска ([BE-P2-05](./backend-backlog.md)). Исторический фиктивный giveaway заменён реальным flow; отсутствие активного — C-BUG-04. |
| FE-LEGAL-01 | P0 | OPEN | Юридическое согласование текстов/оператора, правил платежей, adult content, consent для Метрики/Webvisor. Два обязательных checkbox регистрации уже есть; backend-фиксация отдельно. |
| FE-SEO-01 | P1 | NEEDS VERIFICATION | Soft 404 неверных product/category/seller routes, noindex private routes; проверить текущие SSR статусы, robots и sitemap с age policy. |
| FE-SETTINGS-01 | P1 | NEEDS VERIFICATION | Исторические error-as-empty accounts/social/transfers; текущий код сверять с query-specific error/retry и сохранением формы. |
| FE-PERF-02 | P2 | NEEDS VERIFICATION | Отсутствие подтверждённых production field CWV и budgets LCP/INP/JS/assets; не считать fixture CLS или размер оптимизированных изображений field evidence. |
| FE-A11Y-01 | P1 | NEEDS VERIFICATION | Общий automated accessibility gate и WebKit/Safari release subset; сохранить keyboard/focus, touch 44×44, labels и contrast. |
| FE-CAT-01 | P2 | NEEDS VERIFICATION | Старые замечания: вложенность категорий в форме товара, двойной scroll desktop меню. Проверять только по воспроизведению. |
| FE-REVIEW-01 | P1 | NEEDS VERIFICATION | Историческое замечание о нескольких отзывах и рейтинге другого товара. Текущий order review отражает server state; серверную уникальность и разделение рейтингов см. BE-P1-15/BE-P2-05. |
| FE-HOME-01 | P3 | OPEN, предложение | Автообновление первой порции главной (18 товаров) раз в 60 с только на видимой странице, при фокусе/reconnect если устарела. Автоприменение только наверху с первой порцией, иначе уведомление «Есть обновления» и явный reset ленты/курсора. Сохранять scroll, контент при ошибке, не допускать races с next-page. Оценка до 2 API reads/мин на вкладку против 10/20 для 90/180 товаров; при 1000 вкладок ≈33 rps, без images/retry. Согласовать нагрузку, предложение не реализовано как требование. |
| QA-04 | — | NEEDS VERIFICATION | Фильтрация только с минимальной ценой, актуальность требует подтверждения; [backend](./backend-backlog.md). |
| HOTFIX-01 | — | NEEDS VERIFICATION | Некорректный PROD origin изображений, актуальность требует подтверждения; [backend](./backend-backlog.md). |
| PB-01 / FTA-035 | P1 | NEEDS VERIFICATION | В прежнем тестовом аудите воспроизведён rollback двух конкурентных DELETE разных cart items. Проверить текущий код/существующую защиту: обе последовательности settlement, rollback A не возвращает B после success, финальная сверка и актуальный scope. Без нового доказательства не объявлять текущий дефект или CLOSED. |

## Историческая трассировка технического долга B01–B36

Исходный аудит содержит 36 задач, после него в Git зафиксирована серия исправлений. Ниже — краткая связь с реализованными изменениями и регрессионными гарантиями, а не новый список работ. Отдельная текущая приёмка каждой старой задачи в DOCS-01 не выполнялась. При воспроизведении актуального дефекта открывается запись с прежним ID/связью.

| ID | Гарантия исходного аудита | Связанное изменение в Git |
| --- | --- | --- |
| B01 | Ограничить refresh и replay поколением сессии и временем жизни запроса | fb377be |
| B02 | Изолировать приватный кэш, callbacks и черновики между аккаунтами | c506ea4 |
| B03 | Сделать повтор checkout зависимым от исхода операции и актуального выбора | 42dd161, 8c83b11 |
| B04 | Сохранять идентичность и полноту набора изображений редактора | 3839e7d |
| B05 | Защитить весь lifecycle отправки формы товара | e4f3947 |
| B06 | Разделить подтверждённое сохранение и cleanup изображений | 9f1ddf2 |
| B07 | Согласовать preview, ID и намерение удалить аватар | 4824182 |
| B08 | Сохранять редакторы и диалоги при ошибке фонового чтения | e4ee4c6, 102114e |
| B09 | Останавливать infinite scroll после ошибки следующей страницы | 19afb2b |
| B10 | Отображать деньги с исходной валютой и дробной частью | 2fa850c |
| B11 | Сохранять явное исключение товаров из checkout | 42dd161 |
| B12 | Исключить секреты и исходные HTTP-конфигурации из логов | 349eb06 |
| B13 | Сделать auth persistence необязательной для работы сессии | 09938a3 |
| B14 | Ограничить ожидание runtime API config | dadca5f |
| B15 | Сделать подготовку URL идемпотентной при replay | dadca5f |
| B16 | Согласовать конкурентные изменения избранного и их ошибки | c561bbc, adf02fc |
| B17 | Инвалидировать публичную выдачу после удаления и продления товара | 9f1ddf2 |
| B18 | Устранить потери значений в числовых моделях форм | 3257211 |
| B19 | Проверять специальные auth error payload перед чтением полей | 09938a3 |
| B20 | Защитить dirty-формы при реальных способах ухода | 2f7bfb7 |
| B21 | Привязать закрытие и reset order-диалога к его операции | e4ee4c6; order dialog regressions |
| B22 | Валидировать параметры маршрута до загрузки и записи | 3257211 |
| B23 | Отделить основные данные от необязательных изображений | d2f5fd0 |
| B24 | Восстановить актуальный assertion мобильного SSR-теста | 176e052 |
| B25 | Передать политику возврата после входа из shared в auth-сценарий | cb9b61c |
| B26 | Согласовать локальное состояние поиска с асинхронными обновлениями | de1879e |
| B27 | Привязать retry к ошибочному источнику данных | 19afb2b |
| B28 | Убрать повторную синхронизацию всей корзины из consumers карточек | dba18c0 |
| B29 | Исправить состояние и доступность фильтра цены | 0bd039a |
| B30 | Связать RHF refs, видимые подписи и ошибки с настоящими controls | 84938a3 |
| B31 | Убрать действие продления из ссылки карточки товара | 84938a3 |
| B32 | Сделать полный отзыв доступным и устойчивым к невалидной дате | 145275c |
| B33 | Исправить контраст кнопки меню кабинета | 84938a3 |
| B34 | Согласовать загрузку изображений с их реальными размерами | d3eb446 |
| B35 | Показывать ошибку удаления позиции корзины | c561bbc |
| B36 | Исправить контекст пустого каталога | 0bd039a |

## Исторический реестр тестовых замечаний FTA

Срез аудита тестов и последующего плана рефакторинга. P00 — SELF_CHECK_COMPLETE, P01–P08 — независимый PASS в согласованных условиях (см. [Testing](./testing.md)). P09 — частичная реализация (`69d0296`), полного PASS нет. P10+ и отложенные FTA-051/052 не имеют здесь подтверждённой приёмки. NEEDS VERIFICATION означает сверку существующего покрытия/актуальности по необходимости, а не обязательное возобновление всей исторической программы. PB-01 отдельно выше.

| ID | Исходный приоритет | Тема и сохраняемая защита | Состояние/пакет |
| --- | --- | --- | --- |
| FTA-001 | P1 | Устаревший post-login маршрут поиска. ожидать актуальный return URL, убрать зависимость от старого history path; сохранить refresh guest search и отсутствие результатов прежнего аккаунта. Не удалять весь case. | PASS исторического пакета P02 |
| FTA-002 | P2 | Устаревшая Telegram fixture в checkout result models. обновить narrative/fixture на нейтральный отказ. Сохранить проверки retryable=false и исключения позиции из retry. | NEEDS VERIFICATION (P20) |
| FTA-003 | P3 | Название quantity test обещает отсутствующий persistence. переименовать тест и оставить reconciliation assertion. Удаление потеряет полезную защиту. | NEEDS VERIFICATION (P20) |
| FTA-004 | P3 | Неверное имя performance artifact. исправить имя/ссылки на артефакт при рефакторинге. Cold hydration, CLS и brand loading checks сохранить. | NEEDS VERIFICATION (P20) |
| FTA-005 | P2 | Runtime contract wrappers проверяют заданные константы. убрать четыре Playwright wrappers, сохранив compile-time assertions в проверяемом TypeScript файле. Название v129 само по себе не доказывает устаревание контракта. | NEEDS VERIFICATION (P15, P17) |
| FTA-006 | P2 | Слабые anonymous render и повторный config smoke. удалить эти шесть cases после подтверждения обязательного smoke в pipeline. Unauthorized checkout/favorites assertions оставить. | NEEDS VERIFICATION (P18) |
| FTA-007 | P2 | Повторная полная redirect matrix. полную server matrix оставить в smoke; browser tests сосредоточить на representative route, сохранении return path и реальном guest action. Не удалить обе границы. | NEEDS VERIFICATION (P18) |
| FTA-008 | P2 | Название unselected stock test сильнее его assertions. удалить повторную регистрацию либо заменить настоящей проверкой вычисления flags для selected subset. Сохранить существующий happy path. | NEEDS VERIFICATION (P19) |
| FTA-009 | P2 | Повторные длинные финансовые journeys. сохранить полную formatter table; уменьшить повторные multi-page journeys, проверив все основные поверхности и representative preorder. Не оставить только pure formatter. | NEEDS VERIFICATION (P28) |
| FTA-010 | P2 | Избыточная auth return combination matrix. сохранить полный дешёвый sanitizer table и каждый тип entry point; сократить повторение одинаковых form switches и use pairwise combinations. | NEEDS VERIFICATION (P29) |
| FTA-011 | P2 | Повтор базового failed image restore. сохранить более сильный behavioral case; мобильную геометрию и draft-specific differences оставить отдельно. | NEEDS VERIFICATION (P30) |
| FTA-012 | P2 | Повтор failed publication write/retry. общий write flow сократить; availability matrix сохранить в mapping, create/edit lock и immutable submit snapshot оставить. | NEEDS VERIFICATION (P31) |
| FTA-013 | P2 | Responsive chrome assertions повторяются в бизнес-тестах. централизовать geometry/chrome matrix; в business cases оставить пользовательское состояние и доступность нужного действия. | NEEDS VERIFICATION (P32a, P32b, P32c, P32d, P32e, P32f, P32g) |
| FTA-014 | P3 | Screenshots могут быть ошибочно приняты за visual coverage. считать изображения diagnostics; сохранять meaningful assertions. Visual baseline добавлять только по FTA-052, с процессом разбора diffs. | NEEDS VERIFICATION |
| FTA-015 | P1 | Несогласованная временная база clock.pauseAt. задать единую явную time base и clock control до действий. Не использовать новый timestamp другого процесса для pauseAt. Debounce cancellation/history assertions сохранить. | PASS исторического пакета P03 |
| FTA-016 | P1 | Focus assertion в общем openFilter блокирует независимые проверки. dedicated keyboard/focus case сохранить и отдельно разобрать frontend focus failure. Общий helper ограничить открытием/готовностью панели, чтобы price/empty failures диагностировались независимо. | PASS исторического пакета P04 (standalone) |
| FTA-017 | P1 | Absolute read counters и реальные паузы в recovery. отдельно тестировать retry policy контролируемым способом; в UI проверять bounded retries, сохранение данных, pause failed tail и manual recovery. Учитывать cancellation, не просто заменять 2 на 3. | PASS исторического пакета P06 (историческая причина не установлена) |
| FTA-018 | P1 | Hydration readiness неодинакова в mobile navigation tests. разделить SSR fallback и hydrated interactions; ждать стабильной готовности интерактивного UI. Не использовать приватные React props как долгосрочное решение. | NEEDS VERIFICATION (P26) |
| FTA-019 | P2 | Приватное свойство React используется как readiness signal. публичный стабильный признак готовности либо observable interactive state. Сохранить проверку progressive SSR отдельно. | NEEDS VERIFICATION (P26) |
| FTA-020 | P2 | Произвольные sleeps в browser assertions. ожидать запроса, UI state, transition completion или контролируемого интервала. 16 ms между touch frames в swipe helper — deliberate gesture progression, не такой же произвольный sleep. | NEEDS VERIFICATION (P27a, P27b, P27f, P27g) |
| FTA-021 | P2 | Wall-clock timer negatives в model harnesses. controlled timers и явное завершение проверяемого интервала; cancellation, stale callback и no-loop assertions сохранить. | NEEDS VERIFICATION (P15, P24b, P25) |
| FTA-022 | P2 | Selectors зависят от MUI internals. native checked, role/name, scoped region и domain test IDs. first() не считать плохим автоматически: выяснить, какую из desktop/mobile копий нужно выбрать. | NEEDS VERIFICATION (P27c, P27d) |
| FTA-023 | P1 | Unknown API calls получают успешный пустой ответ. явно разрешить ожидаемые frontend API calls; неожиданные обращения делать диагностируемой ошибкой. Не блокировать этим Next assets/RSC traffic и явно предусмотренные запросы. | NEEDS VERIFICATION (P14a, P14b, P14c, P14d) |
| FTA-024 | P2 | Повторное использование сервера не подтверждает правильный setup. проверять version/setup нужного сервера или запускать изолированный сервер. SSR fixture requirements явно отражать в запуске и отчёте. | NEEDS VERIFICATION (P00, P16) |
| FTA-025 | P2 | Нет trace первого локального падения. сохранить trace на failure в диагностическом режиме, учитывая стоимость артефактов. Не увеличивать retries как замену исправлению flakiness. | NEEDS VERIFICATION (P00, P16) |
| FTA-026 | P2 | Общий mutable SSR fixture state. scoped fixture/reset и последовательность только для использующих mutable state scenarios. Не утверждать, что это уже причина наблюдавшихся падений. | NEEDS VERIFICATION (P16) |
| FTA-027 | P2 | Retry payload проверяется по object identity. убрать identity requirement; сохранить exact original fields и проверки запрета stale retry при изменении current checkout state. | NEEDS VERIFICATION (P21) |
| FTA-028 | P2 | Точные внутренние counters для 40 карточек. behavioral membership, shared counts, one projection owner и account scope оставить. Exact operation budget вынести в dedicated perf check или сократить до необходимых инвариантов. Browser 40-card checkout-stock сохранить. | NEEDS VERIFICATION (P23) |
| FTA-029 | P2 | AST console sink test требует конкретное количество и locals. убрать log quota; сочетать static запрет raw sensitive data с реальными serializer/HTTP/auth boundary tests. Token/password redaction checks не удалять. | NEEDS VERIFICATION (P22) |
| FTA-030 | P1 | Собственный React scheduler в model tests. проверить чистую state machine либо real mounted hooks с минимальной поддержкой. Сохранить delayed URL acknowledgements, stale input protection, failed tail pause и key-reset risks. Новые зависимости требуют отдельного согласования. | NEEDS VERIFICATION (P15, P24a, P24b) |
| FTA-031 | P2 | DOM node identity вместо сохранности пользовательского состояния. заменить node identity на пользовательские invariants. Если отсутствие remount отдельно необходимо для конкретной accessibility/performance цели, явно обосновать эту цель. | PASS исторического пакета P06 (ограниченный scope) |
| FTA-032 | P2 | Image sizing matrix и pixel-exact logo assertions. сохранить критичные breakpoint boundaries, DPR adequacy, бюджет загрузки и отсутствие неправильных assets; уменьшить combinations по риску и ослабить pixel equality до осмысленной tolerances. Не удалять весь image sizing блок. | NEEDS VERIFICATION (P33) |
| FTA-033 | P2 | Точные CSS constants шире поведенческого контракта. оставить contrast/focus/semantics/bounds; точные constants проверять только там, где они являются явно заданным требованием. Не путать viewport defect FTA-054 с ненужной CSS проверкой. | NEEDS VERIFICATION (P27a, P27d, P27e, P27f, P32g) |
| FTA-034 | P0 | Missing coverage: поздний login/verify после смены сессии. deferred login и verify responses; сменить session generation; завершить старый response; проверить неизменность cookies/store нового аккаунта и отсутствие старого redirect. | PASS исторического пакета P01 |
| FTA-035 | P1 | Missing coverage: конкурентные DELETE разных cart items. controllable promises и assertions, что rollback A не возвращает успешно удалённый B; final reconciliation учитывает оба исхода. | PB-01, NEEDS VERIFICATION |
| FTA-036 | P1 | Missing coverage: mounted quantity debounce/queue chain. один mounted/browser case с несколькими edits и контролируемыми responses; проверить последнее значение, no stale overwrite и pending/needsValidation. Existing stale-scope tests сохранить. | PASS исторического пакета P07 |
| FTA-037 | P1 | Missing coverage: confirmed order write и failed confirming read при remount. mock confirmed success и последующий read failure; проверить сообщение и отсутствие непреднамеренного повторного POST подтверждённых positions. Не вводить требование запрета нового осознанного заказа или backend idempotency без контракта. | PASS исторического пакета P08 |
| FTA-038 | P1 | Missing coverage: полная order permissions table. компактная table-driven model policy; несколько browser representatives подтверждают скрытие/disabled и отсутствие forbidden writes. | P09 частично, NEEDS VERIFICATION (P09) |
| FTA-039 | P1 | Missing coverage: статус меняется при открытом action dialog. открыть action, обновить status через контролируемое чтение, убедиться в запрете старого write. Использовать только имеющиеся statuses/actions. | NEEDS VERIFICATION (P10) |
| FTA-040 | P1 | Missing coverage: successful обычные shipping и receipt flows. проверить exact existing payload, один write, закрытие dialog, refresh списка и новое допустимое состояние, без требования настоящей backend-доставки. | NEEDS VERIFICATION (P11) |
| FTA-041 | P1 | Missing coverage: реальные publication prerequisites. проверка каждой существующей prerequisite, отсутствия POST при блокере, retry recovery и edit bypass. Не придумывать дополнительные seller validation rules. | NEEDS VERIFICATION (P12) |
| FTA-042 | P1 | Missing coverage: production storefront/admin boundary crossing. fresh production artifact и mocked analytics transport; проверить boundary transition и отсутствие storefront analytics в admin. Не обращаться к настоящей аналитике. | NEEDS VERIFICATION (P13) |
| FTA-043 | P1 | Missing coverage: frontend age validation регистрации. небольшая таблица required/integer/bounds и assertion отсутствия POST для invalid values; сохранить реальные существующие допустимые границы. | NEEDS VERIFICATION (P35a) |
| FTA-044 | P2 | Missing coverage: seller profile boundaries и gate products request. representative boundary/error/empty cases с request assertions; не повторять уже существующий products pagination recovery целиком. | NEEDS VERIFICATION (P35b) |
| FTA-045 | P2 | Missing coverage: query retry policy отдельно от UI lifecycle. дешёвая table-driven проверка найденной policy и предельного failureCount; UI оставить для recovery behavior. | PASS исторического пакета P05 |
| FTA-046 | P2 | Missing coverage: отзыв обновляет observable product data. после success перейти/вернуться к нужному consumer и проверить mock-updated visible reviews/состояние. | NEEDS VERIFICATION (P35c) |
| FTA-047 | P2 | Missing coverage: password payload. сравнить payload с текущим API implementation/типом. Не менять имена полей, не записывать реальные пароли в diagnostics; использовать test values. | NEEDS VERIFICATION (P35d) |
| FTA-048 | P2 | Missing coverage: минимальный batch settings diff. компактная модель на реальном compute logic плюс representative UI; не повторять все tabs/widths. | NEEDS VERIFICATION (P35e) |
| FTA-049 | P2 | Missing coverage: expiration warning boundaries. фиксированный clock и boundary table текущего поведения; не вводить неподтверждённые правила backend expiration. | NEEDS VERIFICATION (P35f) |
| FTA-050 | P2 | Missing coverage: category age gate и storage failure. проверить confirm/cancel/reopen/storage-denied в текущем category scenario. Не требовать новые gates на всех entry points и не дублировать backend policy. | NEEDS VERIFICATION (P35g) |
| FTA-051 | P2 | Missing coverage: небольшой WebKit/Safari набор. небольшой representative WebKit набор, а не полный Cartesian run всей базы. Setup/установка и любые новые зависимости — по правилам проекта. | NEEDS VERIFICATION |
| FTA-052 | P3 | Missing coverage: selective visual baseline. добавлять только для стабильных важных surfaces при готовности команды разбирать diffs. Не заменять семантические проверки screenshots. | NEEDS VERIFICATION |
| FTA-053 | P1 | Не разобран воспроизводимый config-timeout/login retry failure. traced focused run, контроль fake clock и текущих responses, затем production comparison при необходимости. Сохранить cancellation/shared config/retry behavior. | NEEDS VERIFICATION (P00) |
| FTA-054 | P1 | Не разобраны auth dialog viewport/focus/reset failures. отдельно проверить mock accuracy, mount/listener readiness, focus restore после resize и реальные dialog actions. Если это frontend bug, исправить behavior по новой разрешённой задаче; не удалить полезный gate. | NEEDS VERIFICATION (P00, P27f) |
| FTA-055 | P2 | Не разобрано исчезновение SSR recovery pending button. gate response, проверить реальный pending UX и eventual cache seed; сохранить различие core GET error и metadata error. | PASS исторического пакета P06 (историческая причина не установлена) |
| FTA-056 | P1 | Общий browser-containing запуск не завершён. bounded focused runs с progressive reporter/trace и записью completed cases; контролировать принадлежащие запуску процессы/servers и cleanup. Не выдавать этот запуск за завершённый и не сравнивать его duration с production CI как одинаковые условия. | NEEDS VERIFICATION (P16) |
| FTA-057 | P2 | Расхождение исходной project split статистики. в следующей сессии точечно сверить discovery по projects и сохранить machine-readable listing. Исправление статистики не требует повторного полного аудита. | NEEDS VERIFICATION (P00) |
| FTA-058 | P2 | Один delivery case смешивает несколько независимых рисков. оставить один representative multi-seller journey; собственный товар и retry invariants держать в focused cases. Не удалять точную привязку transfer к seller/product. | NEEDS VERIFICATION (P34) |
