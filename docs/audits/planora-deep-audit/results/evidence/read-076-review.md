# READ-076 · Тесты Category, Collaboration и общей инфраструктуры

15.12.2026 · `F:\Projects\Planora` · **25/25 файлов прочитаны полностью**. Статически подтверждены ошибка обработки пустого цвета, коллизия идентификаторов схем и три пробела в тестах Category. Проверки исполнения **NOT_VERIFIED**. Исправлений кода в этом проходе нет.

## Границы и история

`evidence/continuation-batches.json:1870–1901` задаёт область tests и статус `pending`. В `02_FILE_AUDIT_INDEX.csv` все 25 строк имеют статус `NEEDS_DEEP_REVIEW`. У 24 путей была только инвентаризация. У №10 ранее отмечены строки 198–239 исторического файла (CSV:1469). Диапазоны ниже полные и включают обе границы. Индекс и трекер не обновлялись.

- B — baseline `dc6b1781a24d43d967c418de30acda10fcafb8f9`, 4 261 строка. Диапазоны в передаваемом JSON относятся к B.
- H — HEAD в начале `a6b59b54c0c96c31a338d6be8aa996fd2bf41319`, при повторной сверке `6ebebf8ae5f1c629bcc71608f306addef3f4dd35`, при проверке записанных файлов `af4d892314b47cc5fcc7be650d0c53caec245efb`. Во всех трёх снимках 4 609 строк. По всем 25 путям между этими коммитами нет изменений.
- W — рабочие файлы во время чтения, 4 641 строка. Найдено 158 атрибутов Fact и 13 Theory. Это счётчик исходного текста, не число выполненных случаев. При повторной сверке совпали все 25 хешей W.
- Просмотрены полные файлы W и обе разницы с удалёнными и добавленными строками. B → H затронула 7 файлов (+361/−13), H → W затронула 3 (+73/−41), B → W затронула 8 (+434/−54). В 17 файлах текст совпал после нормализации CRLF. У №8 меняются только окончания строк. Для 23 записей CSV хеш совпал с байтами Git blob B, для №1 и №8 он совпал после преобразования LF в CRLF.

| № | B → H | H → W |
| --- | --- | --- |
| 1 | +58, `3354fd45` · коды ошибок и тело HTTP-ответа | без изменений |
| 3 | +13/−4, `16065f69` · передача токена gRPC, проверка лога | без изменений |
| 4 | без изменений | +17/−3 · событие FirstCategoryCreated содержит только CategoryId в объекте данных |
| 7 | +26, `f9765924` · цвет и icon после JSON и замены route ID | без изменений |
| 10 | +133/−3, `d53d4e81` и `1c0d82fc` · текущий доступ, удаление, payload и StageAsync | +30/−7 · IBranchTimeline, отложенная запись событий и отказ после удаления ветки |
| 11 | +7/−4, `dd06caa9` · идентификатор подзадачи вместо заголовка | +26/−31 · делегирование добавления и удаления timeline |
| 16 | +3/−2, `2e8fc53d` · изолированный loopback в тесте регистрации Auth | без изменений |
| 17 | +121, `05dab9c6` · приоритет настроек Messaging и изоляция процесса | без изменений |

## Подтверждённые находки

Локальные ID для передачи родителю. Номера тестов раскрыты в таблице ниже. Ссылки на строки относятся к W. Возможные проверки приведены для следующего этапа.

### CONT076001 · P2 · CONFIRMED static · Пустой цвет при создании категории приводит к 500

Для авторизованного владельца с непустым GUID достаточно передать в POST категории `{"name":"Work","color":""}`. В `Services/CategoryApi/Planora.Category.Api/Controllers/CategoriesController.cs:42–49` заменяется только UserId. Валидаторы и поведение MediatR зарегистрированы в `Planora.Category.Application/DependencyInjection.cs:20–25`. В каталоге `Planora.Category.Application/Features/Categories/Commands/CreateCategory/` правило `CreateCategoryCommandValidator.cs:16–19` пропускает пустую строку, а `CreateCategoryCommandHandler.cs:37–47,66–70` подставляет цвет по умолчанию только при null. В `Planora.Category.Domain/Entities/Category.cs:30–33,131–137` пустая строка вызывает ArgumentException до AddAsync. Catch возвращает CREATE_FAILED. В текущем контроллере строки 82–89 явно задают статус 500. Фильтр `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Filters/ResultToActionResultFilter.cs:19–28,53–55` конвертирует Result, здесь ответ уже содержит Error.

