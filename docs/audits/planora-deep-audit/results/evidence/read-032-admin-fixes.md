# READ-032 · Исправления списка пользователей, статистики и истории входов

24.12.2026 · F1 проверен отдельно в профиле. F2–F7 прошли локальные проверки. Источник — [read-032-review.md](read-032-review.md). Итоговая выборка — 50 из 50, пропусков нет.

## Результат по каждому пункту

| ID | Статус | Изменение и проверка |
|---|---|---|
| READ-032-F1 | PASS | Исправление и проверка повтора Next в профиле описаны в [READ-031](read-031-profile-fixes.md), коммит `4c9db475`. |
| READ-032-F2 | PASS | `GetUsersQuery.cs` 34–63, валидатор 20–25, обработчик списка 39–40. Включительная граница `<=` в репозитории сохранена. Дата ISO без времени включает весь день UTC вплоть до последнего тика. Для неё допускается и начало в этот тик. Для точных времён сохранено строгое сравнение границ. Локальная привязка MVC проверена для даты, полуночи с Z и без зоны, смещения +03:00 и времени 12:34:56. Отдельно проверены 29 февраля, максимум DateTime, полдень, последний тик и исключение начала следующего дня. |
| READ-032-F3 | PASS | `GetUsersQuery.cs` 18–32, валидатор 16–18 и обработчик списка 28–37 используют общий разбор. Пустое значение снимает фильтр. Четыре имени распознаются без учёта регистра и окружающих пробелов. Сохранены определённые числовые значения enum. Неизвестный текст, 999 и составное значение вызывают ошибку валидации. При прямом вызове обработчика неверный статус даёт `INVALID_USER_STATUS` без чтения репозитория. Прежнее ожидание успеха без фильтра ограничено пустым вводом. |
| READ-032-F4 | PASS | `GetUserStatisticsQueryHandler.cs` 27–35. Один снимок времени UTC для трёх границ и LastUpdated. Неделя начинается в понедельник, месяц — первого числа. Для 01.03.2026 ожидается начало недели 23.02, для 02.03 — 02.03, для 01.01.2026 — 29.12.2025. В тесте время фиксирует TimeProvider. |
| READ-032-F5 | PASS | `UserRepository.cs` 152–175 и `LoginHistoryRepository.cs` 44–49. После основного ключа добавлен ID по возрастанию перед Skip/Take. Тесты вставляют ID 2, затем 1. При равных CreatedAt, FirstName, LastName в обоих направлениях и равных LoginAt страницы размера 1 и повтор первой дают 1, 2, 1. Одновременная запись между Count и чтением страницы всё ещё может изменить выборку. |
| READ-032-F6 | PASS | Обработчики списка, статистики и истории, строки 59, 52 и 53 соответственно. Когда токен запроса отменён, OperationCanceledException выходит из обработчика. В тестах репозиторий отменяет переданный токен, проверяется токен исключения. Обычный сбой сохраняет `GET_USERS_ERROR`, `GET_STATS_ERROR`, `GET_HISTORY_ERROR`. HTTP-обработка ошибок в контроллерах не менялась. |
| READ-032-F7 | PASS | `AuthDomainException.cs` 7–20. Используется категория базового конструктора. Конструкторы с одним и двумя аргументами сохраняют Unauthorized. Тест через ссылку DomainException подтверждает Conflict, 409 и исходный код при преобразовании в ProblemDetailsContext. |

Для F2 выбрана UTC и для времени без зоны. При прямом создании запроса полночь с Kind.Unspecified считается датой. Для точной полуночи прямой вызывающий код должен передать UTC. В строке запроса различие сохраняет привязка только свойства CreatedTo. Для F3 штатный ValidationBehavior зарегистрирован в `Planora.Auth.Application/DependencyInjection.cs` 20–24. Реальный ответ HTTP при ошибке валидации не измерялся.

## Снимок и границы

Рабочий каталог `F:/Projects/Planora`. Начальный HEAD `555d192f1e565ff0abb7b33065ec70b166f8146c`, при подготовке копии `74233b2a5a9481f8a8843cf1c2d2251285b5df95`, при проверке `196a35ae12c25469b75c6de5abc9a19ef8bf5127`. HEAD менялся параллельно. Разница начального и контрольного коммитов пуста по всем 14 путям ниже. SHA-256 каждого из 14 файлов рабочей области совпал с копией для сборки. Другие изменения рабочего дерева в результат не включены.

```text
Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetUsers/GetUsersQuery.cs
Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/GetUsers/GetUsersQueryValidator.cs
Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/GetUsers/GetUsersQueryHandler.cs
Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/GetUserStatistics/GetUserStatisticsQueryHandler.cs
Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/GetLoginHistory/GetLoginHistoryQueryHandler.cs
Services/AuthApi/Planora.Auth.Infrastructure/Persistence/Repositories/UserRepository.cs
Services/AuthApi/Planora.Auth.Infrastructure/Persistence/Repositories/LoginHistoryRepository.cs
Services/AuthApi/Planora.Auth.Domain/Exceptions/AuthDomainException.cs
tests/Planora.UnitTests/Services/AuthApi/Users/Validators/GetUsersQueryValidatorTests.cs
tests/Planora.UnitTests/Services/AuthApi/Users/Handlers/GetUsersQueryHandlerTests.cs
tests/Planora.UnitTests/Services/AuthApi/Users/Handlers/UserQueryHandlerTests.cs
tests/Planora.UnitTests/Services/AuthApi/Authentication/Handlers/AuthSessionHandlerTests.cs
tests/Planora.UnitTests/Services/AuthApi/Infrastructure/AuthRepositoryPersistenceTests.cs
tests/Planora.UnitTests/Services/AuthApi/Domain/AuthDomainExceptionTests.cs
```

