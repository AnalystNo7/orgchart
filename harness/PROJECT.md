# Карта проекта: OrgChart Modeler / «Цифровой двойник организации»

> Карта описывает ветку **dev-mvp5**. Ветка создана от dev-mvp4 14.12.2026.

## Что это
AI-платформа моделирования и анализа организационной структуры («цифровой двойник»):
дерево подразделений с типизацией по ШЕТИЛ (зарабатывающие / ресурсные / сервисные / бэк-офис),
сотрудники (ПП/ОПП/АУП, FTE, ставки, тарифы), договоры и помесячные привязки,
P&L по подразделениям в 3 режимах аллокации выручки, сценарии as-is/to-be с diff,
процессы (RACI, flowchart/VAD), компетенции, цели BSC/OKR, клиенты/pipeline, бюджеты,
OHI-индекс, AI-ассистент с 33 инструментами и RAG-базой знаний.
Целевая аудитория (из `docs/CONCEPT-DIGITAL-TWIN.md` и `src/lib/ai/system-prompt.ts`):
аналитик/руководство ИТ-интегратора на 500–2000 сотрудников.

## Стек
- **Next.js 16.1.6** (App Router), `output: "standalone"`; **React 19.2.3**; **TypeScript 5** (strict; но `next.config.ts: typescript.ignoreBuildErrors = true` — билд не ловит ошибки типов)
- **Prisma 6.19.2** + **PostgreSQL** (в compose — образ `pgvector/pgvector:pg16`, но pgvector в коде пока не используется — поиск in-memory)
- **NextAuth 4.24** — credentials + JWT, `isAdmin` в сессии; `src/middleware.ts` (withAuth) закрывает всё, кроме `/login`, `/api/auth`, статики
- **AI**: Vercel AI SDK (`ai` ^6) + `@ai-sdk/anthropic|openai|google` — мультипровайдер: активный пресет из БД (`LlmSetting`, /admin/llm) или env-fallback `AI_PROVIDER`/`AI_MODEL` (дефолт anthropic / claude-sonnet-4); RAG-эмбеддинги — **Voyage AI** `voyage-3` (1024 dim, raw fetch, `VOYAGE_API_KEY`)
- UI: **Tailwind 4** + shadcn/ui (Radix, lucide), **@xyflow/react 12** + **dagre** (граф-канвасы), **zustand 5**, **@tanstack/react-table 8**, **react-hook-form 7** + **zod 4**, react-markdown + `@tailwindcss/typography` (только чат ассистента, класс `.chat-prose` в globals.css)
- Файлы: **xlsx** (импорт/экспорт Excel), **pdf-parse** / **mammoth** (PDF/DOCX для базы знаний; `serverExternalPackages`)
- Инфраструктура: Docker multi-stage (node:20-alpine, CMD = `prisma migrate deploy && node server.js`), `.dockerignore` режет контекст; `docker-compose.yml` (локально) + `docker-compose.prod.yml` (прод: healthcheck БД и приложения, `depends_on: service_healthy`, порт `${APP_PORT:-3001}:3000`; блок Traefik/letsencrypt закомментирован — включается при переходе на домен)
- Прод-стенд: Dokploy на **109.68.215.148**, приложение — `http://109.68.215.148:3001` (HTTP без TLS, решение заказчика), ветка деплоя **dev-mvp4**, Compose Path `./docker-compose.prod.yml`, БД в том же compose (volume `pgdata`). Проба готовности — `GET /api/health` (открыта в middleware). Порядок и подводные камни — `docs/DEPLOY-GUIDE.md`
- Шрифты — локальные woff2 в `public/fonts` (Inter + PT Sans Narrow, latin+cyrillic), подключены через `@font-face` в `globals.css`: сборке не нужен доступ к Google Fonts

