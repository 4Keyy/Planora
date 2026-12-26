# T04 — локальные HTTP- и gRPC-контракты CategoryApi

## BE-018 · Владелец новой категории · 26 декабря 2026

На `b060a7b4` обработчик создания всегда читал владельца из HTTP-контекста.
С валидным сервисным ключом и явным владельцем без пользовательского входа
вызов возвращал `Internal`. Теперь проверенный адаптер передаёт владельца
через фабрику команды. Публичное поле запроса не выбирает владельца.

[Тест создания](../../../../../tests/Planora.UnitTests/Services/CategoryApi/Infrastructure/CategoryCreationPostgresTests.cs)
использует loopback Kestrel, HTTP/2, штатную проверку ключа, MVC, MediatR
и временную PostgreSQL с миграциями. Проверены HTTP 201 с посторонними
идентификаторами в JSON, отсутствие ключа, пустой, нулевой и некорректный
идентификаторы, успешная запись от сервиса и повторное чтение с проверкой
владельца. Конфликт удостоверенного пользователя и владельца отклонён.
В БД две строки, обе с ожидаемыми владельцами. HTTP-пользователь задан
тестовым principal. Подпись токена, Gateway и CSRF здесь не проверялись.
Сборка Release без предупреждений. До правки тест упал на создании через
gRPC. После правки прошли 74 из 74 проверок Category и связанных сценариев.

## Повторная проверка 15 декабря 2026

Исправлена обработка ошибок до сериализации результата. Фильтр MVC распознаёт
доменный Result, а этот контроллер возвращает Result из Application.Models.
При отказе обращение сериализатора к Value выбрасывало исключение.
Теперь при PUT чужой категории клиент получает 403, отсутствующей или
удалённой — 404. Для успешных ответов проверены value и Location создания.
Отдельно проверены ошибки чтения, записи и отказ хранилища при создании.

В расширенном наборе до правки прошли 4 из 10 контроллерных тестов и
50 из 61 проверки контрактов. После правки — 10 из 10 и 61 из 61.
В матрицу входят 23 HTTP-запроса, 14 RPC и 3 сверки с PostgreSQL.
Запуск из `%TEMP%/planora-t04-httpfix-ba44fe3bffa943b6a7792524b5734351`
командой `./phase.ps1 green` завершился с кодом 0, кластер остановлен.
SHA-256 файла `green/contracts.json` —
`307D7D1604D8176D82F21BF0AD3F1EA796F3B5684178F98CD63730F8F8D2149C`.

## Исходная диагностика 9 декабря 2026

**HTTP — FAIL, gRPC — PASS в проверенном объёме.** Выполнены 19 запросов REST и 14 unary RPC. Из 49 проверок прошли 43. Четыре отклонения относятся к статусу неуспешного PUT, ещё два — к описанной в `docs/API.md` форме успешных GET и POST. Проверки последующих запросов и состояния PostgreSQL завершились.

## HTTP и сохранённое состояние

Прямой маршрут сервиса — `/api/v1/categories`. Чтение по HTTP — список текущего пользователя. Чтение одной категории по ID проверено через gRPC.

| Сценарий | Фактический результат |
| --- | --- |
| Owner создаёт категорию | POST вернул 201 и `Location` на список. Отдельное чтение БД подтвердило владельца, ID из ответа, иконку и порядок. |
| Owner, friend, stranger читают списки | Три GET вернули 200. Owner получил две свои категории в порядке 3, 11. Остальные получили каждый свою единственную категорию. |
| Owner обновляет созданную категорию | PUT вернул 200. ID и иконка совпали с исходными, свежий контекст БД подтвердил новое имя и цвет. |
| Friend и stranger обращаются к категории owner | DELETE для каждого вернул 403. PUT для каждого вернул **500**, ожидаемый статус 403. После этих запросов и анонимных вызовов в БД оставались четыре активные строки, целевая категория сохраняла исходные имя и иконку, outbox был пуст. |
| Anonymous вызывает GET, POST, PUT, DELETE | Все четыре ответа — 401 с challenge `Bearer`. |
| Owner обращается к неизвестному UUID | DELETE вернул 404 и голый `Error` с кодом `CATEGORY_NOT_FOUND`. PUT вернул **500**, ожидаемый статус 404. |
| Owner удаляет созданную категорию | DELETE вернул 204 с пустым телом. Следующий GET вернул 200 и только исходную категорию owner. |
| Owner повторно обращается к удалённой категории | DELETE вернул 404 с `CATEGORY_NOT_FOUND`. PUT вернул **500**, ожидаемый статус 404. |
| Финальная сверка PostgreSQL | Чтение через свежий контекст с `IgnoreQueryFilters()` подтвердило `IsDeleted=true`, заполненный `DeletedAt`, `DeletedBy=owner` и ранее сохранённое имя. Остались три видимые категории. В outbox ровно один `CategoryDeletedIntegrationEvent` с правильными `CategoryId` и `UserId`. |

