# READ-076 · Исправления и регрессии Category API

15.12.2026 · PASS_LOCAL · [Исходный разбор](read-076-review.md). Проверены CONT076001, CONT076003, CONT076004 и CONT076005. CONT076002 (Swagger) исключён из этого этапа.

## Что изменилось

| ID | Проверенный контракт | Доказательство |
| --- | --- | --- |
| CONT076001 | При создании только пропущенное поле и JSON null дают `#000000`. Явная пустая строка теперь даёт 400 и `VALIDATION.INVALID_INPUT` с указанием Color до обращений к репозиторию и UoW. | CreateCategoryCommandValidator.cs:16–18, CategoryPipelineTests.cs:28–107. До правки контроллер вернул 500, валидация пропустила пустую строку. На том же JSON после правки middleware вернул 400. |
| CONT076003 | Один живой ID доступен его владельцу и не находится у другого пользователя с одноимённой категорией. При отсутствии явного owner запрос использует текущего пользователя. | CategoryReadIsolationTests.cs:19–39 проверяет реальный CategoryRepository, EF InMemory и пустой ChangeTracker после чтения. CategoryPipelineTests.cs:130–147 проверяет DTO и точные аргументы единственного вызова, включая токен. |
| CONT076004 | Claims читает сервис, полученный из scope по интерфейсу persistence после AddCategoryInfrastructure. | CategoryReadIsolationTests.cs:41–105. Проверены NameIdentifier/Email и sub/email, роль, отсутствие контекста и неверный GUID обоих типов. Подменён только источник HTTP-контекста. |
| CONT076005 | Валидное обновление своей категории доходит до SaveChangesAsync. При исключении возвращается UPDATE_FAILED без подробностей хранилища и без доступного DTO. | CategoryPipelineTests.cs:109–128. По одному вызову Update и Save с передачей токена в Save. Чтение Value у неуспешного Result выбрасывает InvalidOperationException согласно контракту приложения. |

Для CONT076001 выбран отказ при явно пустом значении. Домен `Category.Create` уже отвергал его в ValidateColor, а `CreateCategoryCommandHandler` подставляет default только через `??`. Правило теперь передаёт все значения кроме null в существующий `CategoryColors.IsValid`. Пробел и `#12345G` остаются невалидны. Для `#007BFF` и `#aBC123` проверено точное сохранение цвета в сущности и DTO. На PUT пустой цвет по-прежнему оставляет прежние цвет и иконку при смене имени. Для остальных трёх ID добавлено покрытие существующего поведения без изменения обработчиков и DI.

Вне текущего владения осталась правка `docs/API.md:719` для T15. В описании нужны шесть шестнадцатеричных цифр после `#`, при POST пропуск или null дают default, пустая строка не допускается.

## Снимок и воспроизведение

- Checkout `F:\Projects\Planora`. Исторический baseline READ-076 — `dc6b1781a24d43d967c418de30acda10fcafb8f9`. Начало этого этапа — `af4d892314b47cc5fcc7be650d0c53caec245efb` с незавершёнными правками других участников. При сверке HEAD — `50116dec21aaffa54bd8b2dbc5d3129a7136838a`. RED снят на рабочей копии до правки валидатора.
- Изолированный стенд `C:\Users\fkeyy\AppData\Local\Temp\planora-read076-category-119c09e32d` сохранён. PowerShell 7.6.9, пользовательский .NET SDK 10.0.300, net10.0, Release. Скопированы исходники Category, BuildingBlocks, GrpcContracts, тесты Category и Shared, global.json и обе Directory props. После GREEN 227 файлов совпали с checkout побайтно, включая оба чужих тестовых файла. В копии тестового csproj исключены ссылки на остальные сервисы и Gateway. Файл проекта в checkout не менялся.
- Последовательные запуски, `DOTNET_PROCESSOR_COUNT=2`, `-m:2`, отдельные obj в копии, общая для этой копии папка out. Локальный источник NuGet, без сетевого аудита. Первая сборка стенда выявила отсутствие Shared/FakeServerCallContext.cs (CS0234). В копию добавлена штатная фикстура. На первом варианте тестов 15 из 16 прошли, упала проверка пустого цвета. Затем добавлена проверка статуса и тела ответа. Ниже RED и GREEN с одинаковыми 17 тестовыми случаями.

Команды из каталога `$root/src`, где `$root` — указанный каталог стенда, `$dot` — путь к dotnet.exe SDK 10. Для тестов использовались значения фильтра и имени из таблицы.

```powershell
$project = 'tests/Planora.UnitTests/Planora.UnitTests.csproj'
& $dot restore $project --configfile "$root/offline.config" --source F:/Dev/nuget --packages F:/Dev/nuget -p:NuGetAudit=false -m:2 -p:OutDir="$root/out/" -v:q
& $dot build $project --no-restore -c Release -m:2 -p:OutDir="$root/out/" -p:UseSharedCompilation=false -v:minimal
& $dot test $project --no-build --no-restore -c Release -m:2 -p:OutDir="$root/out/" --filter $filter --logger "trx;LogFileName=$name.trx" --results-directory "$root/results" -- RunConfiguration.MaxCpuCount=1
```

| Этап | Имя или лог | Exit | Результат |
| --- | --- | ---: | --- |
| Restore | restore.log | 0 | Из локального кеша |
| Сборка RED | contract-red-build.log | 0 | 0 предупреждений, 0 ошибок, 13,59 с |
| RED, оба новых класса | results/contract-red.trx | 1 | 15 прошли, 2 упали, 0 пропущено, 1 с. Expected 400 / Actual 500 и отсутствие ValidationException для пустой строки |
| Сборка GREEN | green-build.log | 0 | 0 предупреждений, 0 ошибок, 40,57 с |
| GREEN, оба новых класса | results/green.trx | 0 | 17/17, 0 пропущено, 4 с |
| Все классы CategoryApi | results/category.trx | 0 | 67/67, включая 17 новых случаев, 0 пропущено, 3 с |

Фильтр новых классов — `FullyQualifiedName~CategoryPipelineTests|FullyQualifiedName~CategoryReadIsolationTests`. Для всей области — `FullyQualifiedName~Services.CategoryApi`. Продолжительность тестов указана по выводу VSTest. Общий backend и frontend не запускались. `git diff --check` по валидатору прошёл. Git сообщил о нормализации CRLF при будущей записи в индекс. Новые файлы проверены отдельно.

## Изменённые файлы и границы

- `Services/CategoryApi/Planora.Category.Application/Features/Categories/Commands/CreateCategory/CreateCategoryCommandValidator.cs` — единственная производственная правка, +2/−3.
- `tests/Planora.UnitTests/Services/CategoryApi/Handlers/CategoryPipelineTests.cs` — 11 новых случаев.
- `tests/Planora.UnitTests/Services/CategoryApi/Infrastructure/CategoryReadIsolationTests.cs` — 6 новых случаев.
- `docs/audits/planora-deep-audit/results/evidence/read-076-category-fixes.md` — этот отчёт.

HTTP-контракт проверен в памяти через System.Text.Json с Web options, прямой вызов CategoriesController, зарегистрированные MediatR, FluentValidation, AutoMapper и EnhancedGlobalExceptionHandlerMiddleware. На RED проверен статус результата контроллера, на GREEN — статус и JSON middleware. Полный HTTP host, model binding MVC, Gateway, аутентификация, PostgreSQL, SQL-трансляция и откат реальной транзакции не проверялись. Новые тесты используют синтетические идентификаторы, EF InMemory и моки. Внешних вызовов к сервисам, изменений схемы, общих настроек или индекса Git не было.
