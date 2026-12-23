# CONT076002 · Идентификаторы схем OpenAPI

24.12.2026 · P3 · [READ-076, находка CONT076002](read-076-review.md) · рабочее дерево на `6c3057f82d84a58c79992f9bda2ed30da9e6b412`.

## Причина и исправление

**CONFIRMED**. До правки две пары разных CLR-типов получили одинаковые ID в одном `SchemaRepository`. При регистрации второго типа Swashbuckle выбрасывал `InvalidOperationException` с сообщением `The same schemaId is already used`. Для `A_B` и `A__B` совпал суффикс `.A_B`, для `Item` и `Item_` совпал `.Item`. В шести проверенных документах реальных сервисов таких конфликтов до исправления не обнаружено.

В `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Configuration/PlanoraSwaggerExtensions.cs` метод `SanitizeSchemaId` сохраняет символы `_` в CLR-имени. Прежняя регулярная замена склеивала их с разделителями, затем `TrimEnd('_')` удалял их на конце. Теперь завершающая группа недопустимых символов, например `]]`, сразу заменяется пустой строкой. Внутренние разделители по-прежнему дают один `_`, вложенность `+` по-прежнему даёт точку.

## Воспроизведение и регрессия

- **RED**. Исходный генератор и уже начатые тесты в рабочем дереве. Из 15 случаев прошли 9, упали 4 проверки строк и 2 проверки регистрации типов.
- В `tests/Planora.UnitTests/Services/Infrastructure/PlanoraSwaggerSchemaIdTests.cs` обе пары проходят через зарегистрированный `ISchemaGenerator` в прямом и обратном порядке. Проверяются точные ID и обе записи в новом репозитории для каждого порядка. Отдельно проверяются обычные имена, вложенность, generic и граница между буквальным подчёркиванием и разделителем аргумента.
- `SwaggerV1_AssignsDistinctComponentIdsPerService` для каждой сборки API подключает её MVC-контроллеры в изолированном контейнере с `AddPlanoraSwaggerGen`. Тест получает `v1` через `ISwaggerProvider`, проверяет непустые пути, уникальность ID для разных типов и совпадение ID с ключами `components.schemas`.
- **GREEN**. Release-сборка и 23/23 целевых случая прошли, пропусков нет. Из них 22 относятся к `PlanoraSwaggerSchemaIdTests`, один проверяет регистрацию документа и Bearer в Auth.

## Совместимость публичных ссылок

Отдельная локальная проверка выгрузила OpenAPI 3.0 из тех же сборок контроллеров до и после изменения. Для каждого сервиса побайтно совпали JSON документа и таблица соответствия CLR FullName → schema ID. Проверка JSON отклоняла повторные ключи, сверяла допустимые символы ID, соответствие типов компонентам и наличие цели каждого `#/components/schemas/…`. Проверены в том числе шесть закрытых `PagedResult<T>`.

| Сервис | Пути | Схемы | Вхождения `$ref` на схемы | Без цели |
| --- | ---: | ---: | ---: | ---: |
| Auth | 35 | 39 | 167 | 0 |
| Category | 2 | 4 | 51 | 0 |
| Collaboration | 2 | 6 | 56 | 0 |
| Messaging | 2 | 5 | 31 | 0 |
| Realtime | 7 | 11 | 18 | 0 |
| Todo | 11 | 14 | 200 | 0 |
| **Сумма по документам** | **59** | **79** | **523** | **0** |

## Условия и ограничения

- SDK 10.0.300 из `$env:USERPROFILE/.dotnet/dotnet.exe`, net10.0, Swashbuckle 6.9.0. Изолированная копия исходников в `%TEMP%\planora-076002-6fb090a2\src`, отдельный соседний `out` для `OutDir`. Восстановление зависимостей 29 проектов из кэша с пустым локальным источником, `--disable-parallel` и `-p:NuGetAudit=false`. Сборки последовательные, все `obj` в копии.
- Команда в копии при заданных путях `$dotnet` и `$out` приведена ниже. Для RED фильтр содержал только первый класс. Локальные материалы в каталоге прогона включают `red/tests.trx`, `green/tests.trx`, `Probe.cs`, `verify.py`, `before/` и `after/`. При отдельной компиляции вспомогательного `Probe.cs` через Roslyn возникли два предупреждения CS1701 о System.Runtime 8/10. Обе выгрузки выполнены на .NET 10. В сборке проекта этих предупреждений нет.

```powershell
$filter = 'FullyQualifiedName~PlanoraSwaggerSchemaIdTests|FullyQualifiedName~AuthApiConfigurationTests.AddSwaggerDocumentation_ShouldRegisterOpenApiDocumentAndBearerSecurity'
& $dotnet test tests/Planora.UnitTests/Planora.UnitTests.csproj --no-restore -c Release -m:1 `
    -p:BuildInParallel=false -p:UseSharedCompilation=false "-p:OutDir=$out/" -p:NuGetAudit=false --filter $filter
```

- При сверке 979 входных файлов с копией отличался только посторонний `TodosControllerTests.cs`, вне фильтра. Оба целевых файла C# и исходники API совпали.
- Проверены документы MVC с общей регистрацией Swagger. Полный запуск `Program`, CI `swagger tofile`, Spectral, сравнение с ранее опубликованными артефактами и полный набор тестов не выполнялись.
- Исправлены две подтверждённые коллизии. Универсальная уникальность для произвольных CLR-имён не гарантируется. Например, прежнее преобразование `Outer+Inner` в `Outer.Inner` сохранено ради совместимости. Коллизии в моделях текущих документов отслеживает тест по каждому сервису.
