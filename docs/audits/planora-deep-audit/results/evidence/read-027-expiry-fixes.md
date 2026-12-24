# READ-027-F2 · Фактический срок access-токена в ValidateToken

24.12.2026 · [Исходное замечание](read-027-review.md#read-027-f2--p2--сообщаемый-срок-сдвигается-при-каждом-чтении)

**Итог интеграции 24.12.2026.** Сервис проверки возвращает ValidatedAccessToken с UserId и ExpiresAt из результата уже выполненной проверки. В обработчике нет второго разбора токена. В AuthLifecycleHandlerTests задано точное ожидаемое время. Описание validate-token обновлено в docs/API.md.

Сборка Release без предупреждений и ошибок. В Planora.UnitTests прошли 1779 проверок, в том числе три новых теста и исправленная проверка существующего DTO. Семь проверок с RabbitMQ пропущены. Сведения о первом варианте и прежней ошибке ниже оставлены для воспроизведения.

## Первоначальный вариант до интеграции

## Изменения и границы

- `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Handlers/ValidateToken/ValidateTokenQueryHandler.cs` — строки 28–66 оставляют прежний порядок проверки. Строки 68–76 передают в DTO UTC-значение `JsonWebToken.ValidTo` из того же проверенного JWT. Повторный разбор нужен потому, что `ITokenService.ValidateAccessTokenAsync` возвращает только ID пользователя. Подмена срока временем запроса и добавление допуска к дате исключены.
- `tests/Planora.UnitTests/Services/AuthApi/Authentication/Handlers/ValidateTokenExpiryTests.cs` — сравнение двух ответов с числовым `exp` одного токена, отрицательная проверка со считываемым сроком и отдельная проверка `TOKEN_VALIDATION_ERROR`. Тестовый ключ создаётся в памяти и не сохраняется.
- `docs/audits/planora-deep-audit/results/evidence/read-027-expiry-fixes.md` — данный отчёт.

В `TokenService.cs:41–51,62–71,88–98` срок задаётся при выпуске, а проверка включает подпись, издателя, аудиторию и время жизни. Только после её успеха и проверки учётной записи обработчик извлекает срок. Метод `GetPrincipalFromTokenAsync` с отключённой проверкой времени используется в новом тесте для независимого чтения ожидаемого значения. Условия допуска в рабочем обработчике не менялись. Действуют `docs/INVARIANTS.md` INV-AUTH-1, 2, 4, 6, 7. Выпуск, обновление, отзыв и ClockSkew сохранены.

HTTP возвращает DTO напрямую (`AuthenticationController.cs:257–278`). В `AuthGrpcService.cs:27–52` срок не входит в ответ. Значение `expiresAt` у регистрации, входа и refresh относится к refresh-токену и не менялось. При следующем обновлении документации следует актуализировать описание вычисления срока у validate-token в `docs/API.md` (§ POST /auth/api/v1/auth/validate-token). Изменение API.md вне задания.

## Воспроизведение и проверки

Рабочий каталог `F:/Projects/Planora`. Исходный HEAD `623df01809a3a698c9b563098a01fc32532dfda4`. Проверка выполнялась в `%TEMP%/planora-027-expiry-623df01-b827/src` из `git archive HEAD` по исходникам, проектам, proto и файлам сборки. В архив для RED добавлен новый тест, для следующей сборки перенесены только два разрешённых файла C#. Рабочие изменения соседних обработчиков в копию не переносились. Отдельные `out/bin`, `out/obj`, `results` расположены рядом с `src`. SDK 10.0.300, net10.0, VSTest 18.6.0. Единственный источник NuGet в assets — локальный `F:/Dev/nuget`.

| Этап | Exit | Время процесса, с | Результат |
|---|---:|---:|---|
| Offline restore | 0 | 6,50 | Локальный кэш |
| Build RED | 0 | 127,72 | 0 ошибок, 0 предупреждений |
| red.trx | 1 | 5,28 | 4/5. Ошибка в новом тесте точного срока |
| Build после правки | 0 | 24,77 | 0 ошибок, 0 предупреждений |
| combined.trx | 1 | 2,17 | 5/6. Один старый тест с заглушкой |
| expiry.trx | 0 | 2,48 | 3/3 новых теста |
| contracts.trx | 1 | 1,99 | 11/12 с unit-тестами HTTP и gRPC, пропусков 0 |

RED воспроизводит пятиминутный токен при текущей настройке 30 минут. Ожидалось `2026-12-24T14:51:49.0000000Z`, получено `2026-12-24T15:16:49.9168301Z`. После правки два чтения совпадают с исходным `exp` до тика, Kind равен Utc. Ожиданий по таймеру нет. При отказе валидатора срок остаётся пустым, запрос к пользователям отсутствует. Проверка невалидного, просроченного и выпущенного другим издателем JWT прошла.

**Причина FAIL.** `tests/Planora.UnitTests/Services/AuthApi/Authentication/Handlers/AuthLifecycleHandlerTests.cs:534–555` передаёт строку `valid`, задаёт успешный ID и интервал 15 минут. У этой строки нет `exp`. При чтении JWT срабатывает штатный обработчик исключения, проверка `valid.IsSuccess` падает на строке 545. Для согласования нужен синтетический JWT с известным `exp` вместо строки и сравнение точной даты вместо проверки «в будущем». Файл не менялся. Возврат искусственной даты ради этой заглушки вернул бы дефект. Проверка ошибки из второй части этого теста отдельно покрыта в `ValidationError_PreservesFailureContract`.

Команды для повторения в изолированной копии из каталога `src` после переноса двух файлов C# приведены ниже. Для `expiry.trx` использован только фильтр `FullyQualifiedName~ValidateTokenExpiryTests`. Для red и combined использованы первые три условия итогового фильтра.

```powershell
$dot = "$HOME/.dotnet/dotnet.exe"
$root = Split-Path (Get-Location).Path -Parent
$out = "$root/out"
$project = "tests/Planora.UnitTests/Planora.UnitTests.csproj"
$dll = "$out/bin/Planora.UnitTests/release/Planora.UnitTests.dll"
$cache = "F:/Dev/nuget"
& $dot --version
& $dot restore $project --artifacts-path $out --source $cache --packages $cache -m:1 -nr:false -v:q
& $dot build $project --artifacts-path $out --no-restore -c Release -m:1 -nr:false -p:UseSharedCompilation=false -v:q
$filter='FullyQualifiedName~ValidateTokenExpiryTests|FullyQualifiedName~AuthLifecycleHandlerTests.ValidateToken_|FullyQualifiedName~TokenServiceTests.ValidateAccessToken_ShouldRejectInvalidExpiredAndWrongIssuerTokens|FullyQualifiedName~AuthenticationControllerTests.ValidateToken_|FullyQualifiedName~AuthGrpcServiceTests.ValidateToken_'
& $dot test $dll --filter $filter --logger 'console;verbosity=minimal' --logger 'trx;LogFileName=contracts.trx' --results-directory "$root/results"
```

Контрольный HEAD `cebfe3567602d9533857251eac635cf8043d670a`. Параллельные коммиты между снимками не изменили три целевых пути, TokenService и AuthLifecycleHandlerTests. Сверка SHA-256 рабочей и собранной копий обоих файлов C# совпала, `git diff --check` обработчика вернул 0. Серверы, сеть, реальные БД и интеграционные проверки не запускались. Схема, конфигурация и зависимости не менялись. Staging, commit и push не выполнялись.
