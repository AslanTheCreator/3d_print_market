# F08-C — передача после повторного frontend-ревью

## Текущее рабочее дерево

- Ветка `feature/f08-c`, исходный HEAD и локальный upstream `6ec1467e86095e371467e98e238528f22b485385`. Стартовое дерево чистое, исправления повторного ревью остаются в рабочем дереве.
- Воспроизведения повторного ревью доступны в `%TEMP%/f08c-audit-01a265fc/cases/`. Постоянные регрессии перенесены в `order-cache-consistency-model.spec.ts` и `order-dispute-payment-model.spec.ts`.
- №1, 5, 6. ADMIN list и located согласуют версии в момент публикации. Пассивный наблюдатель использует общие опции страницы. Пригодный снимок участника переживает GC. ADMIN page хранит исходный размер в `serverCount`, даже при скрытой строке.
- №2, 3, 7. Контрольный GET возвращает сырые данные или ошибку сверки. Терминальные факты проверяются до публикации и не откатываются на старую версию или противоречивого автора. Порядок обращений проверяется по датам и известным решениям.
- №4. Сверка цепочки учитывает уже наблюдавшуюся принадлежность файлов. Пропущенное в новом ответе обращение сохраняет конфликт. Точный HTTP 200 по-прежнему даёт accepted при незавершённой сверке.
- Исторический прогон и исходный handoff доступны через `git show 6ec1467:F08C-HANDOFF.md`.

## Регрессия финальной приёмки

- Отчёты `.cache/f08c-final-acceptance/` зафиксировали 618/619, production build и HTTP smoke 17/17. Оставшийся сценарий `resolution during POST preserves proof and avoids a stale or duplicate write` воспроизвёл ошибку в изолированном повторе.
- В `orderCaseEvidence.ts` признак `busy` учитывается для отправляемого `draft` с намерением POST. Явно отклонённая операция использует обычную сверку закрытия, включая старые RESOLVED DTO без outcome. Защита действует для `unknown` и непроверенного `accepted`. Классификация отказов остаётся в существующем правиле API.
- На исправленном дереве упавший Chromium-сценарий прошёл 1/1 на обновлённой production-сборке с исходными assertions и `--retries=0`. Профильные модели прошли 63/63, включая регрессию предыдущего Major. TypeScript, ESLint, Steiger и `git diff --check` прошли. Отчёты находятся в `.cache/f08c-final-regression-fix/`. Полный смежный прогон не запускался.

## Последний Major

- Единая проверка в `orderCaseEvidence.ts` разрешает впервые сохранить терминальное решение исходного спора при незавершённой попытке только по сырому ответу заказа из той же контрольной сверки. Фоновым и адресным ADMIN-чтениям недостаёт этого подтверждения, поэтому запись откладывается. Резерв остаётся действующим. Дополнительного GET при фоновой загрузке нет.
- Сырой контрольный GET по-прежнему проверяет свежесть строки. Неподтверждённый терминальный DTO в display-кэше не используется как доказательство. Ранее подтверждённое решение сохраняется при дальнейших переходах заказа.
- Постоянный сценарий в `order-dispute-payment-model.spec.ts` проверяет контрольный GET, фоновый hook, обычное участническое чтение, адресный ADMIN с полными и неполными деталями и повторное чтение с терминальным DTO в display-кэше. Согласованный BUYER завершает сверку без нового POST.
- Профильные модели F08-B/F08-C прошли 144/144 на двух workers с `--retries=0`. TypeScript, ESLint, Steiger и `git diff --check` прошли. Полный смежный прогон оставлен для приёмки.

## Три предыдущих замечания

- Первое решение исходного спора при незавершённой сверке чека проверяется до записи в кэш. Контрольный GET сверяет статус с сырой строкой заказа. Противоречивый SELLER при FAILED сохраняет unknown и резерв, после согласованного BUYER сверка завершается.
- Сверка отмены в F08-B проверяет CANCELLED в `rows` административной страницы. Потребители ADMIN-страницы при проверке оплаты, доставке и отображении уже используют `rows`.
- Неполные детали дополнены известными полями из совместимых ADMIN и участнических сведений. Сырой ответ сохраняет пропущенные поля, конфликт автора вызывает ошибку.
- Три постоянные регрессии добавлены в `order-dispute-payment-model.spec.ts`, `admin-order-cases-model.spec.ts` и `order-cache-consistency-model.spec.ts`. Профильный прогон семи model-spec прошёл 143/143 на двух workers с `--retries=0`, включая три новых и все предыдущие 19 регрессий. TypeScript, ESLint и Steiger прошли. Полный набор из 615 сценариев оставлен для приёмки.