## Локальные доказательства

Сборка из `%TEMP%/pa32-a7d9d13/src`, собственные bin и obj в `F:/Projects/Planora/.buildcheck/admin32-a7d9d13`. SDK 10.0.300, VSTest 18.6.0 x64, net10.0 Release. Единственный источник и каталог пакетов по project.assets.json — `F:/Dev/nuget`. Локальное восстановление завершилось с кодом 0 за 3,92 с. Исходная сборка — код 0 за 110,75 с. Итоговые команды из каталога копии после восстановления пакетов приведены ниже.

```powershell
$dot = "$env:USERPROFILE/.dotnet/dotnet.exe"
$out = 'F:/Projects/Planora/.buildcheck/admin32-a7d9d13'
$dll = "$out/bin/Planora.UnitTests/release/Planora.UnitTests.dll"
$results = Join-Path (Split-Path (Get-Location).Path -Parent) 'results'
$filter='FullyQualifiedName~GetUsersQueryValidatorTests|FullyQualifiedName~GetUsersQueryHandlerTests|FullyQualifiedName~UserQueryHandlerTests.GetUserStatistics|FullyQualifiedName~AuthSessionHandlerTests.GetLoginHistory|FullyQualifiedName~AuthRepositoryPersistenceTests.AdminPages_|FullyQualifiedName~AuthRepositoryPersistenceTests.LoginHistoryPages_|FullyQualifiedName~AuthDomainExceptionTests'
& $dot --version
& $dot build tests/Planora.UnitTests/Planora.UnitTests.csproj --artifacts-path $out --no-restore -c Release -m:1 -nr:false -p:UseSharedCompilation=false -v:q
& $dot test $dll --filter $filter --logger 'console;verbosity=minimal' --logger 'trx;LogFileName=final.trx' --results-directory $results
```

| TRX | Код тестов | Успех / всего | Длительность тестов по TRX | Наблюдение |
|---|---:|---:|---:|---|
| red | 1 | 20 / 40 | 10,11 с | В первоначальных данных истории отсутствовал владелец, поэтому глобальный фильтр исключал обе строки. |
| red2 | 1 | 20 / 41 | 3,25 с | Добавлены владелец и случай максимальной даты. До исправлений 21 отказ по F2–F7. При одинаковом LoginAt первым был ID 2. |
| green | 0 | 41 / 41 | 2,62 с | Повтор на том же составе проверок после правок. |
| calendar | 1 | 50 / 55 | 2,75 с | Пять проверок привязки ожидали завершённой MVC-валидации сразу после binding. До валидации корректно проверять ErrorCount. В этот запуск также вошли шесть существующих случаев с меткой Integration из UnitTests на EF InMemory. Их исключили из следующих запусков. |
| binding | 0 | 49 / 49 | 2,55 с | Проверены ошибки привязки и точные границы полученного фильтра. |
| edges | 1 | 48 / 50 | 2,34 с | Добавлены прямой вызов с ошибкой статуса и начало диапазона в последний тик календарного дня. |
| final | 0 | 50 / 50 | 2,50 с | Оба случая исправлены, пропущено 0. |

Финальная сборка — код 0, 17,30 с, 0 предупреждений и 0 ошибок. Процесс тестирования — код 0, 3,06 с с учётом запуска. В итоговом TRX 9 проверок валидатора, 16 списка, 5 статистики, 3 истории, 8 репозиториев и 9 исключений. Файл `%TEMP%/pa32-a7d9d13/results/final.trx`, SHA-256 `B74AA760A8A1F2745714556F14F6FDA776F2229E68577D875127757520095C9B`. Проверка `git diff --check` по 14 файлам завершилась с кодом 0, Git предупредил о нормализации CRLF. Индекс по этим путям пуст относительно HEAD.

Репозитории проверены на EF InMemory, привязка MVC — на DefaultHttpContext без сервера. SQL PostgreSQL, браузер, живой HTTP и конкурентная запись не проверялись. Права, схема, версии, пороги, контроллеры, frontend и трекеры не менялись. Миграция не нужна. Для отката достаточно снять перечисленные изменения кода и тестов с сохранением посторонних правок. Для документации API остаётся описать включительную дату UTC, обработку неизвестного статуса и календарные периоды. Staging, commit и push не выполнялись.

## Повторная проверка в составе проекта

После первоначального прогона привязка CreatedTo перенесена из Application в `Planora.Auth.Api/Configuration/UserDateBinderProvider.cs` и зарегистрирована в Program.cs только для свойства запроса списка пользователей. Тест использует тот же провайдер MVC. Описание границ и статуса добавлено в docs/API.md.

READ-030-F5. При размере страницы 64 значение 67 108 865 приводило к переполнению смещения и возвращало первую страницу. Добавлен тест. Репозиторий вычисляет смещение в long и возвращает пустой список с прежним общим числом записей при выходе за диапазон.

Сборка Release, 0 предупреждений и ошибок. Повторный запуск в рабочей копии с отдельным локальным PostgreSQL, 533 проверки Auth и 54 проверки Todo прошли, пропусков нет. Привязка параметров проверена через MVC в памяти, а не через живой шлюз. Отчёт первичного прогона выше относится к версии до переноса провайдера.