В результате клиент может получить сообщение о внутренней ошибке без попытки записи. Разрыв между валидатором и доменом был уже в B. В H добавилось явное сопоставление кода в контроллере. №2:59–64 проверяет отказ домена, №4:38–46 проверяет null, №8:9–40 проверяет корректный цвет и blue, №1:128–138 подменяет уже готовый отказ. На их стыке пустая строка не проверяется. Дополнительно `docs/API.md:719` допускает шесть буквенно-цифровых знаков, хотя `Planora.Category.Domain/Enums/CategoryColors.cs:25–29` и №2:143–155 требуют hex.

Предлагаемая регрессия для T04/T13 — провести отсутствующее поле, null, пустую строку, пробел, `#12345G` и валидный hex через JSON, настоящий валидатор и обработчик. Сохранить default для пропуска/null. Для пустой строки согласовать 400 до записи либо явную нормализацию в default. Уточнить описание hex в T15. Реальный HTTP-запрос не выполнялся.

### CONT076002 · P3 · CONFIRMED static · Разные имена типов дают один schema ID

№20:5–12,101–122 обещает уникальность, но сравнивает только два разных аргумента generic и проверяет одиночные подчёркивания. В `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Configuration/PlanoraSwaggerExtensions.cs:120,132–137,152–174` используется FullName. Выражение `[^A-Za-z0-9.]+` заменяет последовательность подчёркиваний одним, затем TrimEnd удаляет конечные подчёркивания. Например, `Example.A_B` и `Example.A__B` дают `Example.A_B`, а `Example.Item` и `Example.Item_` дают `Example.Item`. Оба случая возможны для корректных CLR-имён. Код и тест присутствуют в B и W.

Доказана коллизия функции. Наличие такой пары среди одновременно публикуемых моделей Planora и сбой генерации спецификации **NOT_VERIFIED**. Для T01/T13 добавить пару реальных тестовых типов и проверку уникальности в каждом документе. При выборе способа разрешения коллизий сохранить существующие публичные ссылки на схемы.

### CONT076003 · P2 · CONFIRMED test gap · Чтение категории по ID не проверяется с чужим владельцем на уровне репозитория

№23:23–32,42–45 создаёт активную чужую запись, но для GetByIdAndUserIdAsync проверяет только свою активную и свою удалённую. Если убрать только сравнение UserId из `Services/CategoryApi/Planora.Category.Infrastructure/Persistence/Repositories/CategoryRepository.cs:132–136`, оба результата останутся прежними. №3:99–106 проверяет owner при передаче запроса в mock MediatR. №5:35–61 проверяет успех с явным owner и отсутствие по случайному ID. Для текущего пользователя mock возвращает null, как и несовпавший вызов loose mock. Точные аргументы этого вызова не проверяются.

В текущем репозитории фильтр есть, а `GetCategoryByIdQueryHandler.cs:28–42` использует его. Обход доступа не обнаружен. В T04 добавить проверку одного живого ID с правильным и чужим владельцем, успешный lookup без явного userId и проверку фактической пары ID. Отдельный контроль в Todo-клиенте не проверяет сам запрос Category. Пробел существовал в B.

### CONT076004 · P3 · CONFIRMED test gap · Тесты claims Category создают другой класс