### Фильтр MVC и диагностика PUT

В тестовом хосте воспроизведена регистрация `options.Filters.Add<ResultToActionResultFilter>()` из Category API. После запуска проверены MVC-дескрипторы всех четырёх действий. Каждый содержит `Planora.BuildingBlocks.Infrastructure.Filters.ResultToActionResultFilter`. Источники регистрации и выбора типа — [Category Program](../../../../../Services/CategoryApi/Planora.Category.Api/Program.cs) и [ResultToActionResultFilter](../../../../../BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Filters/ResultToActionResultFilter.cs).

Успешные GET, POST и PUT вернули `application/json` с полями `value`, `isSuccess`, `isFailure`, `error`. У GET в `value` лежит массив, у POST и PUT — DTO категории. MVC зарегистрировал записываемый тип как `Planora.BuildingBlocks.Application.Models.Result<T>`. Две отдельные сверки с описанием GET и POST в [документации API](../../../../API.md) упали по отсутствующему полю `data`. Требование PUT к полю `value` прошло.

| Неуспешный PUT владельца | Ответ клиенту | Корреляция в журнале Kestrel | Строка в `host.log` |
| --- | --- | --- | --- |
| Неизвестный UUID | 500, `application/json`, `error.code=SYSTEM.UNEXPECTED_EXCEPTION` | `0HNQLG94TFLV0:0000000E` | 522 |
| UUID после soft-delete | 500, `application/json`, `error.code=SYSTEM.UNEXPECTED_EXCEPTION` | `0HNQLG94TFLV0:00000012` | 866 |

В обоих случаях журнал содержит `System.InvalidOperationException: Cannot access value of a failed result`. Обработчик возвращает failure `CATEGORY_NOT_FOUND` (для другого владельца — `FORBIDDEN`), а контроллер передаёт этот результат в `Ok(result)`. Фильтр распознаёт `Planora.BuildingBlocks.Domain.Result<T>`. Для фактического `Application.Models.Result<T>` управление доходит до выходного JSON-форматтера. При чтении свойства `Value` у failure возникает исключение. В обеих трассах присутствуют `JsonPropertyInfo.GetMemberAndWriteJson` и `SystemTextJsonOutputFormatter.WriteResponseBodyAsync`. Глобальный обработчик возвращает 500 с полями `success`, `error`, `meta`. Тот же тип исключения зафиксирован у двух PUT чужого владельца. [Контроллер](../../../../../Services/CategoryApi/Planora.Category.Api/Controllers/CategoriesController.cs) · [Обработчик](../../../../../Services/CategoryApi/Planora.Category.Application/Features/Categories/Commands/UpdateCategory/UpdateCategoryCommandHandler.cs) · [Свойство Value](../../../../../BuildingBlocks/Planora.BuildingBlocks.Application/Models/Result.cs).

## gRPC по HTTP/2

Сгенерированный `CategoryServiceClient` обращался к `MapGrpcService<CategoryGrpcService>()`. Журнал Kestrel содержит 14 завершённых запросов HTTP/2 с `application/grpc`. Сверялись финальные gRPC-статусы клиента. Для успешного чтения по ID сверены ID, владелец, имя, описание, цвет и иконка.

| Вызов | Число | Результат |
| --- | ---: | --- |
| GetUserCategories для owner, friend и stranger | 3 | OK. Состав и порядок ID совпали с ожидаемыми. `TotalCount` — 2, 1, 1. |
| GetCategoryById для owner | 1 | OK, возвращена созданная и обновлённая категория. |
| GetCategoryById в другом пользовательском scope и для неизвестного UUID | 2 | NotFound в обоих случаях. |
| GetUserCategories и GetCategoryById без обязательного user ID | 2 | Unauthenticated при действительном сервисном ключе. |
| GetCategoryById с некорректным форматом category ID | 1 | InvalidArgument. |
| GetUserCategories без сервисной идентичности | 1 | Unauthenticated от штатного серверного перехватчика. |
| UpdateCategory, DeleteCategory с сервисным ключом | 2 | PermissionDenied для обоих отключённых RPC. |
| GetCategoryById и GetUserCategories после удаления | 2 | NotFound по ID. Список owner вернул OK и единственную оставшуюся категорию. |