## Структура
```
prisma/
  schema.prisma        # 25 enum, 32 модели (ядро: Scenario→Department/Employee; Contract/EmployeeContract/Tariff;
                       #   Process*/Goal*/Competency*/Client/PipelineDeal/Budget*/Knowledge*/AIInsight*/PnlCache/ActionLog)
  migrations/          # 12 миграций + migration_lock.toml (postgresql)
  seed.ts              # admin@orgchart.local/admin123 (isAdmin); тарифы K-1..K-6 (1500..6000 ₽/ч);
                       #   baseline-сценарий: 21 подразделение, 52 сотрудника, 6 договоров, 13 процессов
src/
  middleware.ts        # withAuth: всё под логином, кроме /login и /api/auth
  app/                 # 21 страница + 66 API route.ts
    page.tsx           # дашборд, 3 вида: Оргструктура | P&L Heatmap | CEO Dashboard (ViewMode в store)
    scenarios/ strategy/ finance/ processes/(+[id]) competencies/(+gaps) clients/ compare/
    gap-analysis/ benchmarks/ knowledge/ references/(employees|contracts|tariffs) admin/(users|llm)/ login/
    api/               # группы: auth+admin users/llm(7), scenarios(3), departments(3), employees(3),
                       #   pnl+finance+budgets+benchmarks+ohi(8), contracts+tariffs+clients+pipeline(11),
                       #   competencies(6), goals+gaps+insights(6), processes+diagrams(7),
                       #   ai+knowledge(6), import/export(3), actions undo/redo(3)
  lib/                 # 39 файлов — вся бизнес-логика (см. таблицу модулей)
  components/          # 15 директорий, 63 файла: org-chart/ pnl/ dashboard/ ai-chat/ admin/ compare/
                       #   department-card/ employees/ contracts/ competencies/ gap-analysis/
                       #   process-diagram/ scenarios/ layout/ (Sidebar; BrandMark — знак «дерево узлов»,
                       #   единый источник формы: панель, src/app/icon.svg (генерируется scripts/brand-icon-sync.ts),
                       #   PNG icon.tsx 32×32 и apple-icon.tsx 180×180 через next/og; маршруты значка
                       #   исключены из auth-middleware) ui(18 примитивов, из них кастомные:
                       #   money-input, resizable-panel)
  types/               # index.ts (SHETIL_CONFIG, словари лейблов, DepartmentWithMetrics), next-auth.d.ts (isAdmin)
docs/
  CONCEPT-DIGITAL-TWIN.md   # концепция продукта (1198 строк)
  DEPLOY-GUIDE.md           # деплой на VPS через Dokploy
  IMPLEMENTATION-STATUS.md  # статус: «8 спринтов завершены»
  LIMITATIONS.md            # известные ограничения (P&L не учитывает дженерики/вакансии)
  1_1.xlsx                  # демо-выгрузка оргданных для импорта (бинарь, ~2 МБ)
harness/               # эта карта, DECISIONS.md, LESSONS.md, REQUIREMENTS.md (реестр требований
                       #   по Вигерсу; обновляется только по команде «обнови требования»),
                       #   templates/{BRIEF,PLAN,REPORT,REQUIREMENTS}.md
scripts/
  requirements-docx/   # сборка harness/REQUIREMENTS.md в .docx по корпоративному образцу:
                       #   build.mjs (без зависимостей) + template/ (донор оформления:
                       #   стили, нумерация, 3 колонтитула, тема). Готовый .docx в git не хранится
tasks/                 # рабочие папки задач (tasks/<задача>/BRIEF.md, PLAN.md)
```

## Договоры по сценариям (dev-mvp5)

- У Contract обязательный владелец Scenario. У EmployeeContract два составных
  внешних ключа с общим scenarioId. Уникальность кода в сценарии без учёта
  регистра и лишних пробелов обеспечивает SQL-индекс миграции
  20261214000000_contract_scenario. Использовать migrate deploy, одного db push
  для создания индекса недостаточно. Для старой БД сначала прочитать
  tasks/contract-scenario-isolation/REPORT.md.
