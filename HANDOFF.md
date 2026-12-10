# Передача F08-C — доказательства оплаты в споре

## 1. Исходная задача и критерии приёмки

Figurzilla, frontend на Next.js App Router, целевой контракт Java v1.39, профиль legacy. Задача закрывает Major №1 (устаревший POST чека), Major №2 (пропущенный статус при открытии спора) и Minor №10 (действие при противоречивой истории) из аудита F08.

- Единственный маршрут записи доказательства — `POST /order/{id}/dispute/payment-evidence`, с точными `expectedVersion` и `imageId` и необязательным `reason`. Версия 0 допустима. Ответ — HTTP 200 с точным числовым ID этого заказа.
- Открытие DISPUTE доступно покупателю или продавцу этого заказа при наличии чека, непустой причине и отсутствии OPEN. Пять исходных статусов — `AWAITING_PREPAYMENT_APPROVAL`, `AWAITING_PAYMENT`, `AWAITING_PAYMENT_APPROVAL`, `ASSEMBLING`, `ON_THE_WAY`. Однократность PAYMENT_APPEAL сохраняется.
- Чек предъявляет покупатель заказа в DISPUTED с достоверным OPEN DISPUTE. Противоречия, чужой покупатель, другой тип обращения, несовместимая запись или смена версии/спора блокируют отправку. Известные тесты `availability excludes other kind` и `availability excludes foreign buyer` должны проходить.
- Строгий приватный ORDER-upload и свежие GET до загрузки и перед записью. Без автоматического POST после 409, refresh, потери ответа или reconnect. Для неопределённого исхода требуется сверка новой записи истории, версии, чека и его связи с исходным спором.
- Сохранить защиту F08-B и приватность. Заказ остаётся DISPUTED, подтверждённая сумма и остаток приходят с сервера. Сквозная локальная проверка проходит от открытия спора покупателем через предъявление чека до решения ADMIN и чтения исхода участником.

Границы — только F08-C. Матрица решений ADMIN, очередь, Telegram, полноэкранный просмотр ADMIN и инвалидация остатков вне задачи. Backend и Docker вне изменений. Реальные записи в Java, commit и push не выполнялись.

## 2. Текущий HEAD и ветка

`master`, tracking `origin/master`. HEAD — `0361b4eb5a6d4b8b3bd66ffef1820574d7063ed8` (`fix(orders): обеспечить достоверное управление обращениями`, F08-B). Предшествующий F08-A — `c4509db237f2a972b81dfa63dfe9cf5ed5f4d455`. Исходное рабочее дерево было чистым. Текущая реализация хранится в рабочем дереве. Для переноса нужны и изменённые, и неотслеживаемые файлы из раздела 6.

## 3. Что уже реализовано

- Отдельный транспорт и DTO предъявления доказательства. Удалён прежний клиентский вызов `/ASSEMBLING` из этого сценария. Подключено точное декодирование ответа F05 и `replayAfterRefresh: false`.
- Расширена матрица открытия DISPUTE. Доступность формы предъявления использует историю, наблюдения `orderCaseEvidence` и резервы операций. Исключение из блокировки OPEN ограничено собственным DISPUTE и проверенными участниками.
- Черновик хранит файл, комментарий, версию, исходный спор и чек. Повторные GET выполняются до и после upload. Резерв берётся синхронно и переживает remount и сборку обычного кэша. Проверяются приватная сессия и сигнал попытки.
- Точные пары отказов маршрута — `409 ORDER_TERMS_STALE`, `400 ORDER_PAYMENT_INVALID`, `404 IMAGE_NOT_FOUND`. Учтён специальный отказ транспортного слоя после refresh без replay. Неопределённый исход блокирует запись и предоставляет ручную GET-сверку.
- Сверка использует исходную границу ID событий, автора, payload, последовательность версий, текущий чек и `caseImages` исходного обращения. Учтены согласованная замена чека и терминальное решение. Неоднозначность переживает ошибку соседнего GET.
- Обновляются покупки, продажи, история условий и обращений, scoped-изображения и применимые административные данные. Добавлены проверки поздних ответов. Документация обновлена.