## Авторизация и границы

- В REST использованы штатные `AddJwtAuthenticationForConsumer`, `UseAuthentication`, `UseAuthorization`, `[Authorize]` и `CurrentUserContext`. Три локально подписанных HS256 JWT имели отдельные `sub`, одинаковый claim `role=User` и числовой `iat`. Идентификаторы фикстур оканчиваются на 001 (owner), 002 (friend), 003 (stranger). Issuer — `urn:planora:t04:fixture`, audience — `urn:planora:t04:category`, `nbf=now−1s`, `exp=now+10min`, штатный допуск времени — 30 с. Ключ подписи создан на время процесса. Для anonymous заголовок Authorization отсутствовал.
- Реальный callback проверки security stamp выполнил 15 обращений к строгому макету Redis. Для трёх известных пользователей макет возвращал отсутствие stamp. Имена friend и stranger задают контекст фикстур. В Category нет проверки отношений через Auth. Все REST-запросы на запись отправлены с согласованной тестовой парой cookie `XSRF-TOKEN` и заголовка `X-CSRF-Token`. В хосте работал штатный `UseCsrfProtection`.
- Штатные `ServiceKeyClientInterceptor` и `ServiceKeyServerInterceptor` использовали временный общий ключ в `x-service-key`. В RPC отсутствовал JWT пользователя. Scope чтения задавался полем protobuf `user_id`. В одной проверке отсутствия сервисной идентичности клиент отправил обычный запрос без ключа.
- Запуск охватывает прямой сервис на loopback, MVC, MediatR, штатный репозиторий и unit of work, EF Core/Npgsql и отдельный PostgreSQL. Внешние Gateway, TLS, выдача JWT через Auth, живой Redis, граф дружбы, брокер и доставка outbox не входили в этот прогон. BE-018, валидный gRPC Create, инъекция сбоя транзакции и проверка отмены относятся к отдельным проверкам.

## Воспроизводимость

Снимок исходников получен из общего checkout `F:\Projects\Planora` при HEAD `e99f849131212d1b868322b5c024d0d1b34903b5`. К моменту сверки HEAD был `2582a09a95898a89845c0792141ebbed4ac307ce`. Контрольные суммы всех 212 скопированных файлов Category, BuildingBlocks и GrpcContracts совпали с рабочим деревом при сверке. SHA-256 `CategoryGrpcService.cs` — `56FB0E1D6B09A780223578EDA09B0C6A33C1B878326C49D53F12E5D3F5ADD7C2`.

Scratch — `%TEMP%\planora-t04-contracts-5b4e33b51934404eac28ed157461bb25`. Среда — Windows, .NET SDK 10.0.300, Release, Kestrel HTTP/1.1 на порту 60727 и HTTP/2 cleartext на 60728. PostgreSQL 16.11 инициализирован в новом `pgdata` с SCRAM на порту 59658, база `t04`. Перед созданием схемы хост сверил каталог данных, версию сервера и имя БД. Прогон с инициализацией и остановкой занял 141 с, с 02:22:20 до 02:24:41 МСК. Оба HTTP-listener и порт PostgreSQL закрыты, `pg_ctl status` подтвердил остановку.

| Команда из scratch | Результат |
| --- | --- |
| `dotnet restore src/LocalContracts/LocalContracts.csproj --source F:/Dev/nuget --packages F:/Dev/nuget -p:NuGetAudit=false -m:1` | Exit 0. Восстановление из локального кеша. |
| `dotnet build src/LocalContracts/LocalContracts.csproj --no-restore -c Release -o build -m:1` | Финальная сборка — exit 0, 0 ошибок, 0 предупреждений. |
| `python -B ./run.py` | Создан новый кластер, исполнен `dotnet build/LocalContracts.dll`. Код матрицы — 2 из-за шести расхождений. Остановка PostgreSQL — exit 0. Скрипт предназначен для свежего каталога данных. |

В scratch сохранены исходник хоста и `run.py`, поимённые результаты в `contracts.json`, сведения о процессе в `run.json`, `host.log` и `source-manifest.json`. SHA-256 `contracts.json` — `64FD91296B52B6585B5AF2FA8B9977DE7CFFDC22659E80EDA2557E647A721EC2`.