## Проверки до последнего ревью

- На итоговом коде прошли TypeScript, ESLint, Steiger, production build (Webpack), запуск standalone и HTTP smoke 17/17. Окружение: Node 26.13.0 и npm 11.20.0.
- Первый профильный прогон — 131/138, затем выборочный повтор — 26/26. Все 19 новых модельных сценариев прошли на итоговом коде.
- Смежный прогон на локальной API-фикстуре, 615 сценариев из 33 файлов. При трёх workers прошло 605 сценариев, упало 10, пропусков 0. Исправлена совместимость чтений открытых ADMIN-обращений, неполной истории и восстановления оплаты по старому DTO. Все 10 упавших сценариев прошли на обновлённой сборке с одним worker и `--retries=0`. Полный проход выполнялся один раз.
- Отчёты `f08c-regression.json`, `f08c-regression-rerun.json` и `f08c-final-model.json` находятся в `%USERPROFILE%/.codex/visualizations/2026/12/12/01a2693e-4b88-7b73-9e39-00dac4c5333e`.

## Команды проверки

Выполнять из корня репозитория в PowerShell. Если npm и Chromium уже установлены, перейти к локальной фикстуре. Значения портов можно заменить согласованно во всех терминалах.

```powershell
git status --short --branch
git rev-parse HEAD origin/feature/f08-c
git diff --stat HEAD
git diff --check HEAD
npm ci
npx playwright install chromium
```

Терминал 1, API-фикстура:

```powershell
$env:PORT='36781'
node scripts/playwright-api-fixture.mjs
```

Терминал 2, проверки кода, сборка и сервер:

```powershell
$env:API_BASE_URL='http://127.0.0.1:36781'
$env:CLIENT_API_BASE_URL='http://127.0.0.1:9'
$env:ALLOW_LOCAL_API_URL='true'
npm run typecheck
npm run lint
npm run architecture:check
npm run build -- --webpack
$env:PORT='36783'
$env:HOSTNAME='127.0.0.1'
npm run start:standalone
```

Терминал 3, профильные проверки и smoke:

```powershell
$env:TEST_BASE_URL='http://127.0.0.1:36783'
$env:PLAYWRIGHT_FIXTURE_API_URL='http://127.0.0.1:36781'
npx playwright test order-cache-consistency-model.spec.ts order-dispute-payment-model.spec.ts order-case-create-model.spec.ts --project=chromium --workers=2 --retries=0
npx playwright test order-dispute-payment.spec.ts order-case-lifecycle.spec.ts --project=chromium --workers=4 --retries=0
npm run test:smoke
```

Точный состав расширенного прогона, включая старые 26 файлов. Список дан явно, чтобы тесты можно было повторить без отчёта из TEMP.

```powershell
$specs = @(
  'admin-cancel-recovery-model.spec.ts', 'admin-order-cases-model.spec.ts', 'admin-order-cases.spec.ts',
  'admin-payment-review-cache-model.spec.ts', 'admin-payment-review.spec.ts',
  'customer-cancellation-model.spec.ts', 'customer-cancellation.spec.ts', 'financial-display.spec.ts',
  'order-cancel-recovery.spec.ts', 'order-cancel.spec.ts', 'order-case-create-model.spec.ts',
  'order-case-create.spec.ts', 'order-case-lifecycle.spec.ts', 'order-case-recovery.spec.ts',
  'order-case-transport.spec.ts', 'order-delivery-terms-model.spec.ts',
  'order-delivery-terms-recovery.spec.ts', 'order-delivery-terms.spec.ts', 'order-dispute-payment.spec.ts',
  'order-payment-model.spec.ts', 'order-payment.spec.ts', 'order-payments-api-model.spec.ts',
  'payment-lifecycle.spec.ts', 'private-data-model.spec.ts', 'refresh-queue-model.spec.ts',
  'seller-payment-review.spec.ts', 'order-dispute-payment-model.spec.ts', 'private-data.spec.ts',
  'order-review.spec.ts', 'order-review-model.spec.ts', 'payment-review-finance.spec.ts',
  'seller-review-evidence-model.spec.ts', 'order-cache-consistency-model.spec.ts'
)
$env:PLAYWRIGHT_JSON_OUTPUT_NAME=Join-Path $env:TEMP 'f08c-next-review.json'
npx playwright test @specs --project=chromium --workers=3 --retries=0 --reporter=list,json
```

При таймаутах повторить только упавшие сценарии с меньшим числом workers и прежними assertions. Java-интеграция и межвкладочный резерв требуют отдельных проверок.