## 4. Что реализовано частично

- Код и тесты находятся в рабочем дереве. Полный смежный и отдельный модельный прогоны завершились до последних правок. Production build итогового кода прошёл, итоговый объединённый Playwright и повторный smoke на этой сборке не подтверждены.
- Новые браузерные сценарии повреждённого 200, 503, Enter, `requestSubmit()`, повреждённого upload и усиленный подсчёт запросов в сквозном тесте присутствуют в дереве. Для каждого нужен подтверждённый результат на итоговой сборке.

## 5. Что ещё необходимо сделать

На новом компьютере воспроизвести проверки итогового дерева по разделу 10. Проверить оба известных теста, сценарий покупатель → ADMIN, количество POST/PUT и нулевой fallback на `/ASSEMBLING`. Проверить F05, 8 F05-E, 46 исходных F06, F03, F04, 6 исходов F08, refresh и offline. В отчёт внести фактические failed и skipped. Реальная серверная интеграция и межвкладочные гонки остаются непроверенными. Frontend-резерв действует в одном приватном QueryClient.

## 6. Изменённые и новые файлы

Относительные пути от корня проекта.

- Документация — `docs/api-and-auth.md`, `docs/backend-integration-contracts.md`, `docs/testing.md`.
- API и публичный экспорт — `src/entities/order/api/orderApi.ts`, `orderCaseFailure.ts`, `orderPaymentApi.ts`, `orderTermsApi.ts` в том же каталоге, `src/entities/order/index.ts`.
- Библиотека заказа — `src/entities/order/lib/disputePaymentAvailability.ts`, `orderCaseAvailability.ts`, `orderTermsHistory.ts` в том же каталоге.
- Модели заказа — `src/entities/order/model/adminQueries.ts`, `cancellationReserve.ts`, `orderCaseEvidence.ts`, `orderPayment.ts`, `orderTermsQueries.ts`, `useOrderQueries.ts` в том же каталоге.
- Формы и резервы — `src/features/order-cancel/model/useOrderCancelAction.ts`, `src/features/order-payment/model/customerPaymentState.ts`, `paymentAttemptStore.ts`, `useDisputePayment.ts`, `usePaymentReview.ts` в том же каталоге, `src/features/order-payment/ui/DisputePaymentDialog.tsx`.
- Тесты в `tests/e2e/` — `order-case-create-model.spec.ts`, `order-case-lifecycle.spec.ts`, `order-dispute-payment-model.spec.ts`, `order-dispute-payment.spec.ts`.
- Новые неотслеживаемые файлы — `src/features/order-payment/model/disputeEvidenceResult.ts` и `HANDOFF.md`.

## 7. Выполненные тесты и результаты

| Проверка | Подтверждённый результат |
|---|---|
| Node.js | 26.13.0 по `.nvmrc` |
| lint, typecheck, architecture:check, production build | Успешно на итоговом коде перед передачей |
| HTTP smoke | 17/17 на предыдущей production-сборке |
| Профильный браузерный прогон | 24/24 на предыдущей production-сборке, включая оба известных теста и шесть исходов обращений |
| Смежный Playwright Chromium | 482/482, failed 0, skipped 0 на предыдущей production-сборке. Включены F03, F04, F05, F05-E 8/8, F06 46/46, F08 и refresh 20/20 |
| Модельные F08-C и создание обращений | Последний сохранённый отчёт 44/44, failed 0, skipped 0. После его запуска внесены дополнительные правки |

На пройденной сквозной фикстуре было две загрузки изображений (открытие и предъявление), одно создание DISPUTE, один POST доказательства и один POST решения ADMIN. Серверная версия стала 1, статус после предъявления остался DISPUTED, подтверждённая сумма сохранилась. ADMIN прочитал файл #602, покупатель увидел итог решения. Отчёты доступны на исходном компьютере в TEMP под именами `f08c-browser.json`, `f08c-regression.json`, `f08c-final-model.json`, `f08c-build-final.log`.

