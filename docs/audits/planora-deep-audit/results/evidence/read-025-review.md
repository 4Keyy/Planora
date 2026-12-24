# READ-025 · AuthApi, REST, gRPC и первые DTO

24.12.2026 · `F:\Projects\Planora` · main · Построчно прочитаны 25/25 файлов с маскированием значений в №15–17. В B 2338 строк, в H 2338, в W 2338. Выделено 4 P2 и 4 P3. Приоритеты относятся к влиянию на пользовательские сценарии и достоверность проверок.

## Снимок и границы чтения

[Состав пакета](../../evidence/continuation-batches.json#L373) задан строками 373–405, пути идут в 377–401. Порядок сохранён. Каждый путь ровно один раз найден в [индексе](../../02_FILE_AUDIT_INDEX.csv#L216). Номера записей указаны отдельно, без переноса статуса на соседние файлы. Для индекса подготовлен `%TEMP%/planora-read-025.json` с полями `path`, `lines` и `note`. Значения lines включают все строки Git B от 1 до N.

- B — `dc6b1781a24d43d967c418de30acda10fcafb8f9`. Использованы исходные Git blob, размеры и SHA-256 индекса.
- H — единая контрольная точка `91786f0ff6c86912103ea5615831131f5ee0f2a9`. Сравнение привязано к этой ревизии HEAD.
- W — файлы на диске при контрольной сверке. В таблице приведены их байты и SHA-256 до нормализации. Ссылки по номерам файлов и строкам в анализе относятся к W, если явно не указана иная версия. Сокращённые пути Auth даны от Services/AuthApi/. Имена обработчиков относятся к Planora.Auth.Application/Features, тестов Auth — к tests/Planora.UnitTests/Services/AuthApi. Профиль — frontend/src/app/(app)/profile/page.tsx.

| № | CSV | Путь | B | H | W | Байт W | SHA-256 W |
|---:|---:|---|---:|---:|---:|---:|---|
| 1 | 216 | `Services/AuthApi/Planora.Auth.Api/Configuration/JwtConfiguration.cs` | 1–104 | 1–104 | 1–104 | 4675 | `ec4a769b9468a5036e1b8f4ee40462acf6314b6209b5434c3ecaaa191130ef40` |
| 2 | 217 | `Services/AuthApi/Planora.Auth.Api/Configuration/SwaggerConfiguration.cs` | 1–38 | 1–38 | 1–38 | 1554 | `af15daf72a187e5476bd5d303a46656d860620776ff5cd6e7d59662e54836018` |
| 3 | 218 | `Services/AuthApi/Planora.Auth.Api/Controllers/AnalyticsController.cs` | 1–79 | 1–79 | 1–79 | 2614 | `40d1363f18be4d2b2762a4cd16e33f70c3d0de1e521d7893f777cf94bc9b05e0` |
| 4 | 219 | `Services/AuthApi/Planora.Auth.Api/Controllers/AuthenticationController.cs` | 1–366 | 1–366 | 1–366 | 15823 | `050160d416421968f124a7a216d4edc94ce96ae037cc1d59a978e36859877214` |
| 5 | 220 | `Services/AuthApi/Planora.Auth.Api/Controllers/ClientErrorsController.cs` | 1–70 | 1–70 | 1–70 | 2842 | `a36cf7995bdb26ed31b38dfacfdcb3add9c11038ddbcd9d7bfaee5405fc4597b` |
| 6 | 221 | `Services/AuthApi/Planora.Auth.Api/Controllers/FriendshipsController.cs` | 1–218 | 1–218 | 1–218 | 9479 | `978ec63c607ebcf22d10422d197e12b9c8f2f335094b7c9fb160365c50fcdca8` |
| 7 | 222 | `Services/AuthApi/Planora.Auth.Api/Controllers/UsersController.cs` | 1–380 | 1–380 | 1–380 | 13792 | `473e07b8da0493d0228714c9de91efb9194aecd6b345d443ef2ca45d1183cbd6` |
| 8 | 223 | `Services/AuthApi/Planora.Auth.Api/Dockerfile` | 1–45 | 1–45 | 1–45 | 2067 | `25ea9df2b2c0b713f704b6fc516547aa6a6927317fc1ad9e587ca5198d7e934f` |
| 9 | 224 | `Services/AuthApi/Planora.Auth.Api/Filters/RequireEmailVerifiedFilter.cs` | 1–35 | 1–35 | 1–35 | 1078 | `d269cbdba7bd13150767ad9a04c7e7a486912be89b30fc8a3e9846f1a29ab005` |
| 10 | 225 | `Services/AuthApi/Planora.Auth.Api/Filters/TokenBlacklistFilter.cs` | 1–95 | 1–95 | 1–95 | 3681 | `9ecb2cae909c4152a046b3ec55db7cea3a35a606c3b5263e5eb3f99449fedab7` |
| 11 | 226 | `Services/AuthApi/Planora.Auth.Api/GlobalUsings.cs` | 1–40 | 1–40 | 1–40 | 1326 | `30a9d216787e7567feda88599e503c07ded583005344408c0d35a5327c07c1c5` |
| 12 | 227 | `Services/AuthApi/Planora.Auth.Api/Grpc/AuthGrpcService.cs` | 1–213 | 1–213 | 1–213 | 8935 | `783444006eb5b03c1e54b3f67291d6d1756bca4b79ff14389ab9f1edae07f7cb` |
| 13 | 228 | `Services/AuthApi/Planora.Auth.Api/Planora.Auth.Api.csproj` | 1–42 | 1–42 | 1–42 | 2231 | `ad3fc895d5d69cdeb6703d44ee3799713db60f8a242b7220ca7e148c383f629b` |
| 14 | 229 | `Services/AuthApi/Planora.Auth.Api/Program.cs` | 1–276 | 1–276 | 1–276 | 12924 | `15f4a5cdf50fc49b53b3ee3cc0b237edee05860d5f639d6fe557d346916608b2` |
| 15 | 230 | `Services/AuthApi/Planora.Auth.Api/Properties/launchSettings.json` | 1–63 | 1–63 | 1–63 | 2447 | `d476cacf622434d94fb262d3c4caf6cf9054e9985171c1bd66918191552d698d` |
| 16 | 231 | `Services/AuthApi/Planora.Auth.Api/appsettings.Docker.json` | 1–58 | 1–58 | 1–58 | 1572 | `cd283c2f25ee08c13abf72a312924c8834154acac6ac46509397e54324e3115c` |
| 17 | 232 | `Services/AuthApi/Planora.Auth.Api/appsettings.json` | 1–62 | 1–62 | 1–62 | 1955 | `91e35a8be8992e905ee011431d7282d0402439ccf8bd95a63b5c75197ea11154` |
| 18 | 233 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/ChangePasswordDto.cs` | 1–11 | 1–11 | 1–11 | 325 | `fe943629eb5bbc42019e972b404f8a3c13a0048d8286796fd1ca6051abadca04` |
| 19 | 234 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/LoginHistoryDto.cs` | 1–17 | 1–17 | 1–17 | 437 | `6a7f4f6fbb34a69621cda05fdfc0d6f7b1dd4d0fa74e6e4474fdd7b0ff5b7731` |
| 20 | 235 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/LoginHistoryPagedDto.cs` | 1–23 | 1–23 | 1–23 | 634 | `4e53515f2d9329bc6e0ec42b1273941375a39215153b74defa451159583aa4d6` |
| 21 | 236 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/RefreshTokenDetailDto.cs` | 1–29 | 1–29 | 1–29 | 750 | `96c4e6ffbadbe638410b18d86d366908f89be480670dbf06b48d4ad8727f253b` |
| 22 | 237 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/RefreshTokenDto.cs` | 1–19 | 1–19 | 1–19 | 478 | `65164152f73560c01d7a71cd615956c2314c505cd1add58a0a9211575607a800` |
| 23 | 238 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/SessionDto.cs` | 1–23 | 1–23 | 1–23 | 616 | `35ca693520eba0c970b65880a2e3cd9c8d454d8b603615260ca3141e8c40e0a1` |
| 24 | 239 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/TokenDto.cs` | 1–15 | 1–15 | 1–15 | 401 | `35bb014280991dd6129564412b3f1bbbf3a3d9536b64f35f4777e13addb30f3f` |
| 25 | 240 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/TokenValidationDto.cs` | 1–17 | 1–17 | 1–17 | 412 | `fde2ef057df7b2495dc833d8a8741ab3aef75a2fa45b849e1fe582f5f3f854bb` |

### Точные участки изменений

- B → H. №8:1 в 443acfbb сменился runtime aspnet:10.0 на aspnet:10.0.15. В №14:152 в d9c98b8c общий DatabaseStartup.EnsureReadyAsync заменён специализированным Planora.Auth.Infrastructure.Persistence.AuthDatabaseStartup.EnsureReadyAsync. Других содержательных различий в пакете нет. Выводы ниже относятся к существующему поведению, происхождение из этих двух замен не установлено.
- H → W. В №9, 11, 16–25 на диске CRLF во всех строках, в Git LF. Для тех же 12 путей CSV совпадает с базой в CRLF, для остальных 13 — непосредственно с B. После учёта окончаний строк H и W совпадают по всему пакету.

## Выводы

P2 — существенная ошибка сценария либо риск ложного результата основной проверки. P3 — более узкие условия, недостаточное доказательство, диагностика или документация. Там, где приведена возможная последовательность событий, её частота в работающей системе не измерялась.

### READ-025-F1 · P2 · Временная ошибка обновления может завершить сеанс

RefreshTokenCommandHandler.cs:39,131–135 возвращает InternalServer с кодом REFRESH_ERROR при исключении, в том числе при сбое чтения до изменения сессии. №4:158–170 удаляет cookie при любом неуспехе обработчика и для этого кода отдаёт 401. frontend/src/store/auth.ts:321–340 и frontend/src/lib/api.ts:405–419 не сохраняют локальную авторизацию при таком ответе. После восстановления сервиса пользователю может понадобиться повторный вход. Если запросы перекрылись, существенен порядок применения ответов браузером. Саму гонку в браузере не воспроизводили.

Это унаследованная семантика docs/API.md:335–340. AuthLifecycleHandlerTests:438 и AuthenticationControllerTests:343 проверяют отдельные уровни. При согласовании изменения разделить временный сбой и окончательный отказ. На моках проверить оба исхода до изменения состояния и запоздалый ответ при параллельном обновлении, без автоматического повтора операции.

### READ-025-F2 · P2 · Два устройства в одной сети могут выглядеть текущими одновременно

№23:15 и №7:299–329. MappingProfile.cs:31–37 берёт CreatedByIp. GetUserSessionsQueryHandler.cs:36–44 сравнивает каждый IpAddress с currentIp. Два браузера с одним внешним адресом получают два IsCurrent. После смены сети совпадений может не остаться. Профиль:1747–1797 меняет метку и убирает действие завершения для каждой такой строки.

UserQueryHandlerTests:115–160 задаёт разные адреса. Проверить две записи на одном адресе и смену сети с тем же сеансом, затем видимость кнопок. Для однозначной метки нужен устойчивый идентификатор текущего сеанса либо явное состояние неопределённости.

### READ-025-F3 · P2 · Подсказка обещает сохранить текущий сеанс при завершении всех

Профиль:1685–1700 показывает «End all other signed-in sessions.» и упоминает другие сеансы в aria-label. Текст кнопки «Revoke all». Вызов:981–987 уходит в №7:331–345. RevokeAllSessionsCommandHandler.cs:60 → Planora.Auth.Infrastructure/Persistence/AuthUnitOfWork.cs:192–212 → Planora.Auth.Domain/Entities/User.cs:213–216 завершает все активные записи, включая текущую. Это соответствует docs/API.md:427. Точный момент смены экрана из этого не следует.

UserSecurityHandlerTests:336–366 проверяет серверный сценарий. Согласовать описание и подтверждение с охватом операции. В UI-тесте проверить видимый и доступный тексты и состояние после ответа при двух сеансах.

### READ-025-F4 · P3 · Проекция входа теряет адрес аватара и расходится с объявленным типом

LoginCommandHandler.cs:226–235 заполняет ProfilePictureUrl, №4:88–89,128–138 вручную собирает ответ без него. frontend/src/app/auth/login/page.tsx:117–129 читает это необязательное поле. Повторное чтение /me в security-initializer.tsx:74–93 может восстановить фото, постоянная потеря не доказана. Также для входа и обновления (№4:144–146,194–202) объявленные типы LoginResponse.cs:9–11 и №24:5–13 шире отправляемой формы. Внутренние поля в JSON не требуются. Фактический результат генерации OpenAPI не снимался.

AuthenticationControllerTests:76–218 дополнить сравнением публичной формы с образцом, где задан аватар. Описать отдельные внешние DTO, сохранить существующие исключения из ответа и сверить с frontend/src/types/auth.ts:1–28.

### READ-025-F5 · P2 · Отказ чтения пользователя выглядит как отсутствие записи

GetUserQueryHandler.cs:30–35,44,50–54 различает отсутствие пользователя и GET_USER_ERROR. №7:91–107 возвращает 404 для обоих, №12:55–79 аналогично отдаёт NotFound. При сбое потребитель получает ложное сообщение об отсутствии записи. Обратная потеря различия в №7:41–52, где любой неуспех GetCurrentUserQueryHandler.cs:32–53 становится 500. Действия уже сформировали HTTP-ответ с Error, фильтр преобразования Result эту классификацию не исправляет.

Сопоставлены UsersControllerTests:77, UserQueryHandlerTests:28 и AuthGrpcServiceTests:113–144. Нужна парная проверка отсутствующей записи и внутреннего сбоя через каждый транспорт с согласованным отображением категории ошибки.

### READ-025-F6 · P3 · gRPC сообщает активный статус независимо от статуса пользователя

№12:68–76 при успешном чтении задаёт IsActive = true, хотя UserDetailDto.cs:17 содержит Status, а Planora.Auth.Domain/Entities/User.cs:19,52,77,109,375–377 допускает разные состояния. Поле определено в GrpcContracts/Protos/auth.proto:38–43. AuthGrpcServiceTests:113–134 ожидает константу без различения состояний. Реальный вызывающий GetUserInfoAsync в продукте не найден. Подтвердить смысл поля с потребителем и проверить две разные записи, прежде чем менять семантику.

### READ-025-F7 · P3 · Отмена теряется между транспортом и обработчиком

В №12:30,61,93,119,138,153,200 семь вызовов Send не передают context.CancellationToken. На строке 172 он передан. После прекращения ожидания клиентом работа может продолжиться. В №6:161–178,198–214 общий catch также включает OperationCanceledException и формирует обычный пустой или отрицательный результат. Получение такого ответа отключённым клиентом не утверждается.

Для обычной ошибки предусмотрен запасной результат (docs/API.md:573). В дополнение к FriendshipsControllerTests:94–128 и AuthGrpcServiceTests:32–224 проверить отдельно отменённый контекст, токен в mediator и обычное исключение, сохранив предусмотренное поведение при сбое.

### READ-025-F8 · P3 · Сбой пакетного чтения профилей и аватаров выглядит как пустая выборка

GetUserProfilesByIdsQueryHandler.cs:28–45 и GetUserAvatarsByIdsQueryHandler.cs:28–43 возвращают GET_PROFILES_ERROR и GET_AVATARS_ERROR. №12:81–133 наполняет ответ только при успехе и в остальных случаях возвращает пустой ответ. Клиенту он неотличим от допустимого пропуска отсутствующих записей (GrpcContracts/Protos/auth.proto:65–67).

Services/TodoApi/Planora.Todo.Infrastructure/Services/UserProfileGrpcService.cs:37–63 и Services/CollaborationApi/Planora.Collaboration.Infrastructure/Grpc/UserGrpcService.cs:33–63 имеют обработку ошибок RPC. При таком ответе она не сработает. Прямых тестов обоих методов не найдено. Различить сбой и пустую выборку в диагностике и транспортном контракте, проверить частичную выдачу, отсутствие всех записей и сбой, сохранив возможность показать основной экран.

## Наблюдения по каждому файлу

**1. `Planora.Auth.Api/Configuration/JwtConfiguration.cs`** · Регистрация JwtBearer с отдельным JSON-ответом 401 проверена как extension, путь запуска другой. 12–49 привязка опций и общих констант, 51–90 события и запись ответа, 92–104 две политики. AuthApiConfigurationTests:138–203 вызывает extension напрямую. В №14:37 фактическая регистрация идёт через Infrastructure/DependencyInjection.cs:22–28,105–117,182–219. Переносить все ожидания изолированного теста на хост нельзя.

**2. `Planora.Auth.Api/Configuration/SwaggerConfiguration.cs`** · Обёртка Swagger сохраняет разные версии пути и метаданных документа. 5–18 текст, 19–29 AddPlanoraSwaggerGen, 31–38 UsePlanoraSwagger. Вызовы №14:68–69,234–237. AuthApiConfigurationTests:27–69 проверяет документ и окружения. Формы конкретных success DTO этим не доказаны.

**3. `Planora.Auth.Api/Controllers/AnalyticsController.cs`** · Приём аналитики проверяет имя и размер объекта в байтах UTF-8, успешный ответ означает принятие события. 6–25 зависимости, 27–56 разрешённые имена и JSON-объект до 4096 байт, 58–79 UTC, пользователь и событие. frontend/src/lib/analytics.ts:98. AnalyticsControllerTests:15,43 проверяет допустимый запрос и три вида отказа. Синхронный вызов логгера до 202, гарантий доставки в хранилище контроллер не даёт.

**4. `Planora.Auth.Api/Controllers/AuthenticationController.cs`** · Контроллер входа и восстановления проецирует DTO вручную, временный сбой refresh завершает сеанс. 11–40 DI и параметры ответа. 42–139 регистрация и вход, 141–203 восстановление, 205–285 выход и проверка, 287–366 запрос письма, служебный GET и замена пароля. CancellationToken передан MediatR. Состояние cookie меняется по ответам, параллельность запросов не проверена в браузере. AuthenticationControllerTests:29–218,232–362,381–500 и frontend/src/app/auth/login/page.tsx:117–129. См. F1, F4.

**5. `Planora.Auth.Api/Controllers/ClientErrorsController.cs`** · ClientErrors принимает ограниченный отчёт и отделяет ошибку формы от принятой записи журнала. 15–29 маршрут и DI, 31–59 ValidateAsync с отменой и warning в scope, 61–70 сгенерированные Regex для переносов и управляющих символов. frontend/src/lib/client-errors.ts:20. ClientErrorsControllerTests:31–120 проверяет текст, отказ до записи и границы. 202 не подтверждает сохранение внешним приёмником.

**6. `Planora.Auth.Api/Controllers/FriendshipsController.cs`** · Приглашения используют команды, списки — запросы. Два вспомогательных чтения обрабатывают отмену как пустой результат. 14–39 контекст запроса, 40–114 обе формы отправки, принятие, отказ и удаление. 116–143 страницы и направление запросов. 145–218 ID и пара пользователей. Для accept/reject применяется ResultToActionResultFilter, остальные ответы различаются по docs/API.md:545–577. FriendshipsControllerTests:27–128. См. F7.

**7. `Planora.Auth.Api/Controllers/UsersController.cs`** · Профиль, аватары, сессии и история отображают неодинаковые ошибки обработчиков в общие HTTP-статусы. 24–89 текущий пользователь и multipart, 91–156 административный поиск и изменение профиля, 158–233 смена данных и проверка почты, 235–297 настройки профиля, 299–380 сессии, история и статистика. Вызовы profile/page.tsx:616,654,819–885,967–995. UsersControllerTests:36–163 проверяет ответы через подставной mediator. См. F2, F3, F5.

**8. `Planora.Auth.Api/Dockerfile`** · Образ AuthApi обновил runtime, но стадии восстановления и публикации сохранились. 1–19 базовые образы, централизованные версии и проекты, 21–34 сборка и перенос публикации, 36–45 curl, рабочая учётная запись, /health на 80 и точка входа. Проба зависит от настроенного порта, см. №16:50–57 и docs/configuration.md:206. Контейнер не запускался.

**9. `Planora.Auth.Api/Filters/RequireEmailVerifiedFilter.cs`** · Фильтр подтверждения почты имеет изолированные тесты, в глобальном списке MVC не найден. 5–30 формирует отдельный 403 для вошедшего пользователя без требуемого признака, 32–35 вызывает next в остальных случаях. AuthApiFilterTests:23. №14:93–98 перечисляет другие фильтры. Это характеристика применимости теста, без вывода об ошибке маршрута.

**10. `Planora.Auth.Api/Filters/TokenBlacklistFilter.cs`** · Глобальный MVC-фильтр обращается к двум сервисам и формирует 401 либо продолжает обработку. 8–22 DI, 24–58 асинхронные вызовы, 60–85 сравнение времён и обработка исключения, 87–95 чтение заголовка. Сопоставлены №14:96, READ-026 №20–21 и AuthApiFilterTests:61. Здесь оценена форма ответа и передачи ошибок, без проверки механизмов защиты.

**11. `Planora.Auth.Api/GlobalUsings.cs`** · Глобальные импорты делают команды, MVC и логирование доступными внутри проекта API. 1–18 DTO и слои, 19–30 MediatR, MVC и телеметрия, 31–40 Serilog и Encoding для №3:52. Потребители №3–7,14. Исполняемого состояния нет, сборка не проводилась.

**12. `Planora.Auth.Api/Grpc/AuthGrpcService.cs`** · Восемь gRPC-методов связывают protobuf с MediatR, семь не передают отмену вызова. 16–53 конструктор и проверка, 55–79 сведения о пользователе, 81–133 пакетные данные, 135–164 завершение сеанса и ID друзей, 166–191 снимок дружбы с UTC, 193–213 проверка пары. GrpcContracts/Protos/auth.proto:11–19,34–67,79–106 и AuthGrpcServiceTests:32–224. См. F5–F8.

**13. `Planora.Auth.Api/Planora.Auth.Api.csproj`** · Web-проект net10.0 подключает общий транспорт, контракты и инфраструктуру. 1–10 свойства SDK, 12–30 PackageReference, 32–42 ProjectReference. Версии централизованы в Directory.Packages.props:18,29,32,102–103. №8:8–19 копирует проекты для restore. Исполняемых ветвей и конкурентного состояния нет.

**14. `Planora.Auth.Api/Program.cs`** · Точка входа перешла на специализированную подготовку схемы Auth и сохранила пять попыток запуска. 1–100 DI, Swagger, CORS и MVC. 102–175 PostgreSQL, Redis и миграции с отменой и задержками. 176–228 обработка исключений, сжатие и статические аватары. 229–276 подключение middleware, REST, gRPC, health и завершение. AuthDatabaseStartup.cs:6–11 передаёт baseline в VersionedDatabaseStartup. Тесты VersionedDatabaseStartupPostgresTests:295 и AuthSessionPostgresTests:47 вызывают подготовку напрямую. Сбой Redis при ожидании логируется, готовность хоста этим не доказана.

**15. `Planora.Auth.Api/Properties/launchSettings.json`** · Три профиля запуска задают окружения и разные адреса, фактические слушатели зависят от Kestrel. 1–23 Development, 24–42 Staging, 43–63 Production. Сопоставлены только имена параметров подключения и структура профилей с №14:25,118–133, №17:36–47 и docs/configuration.md:39,238–258. Профиль не доказывает адрес запущенного процесса.

**16. `Planora.Auth.Api/appsettings.Docker.json`** · Контейнерная конфигурация задаёт HTTP на 80 и отдельные настройки интеграций. 1–14 журнал и схема подключений, 15–33 сроки и сервисы, 34–49 клиент и доставка, 50–58 Kestrel. №8:42–43 и №14:74,118–133. Итоговое наложение Compose и окружения не выполнялось. Проверены ключи, структура и несекретные параметры.

**17. `Planora.Auth.Api/appsettings.json`** · Базовая конфигурация разделяет HTTP и HTTP/2 и задаёт локальный адрес интерфейса. 1–13 журнал и раздел БД, 14–35 сроки, инфраструктура и Serilog, 36–47 слушатели 5030/5031, 48–62 CORS, Frontend, Email. №14:25,74,118,131, READ-026 №25. Назначение значений подтверждено только для отслеживаемых файлов. Реальные переопределения не проверялись.

**18. `Planora.Auth.Application/Common/DTOs/ChangePasswordDto.cs`** · ChangePasswordDto содержит три строки, HTTP принимает отдельную команду. 1–11 текущий, новый и подтверждённый ввод с пустыми значениями по умолчанию. Прямой вызов DTO в Auth не найден. №7:158–173 принимает ChangePasswordCommand. UsersControllerTests:108,163 проверяет путь команды. Сам record не выполняет валидацию.

**19. `Planora.Auth.Application/Common/DTOs/LoginHistoryDto.cs`** · Краткая история входит в детали пользователя и сводку настроек, сохраняет nullable-причину отказа. 1–17 ID, адрес, клиент, результат, дата и причина. GetUserQueryHandler:44, GetUserSecurityQueryHandler:62, MappingProfile:24 и UserQueryHandlerTests:28–33. Заполнение зависит от чтения истории, не от самой записи DTO.

**20. `Planora.Auth.Application/Common/DTOs/LoginHistoryPagedDto.cs`** · Строка страницы истории расширяет краткую запись местом, устройством и браузером. 1–15 базовые поля, 17–23 расширение. №7:347–361, GetLoginHistoryQueryHandler:43–56, MappingProfile:26–30 и frontend/src/types/auth.ts:88–99. LoginHistoryPaginationTests:32 и профиль:1828. Пустые дополнительные строки не подтверждают определение устройства.

**21. `Planora.Auth.Application/Common/DTOs/RefreshTokenDetailDto.cs`** · Подробная проекция сеанса содержит время и состояние, используется в сводке пользователя. 1–13 идентификация и время, 15–29 флаги и необязательные сведения о завершении. MappingProfile:22, GetUserSecurityQueryHandler:61, UserSecurityDto:19 и №7:235–247. UsersControllerTests:36 проверяет ответ с готовым объектом. Конкретные данные сеансов не читались.

**22. `Planora.Auth.Application/Common/DTOs/RefreshTokenDto.cs`** · Краткая проекция RefreshTokenDto отличается от SessionDto и ответа обновления. 1–19 поля и два признака состояния. Найдена карта MappingProfile:20. №7:299–311 отдаёт SessionDto, №4:196–202 — другую проекцию. Непосредственный сетевой потребитель этой краткой формы не найден.

**23. `Planora.Auth.Application/Common/DTOs/SessionDto.cs`** · SessionDto питает список устройств, текущая сессия определяется через совпадение IP. 1–15 идентификатор, подписи и текущая строка, 17–23 даты. GetUserSessionsQueryHandler:36–44 и MappingProfile:31–37. UserQueryHandlerTests:115–160 использует разные адреса. В profile/page.tsx:1747–1797 метка влияет на кнопку. См. F2.

**24. `Planora.Auth.Application/Common/DTOs/TokenDto.cs`** · TokenDto передаёт внутренний результат обновления, в HTTP отправляется подмножество полей. 1–15 данные, срок, тип и режим сохранения. RefreshTokenCommandHandler:120–129 и №4:175–202. AuthenticationControllerTests:176–218 проверяет фактическую проекцию. Срок относится к обновлению по docs/API.md:331–340. См. F4.

**25. `Planora.Auth.Application/Common/DTOs/TokenValidationDto.cs`** · TokenValidationDto допускает отсутствие сведений о пользователе и ролях, REST и gRPC проецируют его по-разному. 1–17 результат, необязательные поля и сообщение. №4:249–271, №12:27–53, ValidateTokenQueryHandler:75, frontend/src/types/auth.ts:29–36. AuthenticationControllerTests:381–436 и AuthGrpcServiceTests:32–86 различают отрицательное значение и сбой обработчика.

## Проверки и ограничения

Сверены 25 уникальных путей, размеры и хеши, порядок ревизий, строки через git show, история и фрагменты git diff -U0. Прочитаны текущие тексты и прежние варианты заменённых строк. Вне таблицы точечно сопоставлены вызовы, тесты и документация. Диапазон 1–N не распространяется на внешние зависимости. Результат ограничен одной контрольной точкой. Индекс и трекеры не изменялись.

В №15–17 построчно рассмотрены структура и имена настроек, потенциально чувствительные значения скрыты до вывода и не оценивались. Диапазон относится к чтению строк в этом виде. Внешние конфигурации и реальные данные не читались. Сверены docs/INVARIANTS.md:47,55,141,233,273,283, docs/API.md:85,209,268,306,331–340,425–429,524–534,545–577, docs/configuration.md:39,206,238–258 и целевая платформа global.json:3, Directory.Build.props:3. Область ограничена функциональными контрактами и обработкой ошибок.

Проводилась только статическая инженерная проверка. Сборки, тестовые наборы, браузер, Compose, SMTP, сетевые вызовы и живые сервисы не запускались. Описания проверок отражают их код, без утверждения о прохождении. Предложенные регрессии не внесены в продукт.
