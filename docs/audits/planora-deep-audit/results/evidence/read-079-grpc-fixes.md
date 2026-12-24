# READ-078 F5, F10 и READ-079 F1, F2 · Todo gRPC и проверки

24.12.2026 · `F:/Projects/Planora` · `main` · Codex. Основание — [READ-078](read-078-review.md) и [READ-079](read-079-review.md). Локальное исправление четырёх пунктов. Проверка SQL остаётся владельцу.

## Что изменилось и чем подтверждено

| Пункт | Результат | Проверка |
| --- | --- | --- |
| READ-078-F5 | PASS на границе RPC → MediatR | В `TodoGrpcService.cs:135,164,269` методы GetUserTodos, GetTodosByCategory и DeleteTodo передают `context.CancellationToken`. В `TodoGrpcServiceTests.cs:52,120,211` проверяется ровно одна отправка с конкретным токеном каждого вызова. На исходном коде все три проверки показывали 0 совпадений. |
| READ-078-F5 · удаление | PASS до сохранения при отмене чтения | `DeleteTodo_CancelledDuringRead_DoesNotStageEventsOrSave` передаёт команду из мока MediatR реальному DeleteTodoCommandHandler. Репозиторий отменяет вызов при чтении и проверяет полученный токен. Раньше вызов завершался без исключения. Теперь OperationCanceledException содержит исходный токен, IsDeleted остаётся false, outbox и SaveChangesAsync не вызваны. |
| READ-078-F10 | PASS на EF InMemory | Старая проверка после первого сигнала при принудительном ожидании ExecuteTask в TEMP получила 10.01.2026 12:00 UTC вместо null. Это управляемое воспроизведение допустимого порядка событий. В `AllFriendsSnapshotBackfillTests.cs:150–180` второй запрос сигнализирует о начале и ждёт отдельного ответа. До разрешения ответа снимок пуст. После ExecuteTask дата равна Created, вызовов ровно два. Лимит ожидания 5 с сохранён. В finally ожидающий ответ отменяется, служба останавливается даже при ошибке проверки. |
| READ-079-F1 | PASS для обхода в памяти, PostgreSQL NOT RUN | В `TodoActiveListPostgresTests.cs:167–192,396–403` число страниц берётся из эталона. Для 34 записей проверяются размеры 6, 6, 6, 6, 6, 4 и пустая седьмая. TotalCount равен 34 для полной выдачи и каждой страницы, включая пустую. Сверяются обе полные последовательности. Для запросов чтения добавлена общая отмена через минуту. Число итераций ограничено независимо от ответа. |
| READ-079-F2 | PASS | `FakeServerCallContext` сохраняет RequestHeaders и ResponseTrailers на экземпляре, копирует коллекцию ResponseHeaders в момент записи и явно отклоняет CreatePropagationToken через NotSupportedException. Три проверки в `FakeServerCallContextTests.cs` покрывают повторное чтение, независимые вызовы и отмену, очистку исходной коллекции после записи и неподдерживаемую операцию. Ранее коллекции терялись, запись игнорировалась и метод возвращал null. |

### Контроль пагинации без сервера

Только в копии TEMP в конец того же файла добавлялся класс `TodoActiveListPagingTests` без IClassFixture. В него дословно переносился проверяемый блок от полного чтения до последнего утверждения и загрузчик GoldenOrder. Локальная функция PageAsync использовала срезы по заголовкам из `tests/fixtures/active-list-order.json`. Для отрицательных случаев требовались ошибка утверждения и точная последовательность номеров страниц. Ограничитель прерывал ошибочный обход исключением другого типа.

| Ответ | До | После |
| --- | --- | --- |
| 34 записи по эталону | Пропущена проверка за концом списка | Запросы 1–7, порядок совпал |
| Пустая шестая после 30 записей | Попытка запроса 7, сработал ограничитель | Отказ на 6, без запроса 7 |
| Неверный total на второй | Принят | Отказ на 2 |
| Лишняя запись на седьмой | Страница не запрошена | Отказ на 7 |

Временные проверки исключены из итоговой сборки. Никакая PostgreSQL-фикстура не создавалась.

## Стенд и ход проверки

База аудита `dc6b1781a24d43d967c418de30acda10fcafb8f9`. При входе HEAD `bf6c572c18f831edbf4362357ee3f950daa16c32`, при финальной сборке и проверке `91786f0ff6c86912103ea5615831131f5ee0f2a9`. Ветка двигалась параллельно. По пяти исходным путям diff между этими ревизиями пуст, при входе они были чистыми. Финальный запуск использовал обновлённую копию рабочего дерева, включая уже имевшиеся чужие правки в зависимостях. Их не редактировал. Своего коммита нет.

Стенд `%TEMP%/p79-8a318dd`, cwd сборки `src` внутри стенда. Скопированы исходники .NET, проекты и protobuf из Services, BuildingBlocks, GrpcContracts и tests/Planora.UnitTests, связанный CorrelationIdMiddleware, общие props, global.json, Planora.sln и один JSON эталона. Изолированные CLI home, TEMP, TMP, кэши HTTP и scratch. Пакеты и единственный источник — локальный кэш. SDK 10.0.300, net10.0, VSTest 18.6.0 x64. Версии и пороги не менялись. Фиксированный seed не задавался, идентификаторы генерируются тестами, порядок задан эталоном.