## 8. Известные ошибки и падающие тесты

Подтверждённых текущих падений в завершённых прогонах после исправлений нет. В ранних прогонах падали модельные сценарии допуска перед upload и контроля после POST, а typecheck находил тип элемента при `requestSubmit()`. Последующие модельный прогон и typecheck прошли. Предположение о прохождении всех тестов итогового дерева пока не подтверждено.

## 9. Архитектурные решения

- Существующие FSD-границы, `authClient`, приватный QueryClient, `paymentAttemptStore`, `cancellationReserve` и `orderCaseEvidence` переиспользованы. Общее правило Axios сохранено.
- Доказательство в споре — отдельная операция. Резерв снимается своей попыткой, версия устанавливается по GET. Локального денежного пересчёта или оптимистического перехода статуса нет.
- Для сверки используется отдельное декодирование того же GET `/terms-history`, чтобы сохранить поведение существующих потребителей истории F03/F05. Java не записывает `caseId` в payload события. Связь со спором подтверждается контрольной историей обращений и наличием файла в `caseImages`.

## 10. Следующее конкретное действие

Перенести рабочее дерево, включая оба новых файла из раздела 6. На новом компьютере собрать production-версию и запустить короткий прогон с локальной фикстурой.

```sh
npm ci
npx playwright install chromium
npm run lint
npm run typecheck
npm run architecture:check
npm run build
git diff --check HEAD
git status --short --branch
npx playwright test order-dispute-payment.spec order-dispute-payment-model.spec order-case-create-model.spec order-case-lifecycle.spec --project=chromium --workers=4 --retries=0
npm run test:smoke
```

Перед build и тестами настроить окружение по разделу 11. После профильного прогона повторить смежный набор из раздела 5. Файлы набора можно получить из поля `suites[].file` отчёта `f08c-regression.json`, если он доступен.

## 11. Необходимое локальное окружение

- Node.js 26.13.0, npm 11.20.0, зависимости проекта и Playwright Chromium.
- Запустить `node scripts/playwright-api-fixture.mjs` с `PORT=36781` в отдельном терминале. Для сборки и приложения задать `API_BASE_URL=http://127.0.0.1:36781`, `CLIENT_API_BASE_URL=http://127.0.0.1:9`, `ALLOW_LOCAL_API_URL=true`.
- После build запустить `node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 36780`. Для Playwright и smoke задать `TEST_BASE_URL=http://127.0.0.1:36780` и `PLAYWRIGHT_FIXTURE_API_URL=http://127.0.0.1:36781`. Маршруты записи обслуживают локальные фикстуры Playwright.

## 12. Источники API-контрактов

- Исходное задание «Figurzilla — F08-C: доказательства оплаты в споре» и `model-store-frontend-final.md` из вложений пользователя. Они могут отсутствовать на другом компьютере.
- Локальный артефакт Java v1.39. Проверены `OrderTermsController`, `OrderTermsService`, `OrderPaymentRequest`, `OrderCaseService` и `ImageServiceImpl`. Маршрут принимает JSON `expectedVersion`, `imageId`, `reason`. У `reason` не обнаружено отдельного ограничения длины в DTO и обработчике. Java проверяет покупателя, DISPUTED и OPEN DISPUTE, обновляет чек, связывает ORDER-изображение с обращением, увеличивает версию на 1 и сохраняет `DISPUTE_PAYMENT_EVIDENCE` с payload запроса. Код обработчика подтверждает сохранение статуса и денежного расчёта.
- Исходный аудит F08 на прежнем компьютере — каталог TEMP `f08-audit-1796217498530`. Обновлённая сводка контракта — `docs/backend-integration-contracts.md` и `docs/api-and-auth.md`. Playwright подтверждает поведение frontend на локальной фикстуре.
