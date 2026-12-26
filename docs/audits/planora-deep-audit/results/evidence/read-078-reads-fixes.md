# READ-078 · F6–F9 · Чтение списков Todo

24.12.2026 · **PASS_LOCAL** только для перечисленных ниже путей. Источник — [замечания F6–F9](read-078-review.md#read-078-f6--p3--отмена-чтения-превращается-в-успех-без-категории-или-query_failed). Проверка PostgreSQL не выполнялась. Весь READ-078 и пакет T03 здесь не закрываются.

## Границы и состояние

- Рабочее дерево `F:/Projects/Planora`, ветка `main`. База контракта `dc6b1781a24d43d967c418de30acda10fcafb8f9`. При входе HEAD `bf6c572c18f831edbf4362357ee3f950daa16c32`, при итоговом прогоне `91786f0ff6c86912103ea5615831131f5ee0f2a9`. Между этими HEAD у целевых путей нет изменений. При входе они были чисты или отсутствовали. В остальном дереве шла параллельная работа.
- Проверены `git status --short --branch`, `git branch --show-current`, `git rev-parse HEAD`, локальный `git remote -v` без публикации адресов, `git diff --name-only dc6b1781a24d43d967c418de30acda10fcafb8f9 HEAD`, история порядка и фильтров (`40fc8ede`, `6812c072`), §20 протокола и контракт исполнителя. По заданию нет staging, commit, push, изменений настроек или трекеров.
- Сборка использует снимок локальных исходников, включая параллельную работу, а не чистый checkout. Перед итоговым запуском обновлена копия исходников TodoApi и его unit-тестов. Сравнение полных SHA-256 рабочей и собранной копий шести файлов совпало. Ниже первые 12 знаков хешей на диске.

| Путь | SHA-256, начало |
|---|---|
| `Services/TodoApi/Planora.Todo.Application/Features/Todos/Queries/GetUserTodos/GetUserTodosQueryHandler.cs` | `0E67F13E4B30` |
| `Services/TodoApi/Planora.Todo.Application/Features/Todos/Queries/GetPublicTodos/GetPublicTodosQueryHandler.cs` | `72DB1A6378FF` |
| `Services/TodoApi/Planora.Todo.Infrastructure/Persistence/Repositories/TodoRepository.cs` | `E681E7B85C9A` |
| `tests/Planora.UnitTests/Services/TodoApi/Handlers/TodoQueryHandlerTests.cs` | `5E896D59E8AD` |
| `tests/Planora.UnitTests/Services/TodoApi/Handlers/GetUserTodosRevealHiddenTests.cs` | `9E0A5D83E527` |
| `tests/Planora.UnitTests/Services/TodoApi/Infrastructure/ArchivedTodoOrderingTests.cs` | `1BB0BD6CF9B0` |

## Результаты по замечаниям

| ID | Проверенное поведение и граница |
|---|---|
| F6 | В обеих загрузках категорий (зритель и автор) и в публичной ленте `OperationCanceledException` выходит наружу при отменённом токене вызывающего. Тест отменяет токен в момент вызова зависимости и сверяет токен исключения. Отдельно проверены отмена при чтении дружбы и страницы, а также отмена самой зависимости при действующем токене запроса. Для последней сохранены прежние результаты — задача без данных категории или `QUERY_FAILED` для ленты. Обычные ошибки также проверены. |
| F7 | У всех трёх вариантов архивной сортировки последний ключ перед `Skip/Take` — `Id ASC`. Первичный ключ по убыванию — `CompletedAt`, при отсутствии глобальной даты для запроса со зрителем — его `CompletedByViewerAt` при установленной отметке, далее `UpdatedAt` и `CreatedAt`. При равном первичном ключе сохранены `UpdatedAt ?? CreatedAt DESC` и `CreatedAt DESC`. Активные ветви и обычная лента не изменены. |
| F8 | В `GetUserTodos_ShouldPageOwnAndFriendTodos_FilterByViewerCategory_AndEnrichOnce` вместо второй страницы при двух совпадениях и размере 10 читается первая. Мок применяет переданный предикат, считает до среза, выполняет `Skip/Take`. Проверяются аргументы репозитория, исключение постороннего, проекция обеих задач и один запрос категории. Полная, неполная и пустая страницы проверены также на настоящем репозитории в памяти. |
| F9 | Пустая дружба, ошибка `GetFriendshipsAsync` без обращения к репозиторию и ошибка именно `FindPageWithIncludesAsync` разделены. Обе ветви с действующим другом проверяют один вызов страницы и `QUERY_FAILED`. В успешных сценариях реальный предикат исключает доступную скрытую задачу из данных и счётчика для одного друга и всех друзей (1 и 2). После снятия скрытия та же строка доступна, у одного друга уже 2 строки. Проверены `OwnerCompleted`, отсутствие категории и ID аудитории. |

Сверены [правила архива](../../../../API.md#list-filters), [завершение автором и зрителем](../../../../features.md#per-viewer-completion), [INV-AZ-3/4/9](../../../../INVARIANTS.md#authorization--privacy). Политика доступа, режим RevealHidden, API, записи Todo и схема не менялись. В обоих режимах RevealHidden приватная скрытая задача владельца сохраняется, скрытые общие строки в архив не возвращаются.

### Как проверялся порядок

- `ArchivedTodoOrderingTests` задаёт фиксированное UTC-время 2026-10-07 12:00 и GUID с первыми компонентами 1–5. Более позднее завершение у 5, более позднее обновление у 4, более раннее создание у 1. У 2 и 3 равны все даты, 3 вставлена раньше 2. При размере 3 ожидаются страницы `[5,4,2]`, `[3,1]`, `[]`, везде total 5. Проверяется исходная последовательность для `GetPagedWithIncludesAsync` со зрителем и без него и `FindPageWithIncludesAsync` в режиме архива.
- В тесте окна архива личная отметка открытой задачи приходится на 5 октября, закрытие другой задачи автором — на 4 октября при личной отметке 2 октября, завершение своей — на 3 октября. Проверены именно этот порядок, даты DTO, границы окна и передача зрителя с верным режимом для архива и активного списка. Порядок при категориях и RevealHidden проверяется через EF InMemory. Идентификаторы остальных сущностей случайны и не определяют ожидаемый порядок. В двух имеющихся PostgresFact уточнены даты и прямые ожидания порядка.
- Стабильность относится к неизменному набору данных. Вставки и изменения между offset-запросами всё ещё могут смещать страницы. Дубликат или пропуск в живом PostgreSQL не воспроизводился.

## Локальные команды и результаты

Копия исходников и файлов сборки в `%TEMP%/p78r-p92aa51/src`, артефакты только в соседнем `out` (включая `out/obj`). Локальный кэш, без внешних источников, пользовательских настроек подключения, реальных БД и запуска сервисов. В дочернем процессе переменная PostgreSQL отсутствовала. Версии и пороги не переопределялись. SDK 10.0.300, net10.0, EF InMemory 10.0.8, xUnit 2.9.3. Команды для уже подготовленной копии, каждый код выхода проверен отдельно.

```powershell
$root = Join-Path $env:TEMP 'p78r-p92aa51'
Set-Location (Join-Path $root 'src')
$out = Join-Path $root 'out'
$dot = "$env:USERPROFILE/.dotnet/dotnet.exe"
$project = 'tests/Planora.UnitTests/Planora.UnitTests.csproj'
$cache = 'F:/Dev/nuget'
$env:DOTNET_CLI_HOME = $root
$env:DOTNET_ROOT = "$env:USERPROFILE/.dotnet"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = '1'
$env:DOTNET_NOLOGO = '1'
$env:NUGET_CERT_REVOCATION_MODE = 'offline'
$env:PLANORA_TEST_POSTGRES = $null
$target = '(FullyQualifiedName~TodoQueryHandlerTests|FullyQualifiedName~GetUserTodosRevealHiddenTests|FullyQualifiedName~ArchivedTodoOrderingTests)&FullyQualifiedName!~Postgres&TestType!=Integration'
$related = '(FullyQualifiedName~TodoQueryHandlerTests|FullyQualifiedName~GetUserTodosRevealHiddenTests|FullyQualifiedName~ArchivedTodoOrderingTests|FullyQualifiedName~AllFriendsSnapshotHandlersTests.Lists_|FullyQualifiedName~GetCategoryTaskCountsTests|FullyQualifiedName~UserTodoViewPreferenceRepositoryTests|FullyQualifiedName~TodoViewerStateResolverTests|FullyQualifiedName~TodoItemMappingProfileTests|FullyQualifiedName~ViewerCalendarTests|FullyQualifiedName~TodoGrpcClientTests|FullyQualifiedName~FriendshipSnapshotGrpcTests)&FullyQualifiedName!~Postgres&TestType!=Integration'
& $dot --version
& $dot restore $project --source $cache --packages $cache --artifacts-path $out -p:Configuration=Release -m:2 -nr:false -v:q
& $dot build $project -c Release --artifacts-path $out --no-restore -m:3 -nr:false -p:UseSharedCompilation=false -v:q
& $dot test $project -c Release --artifacts-path $out --no-restore -m:3 -nr:false -p:UseSharedCompilation=false -v:minimal --filter $target
& $dot test $project -c Release --artifacts-path $out --no-restore -m:3 -nr:false -p:UseSharedCompilation=false -v:minimal --filter $related --no-build
```

| Этап | Exit | Результат | Время команды |
|---|---:|---|---:|
| SDK и локальный restore | 0 | Кэш доступен, restore завершён | 6,2 с вместе с подготовкой копии |
| Исходная сборка Release | 0 | 0 предупреждений, 0 ошибок | 96,26 с |
| RED, новые проверки на исходном коде, `-v:q` | 1 | 43 прошли, 5 упали, 0 пропущено | 33,86 с |
| RED, уточнение с `--no-build -v:minimal` | 1 | Те же 5 из 48 | 5,10 с |
| GREEN, первый повтор | 0 | 48/48, без пропусков | 33,55 с |
| GREEN, итоговый набор с дополнительной проверкой отмены зависимости | 0 | 49/49, без пропусков | 33,16 с |
| Связанные проверки с включением целевых | 0 | 104/104, без пропусков | 7,59 с |
| Повторная сборка Release | 0 | 0 предупреждений, 0 ошибок | 7,19 с |

RED дал четыре `No exception was thrown` вместо отмены и фактическую первую страницу `[5,4,3]` вместо `[5,4,2]` в запросе со зрителем. F8 и F9 — исправление качества тестов, отдельный сбой продукта по ним не заявлен. Время команд не измеряет задержку API. Временные логи в том же каталоге TEMP. Выполнены self-review и `git diff --check` по целевым путям. Независимый review не проводился.

## Ограничения и передача

- Вне списка разрешённых файлов остались части исходных замечаний по `GetTodosByCategoryQueryHandler.cs` (F6), `GetTodosByCategoryQueryHandlerTests.cs` и `TodoGrpcServiceTests.cs` (F8). Здесь они не исправлялись и не принимались. Чужие параллельные изменения не оценивались.
- PostgreSQL **NOT_VERIFIED**. Новый тест для отдельного запуска владельцем на одноразовом сервере — `ArchivedTodoOrderingTests.Archive_BreaksDateTiesBeforePaging_OnPostgres`. Ещё два уточнённых теста — `CompletedArchive_PagesOnlyMatchingViewerAssignments_OnPostgres` и `GetUserTodos_ShouldPageVisibleCompletedTodosAfterViewerRetention_OnPostgres`. Они скомпилированы и исключены фильтром. EF InMemory не подтверждает перевод SQL, план или поведение split queries на сервере. Полный набор проекта, покрытие и интеграции не запускались.
- UI не менялся, скриншоты неприменимы. Для T15 можно уточнить в описании архива последний ключ `Id ASC`. Миграций и отката данных нет. Для возврата достаточно снять только собственные изменения в указанных файлах с учётом параллельных правок.

## Дополнительная проверка от 24.12.2026

Общий прогон Release SDK 10.0.300 на изолированной PostgreSQL 16.11 прошёл 223/223 без пропусков. В TRX подтверждены ActiveList_MatchesTheSharedGoldenOrder_PageByPage и Archive_BreaksDateTiesBeforePaging_OnPostgres. Сетевой обмен между сервисами в этот набор не входит.