№15:4,57–106 создаёт `Planora.Category.Infrastructure.Services.CurrentUserService`. Регистрация из `Services/CategoryApi/Planora.Category.Infrastructure/DependencyInjection.cs:1–2,45–47` и проверка дескриптора №16:55,266 указывают на `Planora.BuildingBlocks.Infrastructure.Persistence.CurrentUserService`. Оба реализуют интерфейс persistence, но только локальная реализация в тесте дополнительно предоставляет IP и UserAgent. Регрессия извлечения sub или email внутри зарегистрированного класса не сломает ни эти проверки, ни сверку типа дескриптора. Различие есть в B и W.

Для T04/T13 получить сервис по интерфейсу из scope после регистрации Category и повторить стандартные, JWT и отсутствующие claims. Обработчики команд отдельно используют ICurrentUserContext. Из несовпадения типов не следует ошибка авторизации в них.

### CONT076005 · P3 · CONFIRMED test gap · Тест отказа сохранения при update до сохранения не доходит

№7:124–139,145–146 в Handle_ShouldReturnUpdateFailedWhenDomainOrPersistenceFails передаёт только DisplayOrder = −1. `Services/CategoryApi/Planora.Category.Domain/Entities/Category.cs:72–77` выбрасывает исключение до Update и SaveChangesAsync. В fixture сохранение всегда успешно. Кроме того, `UpdateCategoryCommandValidator.cs:26–30` отсекает отрицательное значение до обработчика на обычном пути. В №1:140–156 уже готовая ошибка подменяется на уровне MediatR. Следовательно, вынос Save за пределы catch в `UpdateCategoryCommandHandler.cs:58–73` эти случаи не обнаружат. В B разрыв тот же, новые проверки icon его не затрагивают.

В T04 разделить доменную ошибку и исключение SaveChangesAsync на валидной команде своей категории. Проверить один вызов сохранения, UPDATE_FAILED без подробностей исключения и отсутствие успешного DTO. Фактический откат проверять отдельно на реляционном провайдере.

## Существующие контракты и смежные доказательства

- №1:105–107 и №4:134–149 согласуются с `docs/API.md:725–731`. Даже для ошибки сохранения DELETE_FAILED существующий ответ DELETE — 400. Эта ветка уже была в B. Она отличается от QUERY_FAILED, CREATE_FAILED и UPDATE_FAILED. Изменение публичного контракта не предлагается. Вопрос атомарности BE-001 отдельно рассмотрен в `results/T04.md` и `CategoryDbContext.cs:48–85`.
- №3:137–162 не закрывает BE-018. В `CategoryGrpcService.cs:102–121` ID передаётся команде, но обработчик создания читает контекст. HTTP намеренно очищает присланный ID. Успех mock без реального контекста не доказывает успех service-only RPC. Передача CancellationToken в Send теперь видна, отмена до сохранения отдельно не проверялась. №7:64–88 для BE-019 сопоставлен с ранее записанным `results/evidence/t03-t04-postgres-20261209.md`. №4:48–53 соответствует сокращению состава события в BE-039.
- №9:172–183 ограничивается обычным текстом. Срез в `Services/CollaborationApi/Planora.Collaboration.Domain/Entities/Comment.cs:123–134` может оставить одиночную половину UTF-16 пары после 298 символов ASCII, если за парой есть продолжение. Это BE-024. Сохранение и чтение такого значения здесь не проверялись.
- №10:113–119 проверяет количество и подстроки, но в `tests/Planora.UnitTests/Services/CollaborationApi/Infrastructure/CommentMutationOutboxPostgresTests.cs:384–393` есть дополнительные проверки множества адресатов, отсутствия автора и типа события для каждого получателя. №10:72–85 и №11:121–160 соотносятся с `BranchDeletionPostgresTests.cs:24–125` и `SubtaskActivityIdentityPostgresTests.cs:40–43,110–145,216` в том же каталоге. Это отдельные сценарии удаления, повтора и гонки. Наличие кода тестов не означает выполненный прогон.
- №14:23–76 и №19:92–108,148–169 сверены с `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Persistence/OutboxRepository.cs:39–50`. Терминальное состояние исключено. №21–22 сверены с `Extensions/ServiceCollectionExtensions.cs:161–221,264–286` той же сборки. Ключи Redis включают scope, а тесты вычисления имени и in-memory лимита сами по себе не устанавливают поведение при сетевом отказе.

