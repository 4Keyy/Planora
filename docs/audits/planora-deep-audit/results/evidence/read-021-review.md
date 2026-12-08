# READ-021 · Gateway

**После обзора.** Исправления и результаты изолированных проверок приведены в [итоге исправлений](#итог-исправлений). Диапазоны и данные для трекера ниже относятся к снимку исходного аудита.

9 декабря 2026 г. Прочитаны все 9 файлов пачки, 693 строки рабочего дерева на `1b7114ef4ae6bd7abdded7602802a46e1f94c0a8`. **Один ответ HTTP 429 сам по себе не блокирует маршрут для других пользователей.** Другой человек может получить свой 429, если его запрос попал в уже израсходованное общее окно по IP. Это существенно для входа и обновления сессии из одной сети. У Category есть отдельная защита на весь маршрут. Её проверка статуса в используемой версии Ocelot исключает 429.

## Как проходит обычный запрос

| Случай | Путь запроса и результат |
| --- | --- |
| Вошедший пользователь открывает категории | После обработки доверенного прокси и HTTPS Gateway задаёт correlation ID, включает журналирование и обработчик исключений. CORS и WebSockets идут до аутентификации. Валидированный Bearer задаёт пользователя до проверки лимита. Ocelot направляет разрешённый GET в Category, где сервис снова аутентифицирует, проверяет свой лимит и авторизацию. Контроллер передаёт `GetUserCategoriesQuery` в MediatR и возвращает 200. См. `Planora.ApiGateway/Program.cs:177-239,251-304,306-340`, `ocelot.json:166-182`, `Services/CategoryApi/Planora.Category.Api/Program.cs:49-59,191-205` и `Controllers/CategoriesController.cs:9-32` в том же проекте. |
| Два аккаунта за одним адресом | Глобальное окно Gateway даёт 250 запросов за минуту на экземпляр и ключ. При наличии идентификатора используется `sub`, затем `NameIdentifier`, с префиксом `u:`. Два разных идентификатора получают отдельные окна. Без идентификатора используется нормализованный IP с префиксом `ip:`, без адреса — `anon`. В этом последнем случае все такие запросы делят один ключ. Источники — `Program.cs:98-114,306-315` и `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/ServiceCollectionExtensions.cs:50,264-289`. |
| Вход, CSRF-токен и refresh | Под `/auth/api/v1/auth` действует ещё одно окно, 60 запросов в минуту на эффективный IP, даже при наличии Bearer. Один офис, NAT или видимый Gateway адрес прокси могут объединить несколько людей. Обычная активность одного клиента способна исчерпать общий остаток. Ограничение относится к этому окну и экземпляру. Проверку выполняет сам Gateway до Ocelot. Отклонённый запрос получает 429, заголовок `Retry-After` и JSON с `error` и `retryAfter`. Секунды округляются вверх, минимум 1, запасное значение 60. См. `Program.cs:100-101,116-146,251-266,306-317` и общий `ServiceCollectionExtensions.cs:117-153`. |
| Ответ 429 от самого сервиса | Сервис может исчерпать свою квоту независимо от Gateway. Например, Category подключает `AddConfiguredRateLimiting`, который выбирает память или Redis для сервисных квот. Обычный downstream-ответ 429 доходит до обратного прокси. Собственные счётчики Gateway работают в памяти, изменения чужой квоты при получении такого ответа в проверенном пути нет. См. `Services/CategoryApi/Planora.Category.Api/Program.cs:59,191-195`, общий `ServiceCollectionExtensions.cs:90-114,173-199`, `docs/configuration.md:175-193`. |
| Ошибка зависимости Category | Только маршрут Category API включает Polly QoS. При подходящих серверных ошибках или таймаутах защита может временно прекратить передачу запросов **всех** пользователей этого маршрута на экземпляре Gateway. Ключ защиты берётся из маршрута. Настройки в обеих картах задают минимальную выборку 3, перерыв 30 секунд и таймаут 30 секунд. Ответ 429 не считается такой ошибкой. Проверка версии и условия приведена ниже. |
| Preflight, health и realtime | CORS обрабатывает браузерный preflight раньше лимитера и прокси. Если обычный `OPTIONS` проходит дальше, он освобождён от дополнительного auth-окна, но попадает под глобальный лимит и список методов маршрута. У Docker и локальной карты только два маршрута явно включают `OPTIONS`. Собственный `/health` и вложенные пути возвращают локальный 200 после лимитера. Шесть service health маршрутов идут к своим сервисам. Клиент SignalR открывает WebSocket с пропуском negotiation, для него есть отдельный GET-маршрут. См. `Program.cs:120-129,148-175,218-230,295-340`, `ocelot.json:3-50,59-76,263-290`, `frontend/src/lib/realtime/client.ts:269-275`. |

### Что именно проверено в Ocelot

`Directory.Packages.props:104-105` фиксирует Ocelot и Ocelot.Provider.Polly 24.1.0. `Configuration/OcelotConfiguration.cs:7-15` вызывает обычный `AddPolly()`. Из локального `Planora.ApiGateway/obj/project.assets.json` определён выбранный runtime asset `lib/net9.0/Ocelot.Provider.Polly.dll`. Его SHA-256 — `3180a2cda6a3296a07998e303813fd52f797dbb72d443027be6d384894a2d33a`.

Прочитаны инструкции IL из локального NuGet-кэша через `Mono.Cecil.ModuleDefinition.ReadModule`. `OcelotBuilderExtensions.AddPolly` выбирает `PollyQoSResiliencePipelineProvider`. Его `GetResiliencePipeline` использует `DownstreamRoute.LoadBalancerKey` и `GetOrAddPipeline`. `.cctor` заполняет `DefaultServerErrorCodes` значениями 500–508 включительно. Конструктор отдаёт этот набор свойству `ServerErrorCodes`. Обработчик результата в `ConfigureCircuitBreaker` проверяет принадлежность `HttpResponseMessage.StatusCode` этому набору. Отдельно зарегистрированы `TimeoutRejectedException` и `TimeoutException`. В Ocelot проверен также `QoSOptions.get_UseQos`. Вывод описывает классификацию ответа в конкретной версии и не требует предположений о живой нагрузке.

## Девять файлов и их потребители

Пути в таблице отсчитываются от `Planora.ApiGateway/`. Диапазоны включают обе границы. Дополнительные исходники, зависимости и тесты не увеличивают охват READ-021.

| Файл и полное чтение | Что задаёт, кто использует, что происходит при отклонении |
| --- | --- |
| `Dockerfile:1-40` | Строки 1–25 выбирают runtime/SDK, копируют центральные версии и проекты, выполняют restore, Release build и publish. Строки 27–40 переносят публикацию, устанавливают curl, задают непривилегированного пользователя и проверку локального HTTP /health на порту 80. Это проверка процесса Gateway. Compose выбирает Docker-окружение, где Kestrel слушает 80. Без соответствующего переопределения базовые настройки слушают 5132. Ошибка curl делает healthcheck неуспешным. Отдельное расхождение параметров сборки отмечено ниже. |
| `GlobalUsings.cs:1-32` | Импорты ASP.NET, DI, Ocelot, health, telemetry, Serilog и BuildingBlocks доступны всему проекту при компиляции. Регистрации создаёт `Program.cs`. В строках 282 и 285 он явно выбирает два класса из пространства Gateway. Файл импортов не создаёт общего состояния запросов. |
| `Middleware/CorrelationIdMiddleware.cs:1-66` | На каждый запрос строки 20–43 задают ответный заголовок, `Items` и область логирования, вызывают следующий middleware. Строки 46–65 чистят входное значение или создают GUID. При отсутствующем заголовке этот же ID передаётся дальше. Есть расхождение для уже существующего заголовка, см. ниже. Значение диагностическое, права и ключ квоты из него не вычисляются. |
| `Middleware/RequestLoggingMiddleware.cs:1-71` | Строки 19–37 берут ID из `Items`, локальный секундомер, очищенные method/path, IP и User-Agent. Входная запись использует Path без query. После `await _next` строки 39–57 логируют длительность и фактический статус, 4xx на Warning, 5xx на Error. Строки 58–69 логируют вышедшее наружу исключение и пробрасывают дальше. Ошибка, оформленная вложенным обработчиком в HTTP-ответ, проходит по ветке статуса. Экземпляр хранит delegate и logger, состояние измерения принадлежит отдельному вызову. |
| `Planora.ApiGateway.csproj:1-40` | Web SDK, net10.0, nullable, Linux и идентификатор хранилища для разработки в строках 1–10. Строки 12–31 задают пакеты прокси, Polly, JWT, health, telemetry и три ссылки BuildingBlocks. Строки 33–38 объявляют копирование карт Ocelot в output и publish. Реальную регистрацию health и выбор карты определяет стартовый код. Сборка и содержимое готового образа в эту проверку не входят. |
| `Properties/launchSettings.json:1-60` | Три прямых Project-профиля — Development 1–22, Staging 23–40, Production 41–60. Задают имя среды, URL запуска и переменные инфраструктуры/JWT. Это вход для инструментов запуска. Основной launcher использует `--no-launch-profile`. У прямого запуска есть расхождения с привязкой ключей JWT и слушателя, см. ниже. |
| `appsettings.Docker.json:1-21` | Переопределяет Kestrel на 80, содержит секцию валидатора JWT и справочные URL пяти сервисов. Ocelot использует собственные адреса из карты. Порт Category в этой секции расходится с фактическим REST-маршрутом и типом слушателя. |
| `appsettings.json:1-68` | Уровни логирования и секция Ocelot 1–15, локальные инфраструктурные параметры, JWT, CORS и health 16–44, справочные адреса 45–51, RateLimiting 52–60, Serilog и слушатель 61–68. `Program.cs:21-45,98-151,177-203` создаёт logger, загружает основную и environment-карты, затем env, отдельно задаёт лимиты и валидирует JWT. Пустое обязательное значение прерывает запуск, верхний catch пишет Fatal (`Program.cs:345-352`). |
| `ocelot.json:1-295` | 3–50 шесть GET health, 51–58 GET avatars, 59–76 auth и verify-email, 77–156 защищённые users/friendships/analytics, 157–165 POST client-errors. 166–230 четыре защищённых API, включая Category с QoS, 231–262 два алиаса friendships, 263–290 Realtime REST и WS, 291–295 BaseUrl. 13 из 23 записей явно требуют Bearer. У остальных права на конкретную операцию определяет downstream. Карта не предоставляет права администратора и не заменяет проверки контроллеров. |

## Паритет и находки

Сравнены разобранные `ocelot.json` и `ocelot.Docker.json` с сохранением порядка. Совпали все 23 уникальных upstream-шаблона, методы, downstream-пути и схемы, auth-настройки, декларации claims, header transforms, RateLimitOptions и QoSOptions. Во всех 46 записях `EnableRateLimiting=false` относится к лимитеру Ocelot. Различаются только `DownstreamHostAndPorts` у каждого маршрута и глобальный `BaseUrl`. Шесть сервисов получают локальные порты или соответствующие Docker DNS-имена. Защищённые и публичные методы совпадают между картами.

| Приоритет и вывод | Доказательство, влияние и следующий шаг |
| --- | --- |
| P2 · CONFIRMED, привязка JWT у прямых профилей | `launchSettings.json:10-20,28-38,46-56` передаёт плоские `JWT_SECRET/ISSUER/AUDIENCE`. `Program.cs:35-40,177-203` читает `JwtSettings:*`. В базовой и Docker-конфигурации поле Secret пусто. На одних значениях профиля проверка длины останавливает запуск. При отдельно заданном секционном ключе профиль всё равно не выбирает свои issuer/audience через плоские имена. Основной launcher переводит имя ключа подписи и пропускает профиль (`Start-Planora-Local.ps1:1090,1195`), Compose передаёт секционные имена (`docker-compose.yml:142-149`). Согласовать способ передачи и сообщение об ошибке, проверить разрешение параметров с фиктивными значениями. У Staging/Production проверить также заявленные URL 6000/5000 против явного Kestrel 5132 в `appsettings.json:67`. |
| P3 · CONFIRMED, неиспользуемые настройки лимита | `appsettings.json:52-60` предлагает switch, разрешающие списки и 100 запросов за минуту. Активный код `Program.cs:98-146` всегда формирует два фиксированных окна с другими пределами. Изменение перечисленных JSON-полей не имеет ожидаемого эффекта в Gateway. Согласовать конфигурацию с документированным контрактом 250/60 и закрепить выбор одной проверкой настроек. |
| P3 · CONFIRMED, разные correlation ID в одном запросе | `CorrelationIdMiddleware.cs:22-42,53-64` сохраняет выбранный ID для ответа и журнала, но заменяет входной заголовок только при его отсутствии. Например, для присутствующего пустого значения Gateway создаёт новый GUID, а дальше в запросе остаётся пустое значение. То же расхождение возможно при обычной нормализации пробелов. Общий downstream middleware читает первый элемент заголовка (`BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Middleware/CorrelationIdMiddleware.cs:19-30`, подключение в Category `Program.cs:186`). Сохранять одно выбранное значение также во входном заголовке перед `_next` и проверить согласованность запроса, Items и ответа на обычных синтетических значениях. Влияние относится к сквозной диагностике. |
| P3 · CONFIRMED, справочный порт Category | `appsettings.Docker.json:14-19` указывает 81 для HTTP health. REST и health направляются на 80 (`ocelot.Docker.json:35-42,166-182`). Настройки Category отводят 80 под HTTP/1 и 81 под HTTP/2 (`Services/CategoryApi/Planora.Category.Api/appsettings.Docker.json:26-36`). `RuntimeContractTests.cs:150-155` закрепляет именно 81 для справочника. Gateway регистрирует базовый health и возвращает локальный 200, потребителя этой записи в его стартовом коде не найдено. Согласовать справочник и тест с REST-слушателем либо убрать неиспользуемую запись после проверки потребителей. |
| P3 · CONFIRMED, параметры контейнерной сборки | `Dockerfile:8-25` копирует `Directory.Packages.props`, но не корневой `Directory.Build.props`. Для restore/build внутри этого stage недоступны репозиторные настройки warnings-as-errors и NuGet audit из `Directory.Build.props:3-31`. Это различие правил проверки, успешность конкретного образа здесь не измерялась. Подключить общий файл до restore и проверить те же эффективные MSBuild-свойства внутри и вне образа. |

**Ранее известное и drift.** В [ранее выполненном распределённом обзоре](../../evidence/distributed-review.md) уже указаны порядок JWT/лимитера, локальный health и QoS только у Category (строка 15). Четыре вспомогательных файла Gateway уже имеют REVIEWED в индексе. По DIST-007 исходный код всё ещё включает forwarded middleware по непустому исходному массиву, а заполняет список отдельно (`Program.cs:61-82,251-266`). Это прежний LIKELY, эффект в работающем процессе здесь не устанавливался. По OPS-012 необёрнутый Production по-прежнему выбирает loopback-карту. Для Cloud.ru уже существует отдельное преобразование Docker-карты и монтирование по Production-пути (`deploy/cloudru/prepare-routes.py:9-21`, `deploy/cloudru/compose.yml:112-130`). Результат одной схемы развёртывания нельзя переносить на другую. См. [реестр, DIST-007 и OPS-012](../../03_FINDINGS_REGISTER.md).

В [отчёте Cloud.ru, строки 56–62, 140–141](../CLOUDRU_20261106.md) уже зафиксированы изолированные 503 при отказе Redis, восстановление 200 и успешные сервисные health. Это отдельные исторические измерения. В [READ-013](read-013-review.md) рассматривался общий HTTP-логгер. Здесь прочитан отдельный logger Gateway, который берёт только Path. Из его реализации не следует вывод о содержимом всех sinks и журналов.

## Какие проверки выполнены

- Из корня checkout прочитаны файлы из `evidence/continuation-batches.json:329-345` и вызовы выше. Сверены `git status --short --branch`, `git rev-parse HEAD`, `git diff --name-status dc6b1781 HEAD -- Planora.ApiGateway` и patch Dockerfile. Единственный изменившийся с baseline файл Gateway — Dockerfile, commit `443acfbb`, строка 1. Полностью прочитана также его версия через `git show dc6b1781:Planora.ApiGateway/Dockerfile`.
- Python локально разобрал JSON/JSON с комментариями и XML проекта. Проверены равенство всех полей маршрутов кроме адреса, настройки Category, число записей с Bearer/OPTIONS/QoS, выключенный per-route limiter, секционные имена профилей, пустота базового JWT-поля, расхождения 80/81 и 100/250. Проверки завершились успешно. Секретные хранилища, рабочие переменные аутентификации и журналы не открывались.
- Сверены выбранная версия и asset из `project.assets.json`, SHA-256 и IL провайдера. Проверка читала метаданные сборок без вызовов Gateway, Polly-политик или сети.
- Выполнен `python -B -m unittest discover -s deploy/cloudru -p test_routes.py -v`. **2 из 2, exit 0**. Тесты проверяют преобразование конфигурации и валидацию origin на локальных данных.
- Прочитаны `tests/Planora.UnitTests/Quality/RuntimeContractTests.cs:49-117,122-156` (Docker-адреса и флаги Ocelot), `Services/Infrastructure/RateLimitPartitionKeyTests.cs:19-104` и `RateLimitPolicyTests.cs:35-92,126-153,167-188` в том же тестовом проекте. Проверка двух пользователей создаёт общие service options, проверка порядка Gateway читает исходник. Прочитаны `frontend/src/test/quality/gateway-routes.contract.test.ts:13-26,37-69` (соответствие клиентских вызовов обеим картам) и `frontend/e2e/ui/session-restore.ui.spec.ts:4-33` (восстановление одной сессии). Эти тесты в READ-021 не запускались.
- Остались без runtime-подтверждения поведение полного Gateway для двух сессий, CORS и WS в браузере, прямые launch-профили и запуск образа. Наиболее узкая следующая проверка — изолированный тест с обычными ответами downstream и двумя независимыми пользователями, который закрепит сохранение 429/Retry-After и доступность Category для второго пользователя. Для общего IP отдельно закрепить контракт auth-окна. Сборок, сетевых запросов, запуска рабочих сервисов и воспроизведения уязвимостей в этом обзоре не было.

При итоговой проверке другой процесс продвинул HEAD с `1b7114ef` до `e9afc7ed5696e6060910bf635741318f77aedda4`. Сверены изменения между этими коммитами, девять текущих файлов и соответствующие строки индекса. Два параллельных коммита затронули другие задачи. По READ-021 сохранились те же диапазоны, восемь совпадений SHA-256 и один ранее установленный drift.

## Данные для переноса в основной индекс

Список и порядок сверены с пачкой. Сравнение использует SHA-256 **исходных байтов рабочего файла** и размер в байтах с `02_FILE_AUDIT_INDEX.csv` и `evidence/file-inventory.json`. Для восьми совпавших строк ниже приведены поля существующей CSV-схемы. Перенос применим при повторном совпадении `path/bytes/sha256`. Локальное чтение Dockerfile завершено отдельно. Сам индекс, трекер и batch manifest в рамках READ-021 не изменялись.

```csv
path,status,pass,lines,note,bytes,sha256
Planora.ApiGateway/GlobalUsings.cs,REVIEWED,READ-021 static,1-32,Compile-time imports and explicit middleware wiring,781,8efb4d5353405ca22c2b55eff8eb642a7dd604228fb3d3eadf949c7c69e52a36
Planora.ApiGateway/Middleware/CorrelationIdMiddleware.cs,REVIEWED,READ-021 static,1-66,Request scope and forwarded header can disagree,2415,b7699cede6e21b2849c99f188794da8f132712a9d66259bd10a4df74c74ebead
Planora.ApiGateway/Middleware/RequestLoggingMiddleware.cs,REVIEWED,READ-021 static,1-71,Path-only request and status or exception logging,2619,834c7993bf99bc7f671d0e23aac7abe67d8e4fa4369107c196da04ca455d8aa8
Planora.ApiGateway/Planora.ApiGateway.csproj,REVIEWED,READ-021 static,1-40,Package graph and route publication declarations,1805,1e8a78e775a5e7a944c31971d861ac4577a757f5efa9c09b1b1b3da00608f859
Planora.ApiGateway/Properties/launchSettings.json,REVIEWED,READ-021 static,1-60,Direct profiles use JWT names different from startup binding,2296,312482dcad7686a7cb7deb9b5925dfd1b09f794be169dcff27ba7b238f5cfe27
Planora.ApiGateway/appsettings.Docker.json,REVIEWED,READ-021 static,1-21,Docker binding and Category REST reference port mismatch,629,45f74aa2a240c60824ec765bd6cee23402c750e6646735f8c2a0265c229ef1bc
Planora.ApiGateway/appsettings.json,REVIEWED,READ-021 static,1-68,Configuration consumers and inactive GeneralRules,1886,0fd87a3b210ce98ebbf6ff9d3881eb8cca92668f9f8227b5e6f3ddcb5fac1b02
Planora.ApiGateway/ocelot.json,REVIEWED,READ-021 static,1-295,23 routes compared with Docker plus Category QoS classifications,10922,c05fa62fdba44772d8052d2c896b0920db64ec4e2d6313497cb0540b24c49c49
```

Отдельная запись для версионной сверки. Байты Dockerfile в исходном индексе соответствуют историческому файлу. В рабочей версии изменён тег runtime с 10.0 на 10.0.15. Оба диапазона прочитаны, автоматическое обновление строки по совпадению текущего хеша здесь неприменимо.

```json
{
  "path": "Planora.ApiGateway/Dockerfile",
  "baseline_commit": "dc6b1781a24d43d967c418de30acda10fcafb8f9",
  "baseline_bytes": 1635,
  "baseline_sha256": "8b84833b03447c74731a3f9be9c17def9f3e0ce2874256298efc16ba1912c81d",
  "baseline_read_lines": "1-40",
  "reviewed_commit": "1b7114ef4ae6bd7abdded7602802a46e1f94c0a8",
  "verification_commit": "e9afc7ed5696e6060910bf635741318f77aedda4",
  "reviewed_bytes": 1638,
  "reviewed_sha256": "6c33777850843c7c9322f115640e58d1fb9ab3a72b0d2c0431a22e03f5a27253",
  "reviewed_lines": "1-40",
  "baseline_matches_worktree": false
}
```

## Итог исправлений

Во всех трёх прямых профилях обнаружены записанные в файл литералы `JWT_SECRET`. Образец Development удовлетворял проверке длины. Удалены все профильные переопределения JWT и устаревшие `applicationUrl`. Сохранены существующий порядок загрузки конфигурации и эффективный порт 5132 при настройках из репозитория. Прямому запуску нужен внешний ключ Auth в `JwtSettings__Secret`. Источник ключа, issuer/audience и переопределение порта описаны в [руководстве по конфигурации](../../../../configuration.md#running-the-gateway-directly).

Gateway передаёт следующему middleware выбранный correlation ID также для пустого заголовка и значений после нормализации. Справочный Docker URL Category указывает на HTTP/1 порт 80. Удалена секция `RateLimiting` с неиспользуемыми флагами и лимитом 100. Два активных окна задаются кодом. Dockerfile копирует корневой `Directory.Build.props` до restore.

Проверки на отдельной копии исходников, SDK 10.0.300, Release, восстановление из локального кэша пакетов:

- До исправлений 35 из 40 выбранных xUnit-тестов прошли. Пять ожидаемых отказов охватили передачу correlation ID (три входа), наличие ключа в профилях и неверный порт Category. После исправлений прошли все 40, включая проверки разделения квот и обеих карт Ocelot. Отдельная сборка проекта Gateway завершилась без предупреждений и ошибок.
- Изолированный процесс вызвал `Gateway.Program.Main` с параметрами профиля Development и отдельным каталогом пользователя. Без ключа проверка конфигурации остановила запуск до открытия порта. Со случайным ключом в переменной процесса Gateway открыл динамический loopback-порт и штатно завершился через `IHostApplicationLifetime`. HTTP-запросов не было.
- Разобраны три профиля и обе карты по 23 маршрута. Сверены пустые значения подписывающего ключа в базовых настройках, порты Kestrel и соответствие URL Category маршруту health и HTTP/1-слушателю. На копии входов Dockerfile перед restore через `dotnet msbuild -getProperty` сверены `TreatWarningsAsErrors`, `WarningsNotAsErrors`, `NuGetAudit` и `NuGetAuditMode` с локальным проектом. Docker-образ не собирался.

Повторная проверка от 9 декабря обнаружила ошибку в коде завершения процесса.
До исправления некорректная конфигурация останавливала запуск с сообщением
Fatal и кодом 0. На тех же входных данных Release-процесс после исправления
завершился с кодом 1. В отдельном процессе зарегистрировали события жизненного
цикла хоста. С некорректным ключом хост не запустился и Main вернул 1. При
корректном ключе хост открыл динамический loopback-порт, получил
`StopApplication()` и Main вернул 0. Сборка прошла без предупреждений и ошибок.