```powershell
# Из src в копии TEMP, $root — корень стенда
$dot = "$env:USERPROFILE/.dotnet/dotnet.exe"
$project = "tests/Planora.UnitTests/Planora.UnitTests.csproj"
$out = "$root/src/out"
$dll = "$out/bin/Planora.UnitTests/release/Planora.UnitTests.dll"
$cache = "F:/Dev/nuget"
& $dot --version
& $dot restore $project --artifacts-path $out --source $cache --packages $cache -p:Configuration=Release -m:1 -nr:false -v:q
& $dot build $project --artifacts-path $out --no-restore -c Release -m:1 -nr:false -p:UseSharedCompilation=false -v:q
# Для каждого запуска подставлялись соответствующие $stage и $filter
& $dot test $dll --filter $filter --logger 'console;verbosity=minimal' --logger "trx;LogFileName=$stage.trx" --results-directory "$root/results"
```

Фильтры собраны через `FullyQualifiedName~` с объединением через `|`. Целевой набор — TodoGrpcServiceTests, FakeServerCallContextTests и AllFriendsSnapshotBackfillTests. Расширенный добавляет CategoryGrpcServiceTests, MessagingGrpcServiceTests, RealtimeGrpcServiceTests, RealtimeGrpcServiceLoadTests, AllFriendsSnapshotHandlersTests, TodoGrpcClientTests и FriendshipSnapshotGrpcTests. Повтор отдельно по `HostedService_StartsBackfillAndRetriesAfterAuthRecovers`.

| Этап | Exit | Результат | Время команды, с |
| --- | --- | --- | --- |
| restore | 0 | из локального кэша | 3,92 |
| redAll · build / test | 0 / 1 | 14 прошли, 12 упали из 26 | 25,32 / 4,21 |
| greenProbes · build / test | 0 / 0 | 26/26, из них 4 временных сценария страниц | 18,52 / 4,17 |
| final · build / test | 0 / 0 | 0 предупреждений и ошибок, 22/22 | 35,96 / 5,61 |
| related · test | 0 | 123/123, включая целевые 22, без пропусков | 6,12 |
| retry1, retry2, retry3 | 0 каждый | 1/1 в каждом процессе | 3,62 / 3,64 / 3,51 |

В redAll падения распределились как 4 по F5, 1 по F10, 4 по F1 и 3 по F2. Для проверки записи заголовков в красной версии уже было объявлено свойство без заполнения. Первый черновой запуск удаления дал NullReferenceException из-за ненастроенного списка подзадач. После явного ответа пустым списком на старом сервисе redAll показал именно отсутствие отмены. Промежуточное состояние повтора в redAll проверялось после принудительного завершения службы, в greenProbes и финале — при удержанном втором ответе. Логи и TRX находятся в стенде, соответственно в корне и `results/`.

## Область и ограничения

SHA-256 каждого из шести файлов совпал с итоговой копией. Проверены собственный diff, новый тест и `git diff --check` по изменённым отслеживаемым путям (exit 0). Исходный CRLF в TodoGrpcService.cs сохранён, Git предупреждает о будущей нормализации.

- `Services/TodoApi/Planora.Todo.Api/Grpc/TodoGrpcService.cs`
- `tests/Planora.UnitTests/Services/TodoApi/Grpc/TodoGrpcServiceTests.cs`
- `tests/Planora.UnitTests/Services/TodoApi/Infrastructure/AllFriendsSnapshotBackfillTests.cs`
- `tests/Planora.UnitTests/Shared/FakeServerCallContext.cs`
- `tests/Planora.UnitTests/Shared/FakeServerCallContextTests.cs` (новый)
- `tests/Planora.UnitTests/BuildingBlocks/Retention/Postgres/TodoActiveListPostgresTests.cs`

Единственный документ — этот отчёт. Контракты protobuf, статусы ошибок, права доступа, сортировка продукта, схема и UI не менялись. Миграции и визуальные проверки неприменимы. Возврат ограничен собственными фрагментами этих файлов, новым тестом и отчётом после сверки параллельных изменений.

Внешние сервисы, реальная БД, контейнеры, сетевой gRPC и полная CI-матрица не запускались. Отмена проверена на границе передачи и при чтении до записи. Она не откатывает уже завершённую транзакцию. Таймер передаёт кооперативную отмену провайдеру. Реальное исполнение `TodoActiveListPostgresTests.ActiveList_MatchesTheSharedGoldenOrder_PageByPage` и поведение провайдера остаются непроверенными. Индекс Git, настройки и трекеры не менялись исполнителем, commit и push не выполнялись.

## Дополнительная проверка от 24.12.2026

Общий прогон Release SDK 10.0.300 на изолированной PostgreSQL 16.11 прошёл 223/223 без пропусков. В TRX подтверждены ActiveList_MatchesTheSharedGoldenOrder_PageByPage и Archive_BreaksDateTiesBeforePaging_OnPostgres. Сетевой обмен между сервисами в этот набор не входит.