## Полнота чтения

В таблице указаны точные пути от корня checkout. B, H и W — включительные диапазоны. Для каждого файла приведено основание вывода и границы проверки.

| № | Файл | B | H | W | Наблюдения |
| --- | --- | --- | --- | --- | --- |
| 1 | `tests/Planora.UnitTests/Services/CategoryApi/Controllers/CategoriesControllerTests.cs` | 1–146 | 1–204 | 1–204 | HTTP Category. Вызовы контроллера с подменой MediatR проверяют сброс присланного owner ID, ID из route, CreatedAtAction, 204 и ошибки. Не проходят авторизацию, привязку JSON и MVC-фильтр. |
| 2 | `tests/Planora.UnitTests/Services/CategoryApi/Domain/CategoryDomainTests.cs` | 1–157 | 1–157 | 1–157 | Category. Создание, владелец, имена и hex, отдельные методы обновления, архив, удаление и событие, равенство value objects. В 73–83 общий Update перезаписывает отдельные изменения до сверки. Пустой цвет отвергается доменом. |
| 3 | `tests/Planora.UnitTests/Services/CategoryApi/Grpc/CategoryGrpcServiceTests.cs` | 1–198 | 1–207 | 1–207 | gRPC. Парсинг GUID, коды RPC, DTO, лог без имени, запрет update/delete до Send. Токен проверен для list/get/create без его отмены. Подмена Send обходит обработчик создания и проверку service key. |
| 4 | `tests/Planora.UnitTests/Services/CategoryApi/Handlers/CreateDeleteCategoryCommandHandlerTests.cs` | 1–179 | 1–179 | 1–193 | Create/Delete. Контекст задаёт владельца, null даёт #000000. Для Count=1 проверены ID и состав данных события. Покрыты ошибки домена, добавления и сохранения, отсутствие и чужой владелец, soft delete. Моки не проверяют атомарность outbox. |
| 5 | `tests/Planora.UnitTests/Services/CategoryApi/Handlers/GetCategoryByIdQueryHandlerTests.cs` | 1–92 | 1–92 | 1–92 | Чтение по ID. Нет контекста — отказ без I/O. Успех с явным владельцем и отсутствие по ID без явного владельца. Ограничение в CONT076003. |
| 6 | `tests/Planora.UnitTests/Services/CategoryApi/Handlers/GetUserCategoriesQueryHandlerTests.cs` | 1–129 | 1–129 | 1–129 | Список. Предикат скомпилирован в памяти на своих, чужих и удалённых данных. Проверены порядок, подстановка текущего пользователя, отсутствие контекста и безопасная ошибка чтения. SQL не проверяется. |
| 7 | `tests/Planora.UnitTests/Services/CategoryApi/Handlers/UpdateCategoryCommandHandlerTests.cs` | 1–152 | 1–178 | 1–178 | Update. Матрица owner/foreign/missing, поля и шесть вариантов JSON через Web и with. Учитывает пропуск и очистку icon. Про исключение при Save см. CONT076005. |
| 8 | `tests/Planora.UnitTests/Services/CategoryApi/Validators/CategoryValidatorTests.cs` | 1–72 | 1–72 | 1–72 | Валидаторы create/update. Имя, длина описания, цвет blue и корректный частичный запрос. Для пустого цвета на создании нет сквозного случая. |
| 9 | `tests/Planora.UnitTests/Services/CollaborationApi/Domain/CommentTests.cs` | 1–222 | 1–222 | 1–222 | Comment. Текст, лимит 2 000, автор, system/genesis, снимок цитаты, переносы и предел 300, флаг удалённой цели без редактирования, автор и время soft delete. Unicode-граница относится к BE-024. |
| 10 | `tests/Planora.UnitTests/Services/CollaborationApi/Handlers/CommentCommandHandlerTests.cs` | 1–373 | 1–503 | 1–526 | Add/Update/Delete. Проверяются доступ, чужая ветка, system, legacy genesis, reply на комментарий и подзадачу, отзыв доступа, payload удаления. При TaskDeleted обратный вызов не выполняется. Mock timeline не воспроизводит блокировки. |
| 11 | `tests/Planora.UnitTests/Services/CollaborationApi/IntegrationEvents/IntegrationEventConsumerTests.cs` | 1–202 | 1–205 | 1–200 | Consumers. Описание не дублируется при создании, проверены типы активности, родитель и SourceSubtaskId, неизвестный тип, task/subtask deletion, очистка пользователя при 0 и 2 строках. Один вызов mock не доказывает дедупликацию Inbox. |
| 12 | `tests/Planora.UnitTests/Services/CollaborationApi/Validators/UpdateCommentCommandValidatorTests.cs` | 1–43 | 1–43 | 1–43 | UpdateComment. Проверяются оба пустых ID, пустая строка, граница 2 000/2 001, включая текст ошибки. Авторизация проверяется в обработчике. |
| 13 | `tests/Planora.UnitTests/Services/DomainEventContractTests.cs` | 1–59 | 1–59 | 1–59 | События Auth и Category. Свойства конструкторов и преобразование TodoStatus, включая псевдонимы, null и неизвестное значение. Сериализация и доставка вне теста. |
| 14 | `tests/Planora.UnitTests/Services/Infrastructure/CanonicalOutboxRepositoryTests.cs` | 1–121 | 1–121 | 1–121 | Канонический OutboxRepository. EF InMemory, сроки Pending/Failed, порядок, исключение DeadLettered и очистка только старых Processed. Часть состояний выставлена рефлексией, конкурентный захват не моделируется. |
| 15 | `tests/Planora.UnitTests/Services/Infrastructure/CurrentUserServiceTests.cs` | 1–119 | 1–119 | 1–119 | Auth и Category. Claims, роли, адрес, заголовки, отсутствие контекста и неверный GUID. Для Category конкретный класс отличается от регистрации в DI, см. CONT076004. |
| 16 | `tests/Planora.UnitTests/Services/Infrastructure/DependencyInjectionContractTests.cs` | 1–377 | 1–378 | 1–378 | Регистрации Auth/Todo/Category/Realtime и application pipelines, типы и lifetime, JWT, Redis, gRPC, concrete handlers. В отдельном случае запрашивается реальный loopback multiplexer с лимитом времени. Это не приёмка отказа Redis через HTTP. |
| 17 | `tests/Planora.UnitTests/Services/Infrastructure/DesignTimeDbContextFactoryTests.cs` | 1–109 | 1–230 | 1–230 | Design time. Провайдеры и stubs, приоритет named/legacy для Messaging, пропуск и пробел. Выключен параллелизм коллекции, каталог и переменные процесса восстанавливаются. Создание контекста не доказывает соединение или миграции. |
| 18 | `tests/Planora.UnitTests/Services/Infrastructure/EfModelConfigurationTests.cs` | 1–164 | 1–164 | 1–164 | Метаданные InMemory. Ограничения Auth, активный device index и фильтр, Todo schema, индексы и cascade, Category длины и defaults. Состояние PostgreSQL из модели не следует. |
| 19 | `tests/Planora.UnitTests/Services/Infrastructure/OutboxMessageStateMachineTests.cs` | 1–228 | 1–228 | 1–228 | Outbox. Pending, Processing, Processed, задержки 1/5 минут, исчерпание трёх попыток, ручное завершение и возврат зависшей обработки. В 148–169 условие опроса повторено локально. Выборку проверяет также №14. |
| 20 | `tests/Planora.UnitTests/Services/Infrastructure/PlanoraSwaggerSchemaIdTests.cs` | 1–135 | 1–135 | 1–135 | OpenAPI. Вызов внутреннего метода через reflection, generics, вложенность, пустой ввод, детерминизм. Различие двух имён не доказывает уникальность, см. CONT076002. |
| 21 | `tests/Planora.UnitTests/Services/Infrastructure/RateLimitPartitionKeyTests.cs` | 1–157 | 1–157 | 1–157 | Ключ лимитера. sub и NameIdentifier по отдельности, IP, anon, пустое значение, разные префиксы, IPv4-mapped и IPv6. Синтетический principal не проверяет работу JWT middleware. |
| 22 | `tests/Planora.UnitTests/Services/Infrastructure/RateLimitPolicyTests.cs` | 1–226 | 1–226 | 1–226 | Лимитер. Порядок middleware в семи Program проверяется поиском строк. In-memory leases, 250, named policies, округление Retry-After, заголовок и тело 429, имя scope. Не проверяет реальное разделение ключей Redis. |
| 23 | `tests/Planora.UnitTests/Services/Infrastructure/RepositoryBehaviorTests.cs` | 1–277 | 1–277 | 1–277 | Репозитории InMemory. Активные и удалённые записи, сортировка, includes, paging, открытые дети, очистка двусторонних shares, удалённый Auth user. В 133–157 всего три подходящие задачи, поэтому предел 100 не различается с отсутствием лимита. |
| 24 | `tests/Planora.UnitTests/Services/Infrastructure/SerilogConfigurationTests.cs` | 1–146 | 1–146 | 1–146 | Loki. Нет URL, конфигурация и fallback к окружению, аргументы и создание логгера. Переменные процесса сбрасываются и восстанавливаются. Тесты не доказывают внешнюю доставку или её отсутствие. |
| 25 | `tests/Planora.UnitTests/Services/Infrastructure/UnitOfWorkTransactionTests.cs` | 1–178 | 1–178 | 1–178 | UoW. Флаги транзакции, повторный begin, отсутствие активной транзакции и dispose. Auth проверяет RollbackAsync через mock после dispose контекста. Для InMemory подавлен TransactionIgnoredWarning (147–172), фактический откат строк не проверен. |