- В API договоров и периодов передавать scenarioId в query. Счётчик «Сотр.»
  показывает число периодов. Тарифы и заказчики общие.
- src/lib/clone-scenario.ts используется при клонировании из интерфейса и AI.
  Копируются карточки без привязок, периоды, ставки и ссылки на тарифы.
- src/components/contracts/ContractImport.tsx и POST /api/import/reference
  обслуживают оба импорта. Перед записью нужны предварительный просмотр
  и его token. Режимы merge и replace, форматы cards и monthly. Замена
  из карточек сохраняет привязки совпавших кодов. Помесячная замена требует
  однозначного совпадения каждого кода сотрудника с Employee.fullName.

## Ключевые модули и точки входа
| Модуль | Где | За что отвечает |
|--------|-----|-----------------|
| P&L-калькулятор | `src/lib/pnl-calculator.ts` (745 стр.) | `calculatePnl(scenarioId, mode, period, allocationMode)`. `PnlMode`: plan/forecast/combined (фильтр по статусу договора). `PnlAllocationMode`: **earning** (выручка только REVENUE-блокам), **fte** (всем участникам), **transfer** (contract-first пре-проход `computeTransferAllocations`; `transferBreakdown` с sells/purchases). Мера вклада привязки — **FTE-часы периода обеспечения** (`fte × getWorkingHours(период привязки ∩ окно)`): выручка подразделения = amount × его FTE-часы в окне / FTE-часы всего срока обеспечения; TP-продажа = `Tariff.rate × FTE-часы в окне`; даты договора время не задают (REV-007 устарел), помесячные привязки эквивалентны длинным. Инвариант: ΣP&L орг. в transfer ≡ fte. Кэш — `PnlCache` (upsert по 6-полевому ключу) |
| P&L-кэш (не используется) | `src/lib/pnl-calculator.ts:684` | `calculateAndCachePnl` пишет `PnlCache`, но **никто её не вызывает** — ни API, ни AI-инструмент; кэш никогда не читается. Оставлено осознанно (решение 2026-08-20): расчёт всегда свежий |
| Производственный календарь | `src/lib/work-calendar.ts` | Рабочие часы РФ 2025–2027 (хардкод по месяцам), `getWorkingHours(start,end)` с пропорцией частичных месяцев |
| AI-ассистент | `src/lib/ai/` (11 файлов) | `orchestrator.runChat` (streamText — текст стримится дельтами, ≤30 шагов tool-loop; SSE-событие `meta` — бюджет и номер шага для живого статуса; finish ≠ stop оформляется как честный обрыв через onError; chunk-обрыв (провайдер замолчал) отличается от таймаута по тишине; повторы при retryable-ошибках провайдера (429 лимит/слот шлюза, 529/503, сеть; `classifyProviderError`, Retry-After учитывается) — настраиваются в пресете, SDK `maxRetries: 0`, повтор только для «раннего» прогона (≤1 шага, ≤`AI_RETRY_MAX_SHOWN_CHARS` показанных символов, только read-only инструменты) с пометкой в чате; очередь к провайдеру `run-queue.ts` (семафор на процесс, позиция видна в UI); отмена клиентом (`req.signal`/`cancel()` → `AbortSignal` в `runChat`) прерывает очередь, паузы и стрим, освобождает слот сразу и сохраняет частичный ответ через `onAbort` без записи в закрытый поток; имена инструментов в тексте ответа заменяются русскими метками (`src/lib/ai/tool-labels.ts` — общий словарь сервера и чипов UI); рассуждения модели идут в тексте ответа как есть, скрывать их нельзя (шлюз Gonka/MiniMax не присылает закрывающий `</think>`, граница рассуждение/ответ не восстанавливается) — рассуждения скрываются на сервере потоковым фильтром `think-filter.ts` (читаем `fullStream`, а не `textStream`): граница «черновик/ответ» — строка-маркер `AI_ANSWER_MARKER` («### Ответ», её требует промпт), либо закрывающий `</think>`, либо структурно (текст шага, закончившегося вызовом инструментов, отбрасывается); если ни одного признака нет на финальном шаге — черновик показывается целиком (страховка, ответ не теряется), лог `[AI_REASONING]` с границей и объёмом; `reasoning-delta` от провайдера тоже уходит в скрытое; в UI фаза «Модель рассуждает…»; в БД и историю модели черновик не попадает. Старые беседы с закрытыми парами `<think>…</think>` разбираются при отрисовке (`think-split.ts`, `<details>`), незакрытый тег — маркером «💭 Размышляю…» (`replaceThinkTags` в `ChatMessage.tsx`), стиль «статус → результат» задан в технической части промпта; клон/what-if сценарий получает имя «Название (из: Родитель)» в точке клонирования, для старых связь показывает подстрочник из createdFrom); **tools.ts — 34 инструмента** (в т.ч. `get_employee_economics` — стоимость в год и покрытие доходными договорами по сотрудникам, единственный источник денежных цифр на уровне человека; `get_unit_economics` отдаёт ₽/год по рабочим часам года и `_units`), `wrapExecute` — единая точка: замер, кэш read-only вызовов за прогон, предохранитель бюджета контекста, `capToolResult`; `tool-executor.ts` — единый диспетчер, включая `run_whatif_scenario`; `local-query.ts` — ответы без LLM (бенчмарки/отклонения/поиск KB); во внешнюю модель сообщение уходит только по осознанному сигналу (`llm-gate.ts`): тумблер «AI» у поля ввода (флаг `useLlm` в запросе, состояние в localStorage, по умолчанию выключен), кнопка «Отправить в AI» и пять AI-чипов под заглушкой локального поиска (`done.needsLlm` → `AiMessage.askAi`, рендер только под последним сообщением), быстрые действия (`QuickActions.tsx`) — два набора по тумблеру: выключен → локальные чипы «Бенчмарки для ИТ-интеграторов», «Что у нас не в норме», «Оргструктура/Финансы/HR: нормы ИТ» (тексты подобраны под ключевые слова `local-query.ts`; детектор фильтрует по категории, не по метрике), включён → пять AI-промптов; после каждого ответа при выключенном тумблере над полем ввода снова показываются локальные чипы (блок «Что ещё посмотреть:» с крестиком), при включении тумблера посреди диалога — AI-чипы («AI включён. Что исследовать:»); «Сравнить» на gap-анализе всегда с флагом; префикс `!ai` в тексте сохранён для совместимости; `system-prompt.ts` — промпт из двух половин: методическая (редактируется в `/admin/settings/prompt`, хранится в `AiPromptSetting`; нет строки = дефолт из кода) + техническая (маркировка 【OSINT】/【KB】/【LLM】, порядок работы с инструментами, раздел «Данные и их отсутствие»: числа только из инструментов, имена ровно как в данных, нет разреза → сказать и предложить доступный; раздел «Язык ответа»: только русский, латиница лишь для терминов — только в коде); язык дополнительно страхуется `language.ts`: служебный напоминатель в копии последнего хода пользователя (в чат и БД не попадает) и автопочинка — при иероглифах/чужих письменностях в готовом ответе один вызов модели без инструментов «перепиши по-русски», результат принимается только без чужих символов и с сохранёнными числами, уходит событием `replace`, лог `[AI_LANG]` |
| Бюджеты AI-прогона | `src/lib/ai/limits.ts`, `tool-result-limit.ts`, пресет LLM | Все лимиты per-preset (пусто = дефолт из limits.ts): total `timeoutSec` ≤3600 / шаг `stepTimeoutSec` (600 с) / тишина стрима `chunkTimeoutSec` (120 с) / шагов `maxSteps` (30) / бюджет контекста `runContextBudgetBytes` (120 КБ) / `toolResultMaxBytes` (60 КБ на результат) / повторов `maxRetries` (3) × пауза `retryDelaySec` (20 с) / одновременных прогонов `maxConcurrentRuns` (1) / ожидание в очереди `queueTimeoutSec` (180 с); подрезка под `maxDuration` (300, литерал в `/api/ai/chat`) — только при `process.env.VERCEL`. Логи: `[AI_RUN]`, `[AI_QUEUE]`, `[AI_STEP_START]`, `[AI_TOOL]`, `[AI_STEP]`, `[AI_DONE]`, `[AI_BUDGET]`, `[AI_RETRY]`, `[AI_RETRY_SKIP]`, `[AI_ABORT]`, `[AI_REASONING]`, `[AI_RAW]` (по `AI_DEBUG_RAW_CHUNKS`), `[AI_CHAT_ERROR]` |
| LLM-пресеты | `src/lib/ai/provider.ts`, `/api/admin/llm*`, `/admin/settings/llm` (со старого `/admin/llm` redirect) | `getLlm()`: активный пресет `LlmSetting` из БД (provider openai_compatible/anthropic/openai/google, baseURL, ключ plaintext+маска, temperature, maxOutputTokens, timeout) или env-fallback; `buildModel()` — фабрика (openai_compatible → `.chat()`); переключение без редеплоя; «Проверить подключение» |
| Бенчмарки | `src/lib/ai/benchmarks/` | Статические OSINT-нормы: 20 метрик × 6 отраслей (org_design/financial/hr), min/optimal/max |
| RAG / база знаний | `src/lib/rag/` (7 файлов), `/knowledge` | Чанкинг (2000/200 симв.), Voyage-эмбеддинги, `retrieveChunks` — **in-memory cosine** (MVP; в коде пометка «заменить на pgvector <=>»), PDF/DOCX-парсеры. Флажок `includeInPrompt`: полный текст документа в системном промпте каждого запроса (бюджет `AI_KB_PROMPT_BUDGET_BYTES` 45 КБ — из лимита шлюза 65 536 Б на блок; включение сверх бюджета отклоняется, при сборке не влезающий документ пропускается целиком с `[AI_KB]`-логом); RAG-поиск от флажка не зависит. Просмотр извлечённого текста — диалог на `/knowledge` (оригинал файла не хранится) |
| OHI + health check | `src/lib/ohi-calculator.ts`, `org-analyzer.ts` | Индекс здоровья 0–100 из 7 взвешенных компонентов; `runHealthCheck` генерит `AIInsight`+рекомендации по порогам |
| Undo/Redo | `src/lib/action-logger.ts`, `action-labels.ts` | 18 типов действий через `ActionLog` (payload/undoPayload; в т.ч. `bulk_update_department_type` — массовая смена типа одним действием), API `/api/actions/*`, хоткеи в OrgChart. Стек **общий на сценарий** (правки справочников откатываются кнопкой на дашборде) — поэтому стор показывает строку «Отменено/Повторено: <метка>» рядом с кнопками (`undoRedoNotice`). Отмена `create_department`/`add_parent` отклоняется (409, `UndoRefusedError`), если под подразделением появились нелогированные дети/сотрудники — иначе дети становились новыми корнями. AI-инструменты, импорт и клонирование журнал **не пишут** |
| Граф-раскладка | `src/lib/layout/hybrid-layout.ts` | Общий движок OrgChart и PnlHeatmap: dagre TB + ручные «вертикальные» поддеревья (каскадный флаг, L-образные рёбра bottom→left) |
| Diff сценариев | `src/lib/diff.ts` | `computeDiff` по `originId`: added/removed/modified/moved + русские описания изменений |
| Автосумма договора | `src/lib/contract-auto-calc.ts` | При `amountAutoCalc`: Σ `tariff.rate × ec.fte × часы` по привязкам |
| AI-экспорт | `src/lib/ai-export.ts` | `/api/export/ai-analysis` — markdown-снапшот сценария (11 секций, P&L в fte+transfer, сотрудники анонимизированы «Employee #N») для внешней LLM |
| Импорты Excel | `components/employees/ExcelImport.tsx`, `ReferenceImport.tsx`, `/api/import`, `/api/import/reference` | Оргструктура+сотрудники (иерархия 4 уровней); справочник: матч по ФИО, тарифы К1–К6, договоры, помесячные FTE-периоды |
| Клиентский стор | `src/lib/store.ts`, `ai-store.ts` | `useOrgChartStore`: сценарий, viewMode, P&L-режимы (persist в localStorage), collapse/vertical, фильтры, undo/redo. `useAiChatStore`: стриминг-чат, фазы, беседы |
| Аутентификация | `src/lib/auth.ts`, `middleware.ts`, `/api/admin/users*` | Credentials+JWT+isAdmin; общий `requireAdmin()` в `lib/auth.ts` для admin-API, страницы `/admin/*` — только клиентский редирект |

## Как запустить / проверить
```bash
npm install
docker compose up -d db            # pgvector/pgvector:pg16 на :5432 (orgchart/orgchart)

# .env создать вручную (в репо нет .env.example). Используются:
#   DATABASE_URL, NEXTAUTH_SECRET, NEXTAUTH_URL,
#   AI_PROVIDER (anthropic|openai|google), AI_MODEL,
#   ANTHROPIC_API_KEY / OPENAI_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY (по провайдеру),
#   VOYAGE_API_KEY (RAG-эмбеддинги; без него база знаний не индексируется)

npm run db:generate && npm run db:migrate && npm run db:seed
# логин: admin@orgchart.local / admin123

npm run dev                        # http://localhost:3000
npm run lint                       # eslint (flat config)
npx tsc --noEmit                   # ручная проверка типов — билд её НЕ делает (ignoreBuildErrors)

docker compose up --build          # полный стек; порт ${APP_PORT:-3001}; прод — docker-compose.prod.yml
```
Изолированная проверка договоров — npx tsx scripts/contract-isolation.test.ts.
В DATABASE_URL нужна отдельная тестовая БД после миграций с параметром
schema=test5. Дополнительные проверки AI находятся в scripts/ai-retry-check/.

## Known issues
- **`typescript.ignoreBuildErrors: true`** в `next.config.ts` — прод-билд собирается с ошибками типов. Сейчас `npx tsc --noEmit` даёт **14 pre-existing ошибок в 4 файлах**: `process-diagram/FlowchartEditor.tsx` (7), `rag/retrieval.ts` (4), `rag/ingestion.ts` (2), `employees/ExcelImport.tsx` (1). Новый код проверять tsc вручную и не добавлять новых.
- **RAG-поиск — in-memory** cosine по всем чанкам из БД; образ pgvector уже в compose, но SQL-оператор `<=>` не используется (пометка в `rag/retrieval.ts`). На больших базах знаний будет медленно.
- Общего npm test нет. Тест изоляции не проверяет методику финансовых расчётов.
- **Нет `.env.example`** — состав переменных задокументирован только здесь и в docker-compose.
- **Права**: страница `/admin/users` защищена только клиентским редиректом; серверная проверка isAdmin есть лишь в `/api/admin/users*`. Остальные API полагаются на общий middleware (любой залогиненный).
- **P&L**: не учитывает «дженерики»/вакантные позиции (`docs/LIMITATIONS.md`); `revenueStatus` привязок (PROVIDED/PLANNED/NOT_PROVIDED) в расчёте пока не участвует — решение 2026-08-22.
- **Календарь рабочих часов захардкожен на 2025–2027**; вне диапазона — усреднение 168 ч/мес. С 2028 г. потребуется дополнение таблицы.
- Демо-файл `docs/1_1.xlsx` (~2 МБ бинарь) лежит в репозитории.