## Контроль целостности

SHA-256 рассчитан по исходным байтам Git blob B и H и по байтам файла W без нормализации. Знак равенства указывает на совпадение с предыдущей колонкой.

| № | B | H | W |
| --- | --- | --- | --- |
| 1 | `cbe832cfcd05a4d0980bd9b3cea73b8299e0e577c5e2347ee9d51b6be036c086` | `3ad82bbed3bc6ebac51790bce4b9a5493d0b35c39ffe039f701826568908ceef` | `1bd9aa7e971c46dbda311e28b598b7c3084dd6c467955da903e828b83e7a7a76` |
| 2 | `61dbf5269c5fb331a8a5a739184417a7882ad7f51c9a993580c908fd56304f76` | = | = |
| 3 | `d547f52670e895b0cddfe7457cb847147855ec796a068324f987c69bc2663cab` | `281116c38930a277aa48991da587a1580454863ff90d896f4b97229958479254` | = |
| 4 | `da5318349614166abf065eebf882ccc81bb1fc7bd096c0498881bad008c60a44` | = | `66a826efa31578e5abf50ef7437b96290a4e2ef745e248ecd8b67e8d1e8f3c59` |
| 5 | `e2ad7f2ff48ca0bca7664616d637bc6adfc13b98e1ff7fbe33571af8870115b3` | = | = |
| 6 | `cfd35932ea51205654432ca4ce2eca24c80f65aa217ee3bf628fae58aa448440` | = | = |
| 7 | `749fe99b9545310d844c21ad34cba4f60291cddc176223f4df68cbb0b60798cd` | `3d1154be9c49da6d305a82073729878743d44911c013f63b678b4d6cc85b240c` | = |
| 8 | `84af10bd61e7ca5a8fd62943642f98a021c703f4221403ea488ed54c9a455ef1` | = | `380bf09ee46c1abbfb02e85762abf9c2a9a79f4751de45732ba47be4d2f2b302` |
| 9 | `7f6d6f2ec63be4c21c7cc501a0e085dbff48f9a5ba3917ed355db6a474c5afb4` | = | = |
| 10 | `d8fa00edb94926dcf80093b55b3e526eac839a01983237cd9793a527daafe381` | `23ea2852a97a08b2b40a40eb417d04c0b20e44933cb1f4cb34e1104f800f0ac4` | `f529f877225e9fa9d0b10fd80c71915e7276ab5997505dfc2d91352bdc51b984` |
| 11 | `632882ede3a590d168f8a3d6c7c030ffb6dce689290aaed1d0c7fc01c5675404` | `a64affadc91d02bab31faa7b4e192a0f4b6a41dc44be9e1ded655c7858c3a235` | `984f1744210b9b9215b4fe5debe6d2911146f306f1d09b0cc5504af379c4957c` |
| 12 | `23a134062792a94cd5c0d2b7875a0e76ad35e3cdb48304fc1f3c01eb81fc756a` | = | = |
| 13 | `bb5ec3a203029bb64334f9cdd9e346a7664d784940d7f170d84061d4ae7c0b7b` | = | = |
| 14 | `381aca21a66fbdf300305150f4e9e0752d785efd275ac2232738b7f041239fe0` | = | = |
| 15 | `e62fa31671eb0b36f0bde4198b5cd4468f8949dec84f6b3e80fd432af96a4241` | = | = |
| 16 | `7ef1e3f6d76b8e5df46ffbff9684d8d7c7a929eaa2ed3610e0abbe828c3ad706` | `54561e5327683d02d33a58390c0cebcbc5e59b0b69132730530115b5c0d5708a` | = |
| 17 | `7abc5755ef6d628e115783fd8d69a61b316277a883efab056b7ded826ca4369d` | `72778e576889cee80def7f9312b4029ee6add8228e59bf11888e2c31ba408646` | = |
| 18 | `6577f0659ac5ecf6a295b7b9f064a6401532aadf335e9a201ea6fff106abc27c` | = | = |
| 19 | `4e0ee23513c8e8396069088bdb3437c62f3fe2ba392d6e5b88772e942d513f64` | = | = |
| 20 | `3ac95d2ecdd9d322bada407b25799c803c4cc6c6e52221ffd889b474c2f662e5` | = | = |
| 21 | `f5e35588ea0c1ef423230a02577334a04b6453ac11a462bbeadf37b958fab832` | = | = |
| 22 | `1b95e0f81ac46b3fd1497400a2ac01a4428e3fe199826602c9cb3a21e576c988` | = | = |
| 23 | `34973434afc4f23b6d45dc10aecb8b3cfba015dac20bf4d8c73254b762bfe570` | = | = |
| 24 | `5607e9c0231161cbc4f11df9564d1264092ff65f9a219344d5b8da796b650444` | = | = |
| 25 | `9eb123d54013d8ccef5edd3a6775ce688e62ebd9a4fb9113f0c9a427d5356848` | = | = |

## Фактические проверки и ограничения

- PowerShell 7.6.9, Git 2.54.0.windows.1, Python 3.12.3. Выборка путей из JSON по batch_id, чтение CSV, исходников и смежных контрактов через Get-Content и rg. Сравнение через `git diff -U0 $b HEAD -- $paths`, `git diff -U0 HEAD -- $paths`, `git log --oneline` с фильтром путей. Сводки git diff --shortstat и проверка staged-разницы по этим 25 путям завершились с кодом 0 за 1,43 с вместе со сверкой версий. В индексе по этим путям изменений не было.
- Повторная сверка B/H/W через локальный `python -B -`, `git cat-file --batch` и SHA-256 завершилась с кодом 0 за 0,85 с. 75 представлений, 25 совпадений W с первым чтением. Замер относится только к сверке.
- Статус чтения **COMPLETE**. Исполнение **NOT_VERIFIED**. В рамках READ-076 не запускались backend, build, тесты, браузер, базы, Redis, брокер и внешние доставки. Результаты параллельного прогона сюда не включены. Seed, производительность приложения, UI, миграции и rollback изменений кода неприменимы. Рекомендации и ID переданы в этом отчёте без правок исходников, общего индекса, реестра и прогресса.
