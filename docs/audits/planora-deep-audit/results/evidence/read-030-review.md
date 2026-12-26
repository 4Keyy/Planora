# READ-030 · Список пользователей, профиль и валидация AuthApi

2026-12-24T15:22:02+03:00 · `F:/Projects/Planora` · main · Прочитано 25/25 файлов. База — 759 строк, контрольный HEAD — 755, рабочее дерево — 755. Два P2 и шесть P3 по функциональному поведению. В первую очередь стоит проверить сохранение имени с устаревшей картинкой и различение ошибки сервиса и недействительной ссылки.

## Снимок и границы чтения

Единственный контрольный снимок пакета. [Состав READ-030](../../evidence/continuation-batches.json#L539) задан строками 539–570, массив путей в 542–566. Все 25 путей совпали с [индексом CSV](../../02_FILE_AUDIT_INDEX.csv#L345) по одному разу, в исходном порядке и регистре. Номера записей приведены с учётом заголовка. На входе для всех 25 стояли NEEDS_DEEP_REVIEW и inventory-only, диапазоны пусты. В отдельном `%TEMP%/planora-read-030.json` поле `lines` содержит только включительный диапазон 1-N из Git B. Индекс и трекеры не редактировались.

- B — `dc6b1781a24d43d967c418de30acda10fcafb8f9`. Байты и SHA-256 исходных записей подтверждены для каждого файла. Сразу совпали № 1, 2, 6, 11, 12. После воспроизведения CRLF из Git LF совпали № 3, 4, 5, 7, 8, 9, 10, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25.
- H — `196a35ae12c25469b75c6de5abc9a19ef8bf5127`. Текстовые изменения от B у файлов № 3, 4, 6.
- W — содержимое на диске при снятии пакета. Текстовых расхождений с H нет. Только окончания строк отличаются у № 3, 4, 5, 7, 8, 9, 10, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25. Хеш W вычислен по фактическим байтам до нормализации.

Полностью прочитаны все строки W с импортами, комментариями и пустыми строками. Для прежних версий прочитаны также все удалённые и заменённые строки, общие части учитывались один раз. Диапазоны ниже включительные. Соседние контроллеры, репозитории, компоненты и тесты проверены точечно, их сплошное чтение в охват не включено.

| № | CSV | Путь | B | H | W | Байты B / H / W | SHA-256 W |
|---:|---:|---|---|---|---|---|---|
| 1 | 345 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/GetUsers/GetUsersQueryHandler.cs` | 1–68 | 1–68 | 1–68 | 2494 / 2494 / 2494 | `ee940c0ef3e0705ed742bde1564a859d1e1a82c6d1efd28f3e3a61b40f745c56` |
| 2 | 346 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/ResendEmailVerification/ResendEmailVerificationCommandHandler.cs` | 1–85 | 1–85 | 1–85 | 3017 / 3017 / 3017 | `aedeebb27249f8980aa72aa817c1a28b8f5fdbc3d66b1e534ba23b810b86a95c` |
| 3 | 347 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/RevokeSession/RevokeSessionCommandHandler.cs` | 1–65 | 1–67 | 1–67 | 2305 / 2421 / 2488 | `fdf35c631b0284fb14f690aa1ceacdfe522d21459a5c05c8a556b95d739fa658` |
| 4 | 348 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/RevokeSessions/RevokeAllSessionsCommandHandler.cs` | 1–82 | 1–75 | 1–75 | 3494 / 3227 / 3302 | `56cc7c277731c382023e62ec814b6b2976c76cef48396550743eb56e78787bd0` |
| 5 | 349 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/UpdateUser/UpdateUserCommandHandler.cs` | 1–60 | 1–60 | 1–60 | 2058 / 2058 / 2118 | `5902d392275a61c82866322bcbb9d901e8fa36048f45d191e5a93d2279e1002d` |
| 6 | 350 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/UploadAvatar/UploadAvatarCommandHandler.cs` | 1–103 | 1–104 | 1–104 | 4349 / 4607 / 4607 | `9b7102a54c8356817060505f444f1fbda745f6b0e193f7e652e66f826858910f` |
| 7 | 351 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Handlers/VerifyEmail/VerifyEmailCommandHandler.cs` | 1–75 | 1–75 | 1–75 | 2808 / 2808 / 2883 | `49d8d7f6094d8555e83b92272f98879fbc26caaa75972825e073905e671a9120` |
| 8 | 352 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetCurrentUser/GetCurrentUserQuery.cs` | 1–4 | 1–4 | 1–4 | 149 / 149 / 153 | `f4d2a8b02f45be0fd94b56c2ab95f602dbb71239121a52caed3535f1633d4dd0` |
| 9 | 353 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetLoginHistory/GetLoginHistoryQuery.cs` | 1–6 | 1–6 | 1–6 | 248 / 248 / 254 | `da434d9023f7e6bd40665365ef73e998107e4551de818e0d4d8d953f7b47a1b4` |
| 10 | 354 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetUser/GetUserQuery.cs` | 1–12 | 1–12 | 1–12 | 285 / 285 / 297 | `ae3188763c6a4dda66edd631a37bcb90757232e24008ec4778fd5c08c5d7c277` |
| 11 | 355 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetUserAvatarsByIds/GetUserAvatarsByIdsQuery.cs` | 1–9 | 1–9 | 1–9 | 420 / 420 / 420 | `b17c50785cba328f171cb064d71c1adc564339c05ea4a4aeea21a9bded657050` |
| 12 | 356 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetUserProfilesByIds/GetUserProfilesByIdsQuery.cs` | 1–16 | 1–16 | 1–16 | 795 / 795 / 795 | `b7e7258b4fa8bca71831ef6e1b732f3c2fc877f6605ea036a29bc9e43f302f84` |
| 13 | 357 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetUserSecurity/GetUserSecurityQuery.cs` | 1–4 | 1–4 | 1–4 | 159 / 159 / 163 | `52ddcffa98d4f2f93d3c28f4f4046c8ae6d0a2ce425c36e63b797823aed65c39` |
| 14 | 358 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetUserSessions/GetUserSessionsQuery.cs` | 1–4 | 1–4 | 1–4 | 160 / 160 / 164 | `f10d46f90ed25f7b8ffebc0921b24902c10fef101888755394aa1077e9ad6e3c` |
| 15 | 359 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetUserStatistics/GetUserStatisticsQuery.cs` | 1–4 | 1–4 | 1–4 | 165 / 165 / 169 | `e96c06a66d952b50d5d1e3d30e57e64277c1cc6bb607b0e18682f03d47b2b8eb` |
| 16 | 360 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Queries/GetUsers/GetUsersQuery.cs` | 1–11 | 1–11 | 1–11 | 383 / 383 / 394 | `f5a919061833cf79e42b8ce7c73518e625d581fe4208a059995f08ae8fb1148e` |
| 17 | 361 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/ChangeEmail/ChangeEmailCommandValidator.cs` | 1–18 | 1–18 | 1–18 | 687 / 687 / 705 | `8ce993beb398e9bfeec6ab2ac3002c00daf9c2229f46b72c12b39dc44d002509` |
| 18 | 362 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/ChangePassword/ChangePasswordCommandValidator.cs` | 1–27 | 1–27 | 1–27 | 1457 / 1457 / 1484 | `6dc8911ab420516b882c8cfb38006ccbbc0e895f5f3ec6677a36137fe3d64651` |
| 19 | 363 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/Confirm2FA/Confirm2FACommandValidator.cs` | 1–15 | 1–15 | 1–15 | 562 / 562 / 577 | `5664250a556bcc9881b738c98dec901176592cf90d6d9a99e5a7b0d2b0ae466d` |
| 20 | 364 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/DeleteUser/DeleteUserCommandValidator.cs` | 1–13 | 1–13 | 1–13 | 430 / 430 / 443 | `8644abb286bd73a7ee86b2e7e09b21483324ba319717ce4886bb01f9ff7a9a2e` |
| 21 | 365 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/Disable2FA/Disable2FACommandValidator.cs` | 1–13 | 1–13 | 1–13 | 427 / 427 / 440 | `e11e97be8fc8290dadffa9102f24416ed06008b2b1b1a83606447003572d92da` |
| 22 | 366 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/GetLoginHistory/GetLoginHistoryQueryValidator.cs` | 1–17 | 1–17 | 1–17 | 652 / 652 / 669 | `295f389de97d87aba5c138ea51135dc8a49732233a0e6ae3538f3886a0d9d847` |
| 23 | 367 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/GetUser/GetUserQueryValidator.cs` | 1–13 | 1–13 | 1–13 | 387 / 387 / 400 | `acae914e52457852be9bc37702e93f34eca3cb6a03cf7001fe2f907f84861e3e` |
| 24 | 368 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/GetUsers/GetUsersQueryValidator.cs` | 1–22 | 1–22 | 1–22 | 853 / 853 / 875 | `8c7830023db409b533586a6c52d4fb9a8431e012984aa9d6f29d38fc927fc842` |
| 25 | 369 | `Services/AuthApi/Planora.Auth.Application/Features/Users/Validators/RevokeSession/RevokeSessionCommandValidator.cs` | 1–13 | 1–13 | 1–13 | 426 / 426 / 439 | `07c13fddc49f9b980e74d5023cc943cf59b8a19a30fad48589dcc4a8512e0d94` |

### Точные участки изменений

**№3** · `9e30dbd3`. Пары диапазонов Git с нулевым контекстом (минус B, плюс H, после запятой число строк, по умолчанию одна, ноль означает границу вставки или удаления) — `-52,4 +52,6`.

**№4** · `c1ed5707`, `a5dde5e8`. Пары диапазонов Git с нулевым контекстом (минус B, плюс H, после запятой число строк, по умолчанию одна, ноль означает границу вставки или удаления) — `-49 +49,2`, `-59,11 +60,3`, `-74 +67`.

**№6** · `e40a8716`. Пары диапазонов Git с нулевым контекстом (минус B, плюс H, после запятой число строк, по умолчанию одна, ноль означает границу вставки или удаления) — `-49,3 +49,3`, `-82,0 +83,5`, `-90,4 +94,0`.

## Что изменилось и что осталось

Ссылки ниже даны для H. Связанные тесты рассматриваются в этой ревизии, независимо от более поздней параллельной работы. В путях Api, Application, Domain, Infrastructure подразумевается корень `Services/AuthApi/Planora.Auth.`. U — `Api/Controllers/UsersController.cs`, G — `Api/Grpc/AuthGrpcService.cs`, R — `Infrastructure/Persistence/Repositories/UserRepository.cs`, P — `frontend/src/app/(app)/profile/page.tsx`, V — `frontend/src/app/auth/verify-email/page.tsx`. Тесты по умолчанию в `tests/Planora.UnitTests/Services/AuthApi/Users/Handlers`, префиксы Users/Validators, Infrastructure, Controllers, Grpc и Authentication даны от AuthApi.

Сверены [маршруты](../../../../API.md#users), [описание операций сессии](../../../../API.md#users) и [загрузка файлов](../../../../API.md#avatar-upload). U:26,92,110,193,364 разделяет операции текущего пользователя, администратора и подтверждение по ссылке. В `Application/DependencyInjection.cs:13–26` зарегистрированы MediatR, валидаторы и маппинг. `BuildingBlocks/Planora.BuildingBlocks.Application/Behaviors/ValidationBehavior.cs:47` выбрасывает ValidationException до обработчика. Проверки Result внутри U относятся к уже выполненному обработчику.

- №3. В B:52–55 объект менялся локально, затем сохранялся. В H:52–57 отказ условной записи даёт тот же SESSION_INACTIVE, что неактивная строка. В `Infrastructure/Persistence/Repositories/RefreshTokenRepository.cs:20–36` один ExecuteUpdateAsync проверяет наблюдаемую запись и её активность. Это устраняет перезапись новой сессии старым объектом. [API.md:434–437](../../../../API.md#users) верно указывает HTTP 400 для конфликта, но описывает явную блокировку сессии. В этой ветке нет вызова AuthSessionLock, он виден у другой операции на строке 52. Различие в описании механизма, функциональный сбой из него не следует.
- №4. В B:59–69 сначала изменялся объект, затем после сохранения вызывалась зависимость. В H:49–62 операция вынесена в `Infrastructure/Persistence/AuthUnitOfWork.cs:192–220,295–328`. Повторно проверяется актуальность состояния владельца, callback передаётся до фиксации. Это не доказывает общей атомарности с внешней зависимостью. Отмена теперь проходит наружу. При false ответ совпадает с отказом начальной проверки. Тесты Infrastructure/AuthSessionRevocationPostgresTests:77,111 фиксируют порядок и устаревшее состояние.
- №6. В H блокировка берётся до чтения, профиль отслеживается через `BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Persistence/BaseRepository.cs:35–45`. Убрано полное Update. Новая ревизия файлов создаётся до сохранения, очистка предыдущей вызывается после него. В `Infrastructure/Services/Common/LocalAvatarStorage.cs:26–48,50–92,94–134,148–151` используются FileShare.None, отменяемое ожидание, временный файл и File.Move на каждый вариант. Удаление запрашивает ту же блокировку, ошибка очистки только журналируется. Блокировка привязана к каталогу и первым двум символам идентификатора, поэтому возможна очередь разных пользователей. Гарантия не распространяется на разные файловые системы. Сбой до записи может оставить новую ревизию без ссылки до следующей очистки. Проверка Infrastructure/AvatarReplacementPersistenceTests:25–74 сохраняет доступность предыдущих байтов при отказе записи. Она не доказывает отсутствие оставшихся новых файлов.
- №1,2,5,7–25 совпадают с B. Ниже не приписывается новым коммитам поведение, уже существовавшее в B. Связанные изменения общего репозитория не меняли сравнения и порядок в R:125–176.

## Выводы и проверяемые сценарии

### READ-030-F1 · P2 · Сохранение имени может вернуть удалённую картинку

**CONFIRMED по передаче старой ссылки, LIKELY для отсутствующего файла.** Вкладка A показывает аватар A. Во вкладке B успешно опубликован B и отработала очистка №6:81–86. Вкладка A при изменении имени повторно отправляет старый URL на P:882–890. №5:34–52 берёт уже свежий профиль, затем передаёт URL из команды в `Domain/Entities/User.cs:282–294`, где поле безусловно заменяется. `Application/Features/Users/Validators/UpdateUser/UpdateUserCommandValidator.cs:20–38` допускает канонический путь по форме. После успешной очистки A этот путь не разрешится. Даже последовательных запросов достаточно. Если в A ещё не было картинки, null может затереть B. Отдельное удаление P:845–865 тоже передаёт null, важно сохранить его назначение.

Проверить два последовательных сохранения с разными копиями профиля, включая null и явное удаление. Отделить намерение обновить имя от замены картинки либо обнаруживать устаревшую редакцию. UploadAvatarCommandHandlerTests:125–166 проверяет порядок очистки, UserCommandHandlerTests:55–84 — одиночное изменение. Тестовая строка abc123 в первом короче 16 символов, поэтому его положительный результат не проверяет повторную отправку через настоящий валидатор.

### READ-030-F2 · P2 · Временный отказ проверки почты выглядит как непригодная ссылка

**CONFIRMED по цепочке Result → HTTP → UI.** №7:25–35,67–72 различает отсутствие записи и исключение репозитория. VerifyEmailCommandHandlerTests:146–158 явно ожидает VERIFY_EMAIL_ERROR при исключении. U:204–207,223–226 превращает обе причины в 400. В `frontend/src/lib/errors.ts:98–105,202–206` ответ с HTTP-статусом не считается отсутствием сети, а 400 означает invalid-token. V:58–76,168–175,194–204 показывает «This link didn't work» вместо повтора проверки. Для сбоя чтения ссылка ещё может быть действительной. Проверить ошибку зависимости и повтор той же ссылки, отдельно использованную ссылку. Согласовать обработку кода ошибки и состояния повтора на обеих сторонах. Одна замена 400 на 500 без изменения ветки UI не решает задачу.

### READ-030-F3 · P3 · Статус можно ввести, но фильтр исчезает без предупреждения

**CONFIRMED.** P:718–726,2174 передаёт произвольный текст. №16:7 и №24:9–19 не ограничивают статус. №1:29–38 использует чувствительный к регистру Enum.TryParse. Для Active выбирается статус из `Domain/Enums/UserStatus.cs:3–12`, для active остаётся null. В R:125–128 фильтра не будет, хотя строка в форме останется. Числовая строка может дать значение без имени в перечислении. GetUsersQueryHandlerTests:35–59,65–80 специально закрепляет пропуск непонятного статуса. Это расхождение интерфейса и действующего поведения. Предпочтителен выбор известного значения в UI и согласованный контракт для пустого, неизвестного и числового значения. Проверить также одиночный выбор после предыдущего фильтра.

### READ-030-F4 · P3 · Интервал из одного календарного дня не проходит проверку

**CONFIRMED для равных границ**, фактическая привязка дат у провайдера **NOT_VERIFIED**. P:2175–2186 и 724–725 передают две даты без времени. После разбора в одинаковые DateTime №24:16–19 требует строгое неравенство. При разных днях №1:40–41 не расширяет верхнюю границу, R:139–147 сравнивает с точным моментом через <=. Если дата представлена полуночью, запись в полдень последней даты исключается. P:729–734 выдаёт общую ошибку и сохраняет старую выдачу. Users/Validators/GetUsersQueryValidatorTests:11–41 проверяет прямой и обратный порядок. Нужны один день, середина последнего дня и начало следующего в согласованной зоне. Сохранить семантику запроса с явно заданным временем при выборе границ календарного дня.

### READ-030-F5 · P3 · Смещение списка пользователей может переполниться

**CONFIRMED для арифметики**, результат конкретного SQL не проверялся. В `BuildingBlocks/Planora.BuildingBlocks.Application/Pagination/PaginationQuery.cs:5–24` и `PaginationParameters.cs:5–23` нормализация ограничивает размер, номер страницы снизу. №24:9–14 пропускает положительный номер. №1:44–48 доходит до R:168–174, где оба операнда int. При странице 42 949 674 и размере 100 смещение 4 294 967 300 в unchecked даёт 4. При checked это исключение. Для такого номера при TotalCount типа int ожидается пустой список и исходный итог. Пример безопасного вычисления уже есть в LoginHistoryRepository.cs:37–42. Проверить границу и значение выше неё без большой выборки.

### READ-030-F6 · P3 · Порядок равных строк не закреплён

**CONFIRMED для выражения запроса, LIKELY для дублей.** В R:149–176 режимы email, firstname, lastname и по умолчанию CreatedAt выбирают один ключ с заданным направлением. №16 наследует Ascending по умолчанию true. При одинаковой фамилии или дате два независимых запроса с размером 1 могут выбрать одну запись дважды при перемене порядка равных. Count идёт отдельно, параллельные вставки дополнительно сдвигают страницы. Уточнить последний уникальный ключ при сохранении направлений основного. Infrastructure/AuthRepositoryPersistenceTests:396–455 проверяет поиск, страницу 2 и режимы сортировки на отличающихся данных. Добавить равные значения и сверку последовательности соседних страниц в обоих направлениях.

### READ-030-F7 · P3 · Повтор подтверждения может сообщить об отправке без письма

**CONFIRMED для пропуска отправки.** №2:52–58 возвращает успех для уже подтверждённого адреса. VerifyEmailCommandHandlerTests:229–252 ожидает отсутствие отправки. В U:228–232 текст выбирается по наличию входного поля, поэтому P:910–919 и V:87–96,153–164 сообщают об отправке. Пример — подтверждение в другой вкладке. Controllers/UsersControllerTests:149–150 и `frontend/src/test/app/profile-actions.test.tsx:206–207` проверяют текст без проверки состояния адреса. Уместно нейтральное сообщение с повторным чтением профиля.

Отдельно **LIKELY** нарушение порядка доставки. №2:60–76 сначала заменяет единственное значение и срок в `Domain/Entities/User.cs:114–133`, затем вызывает отправителя (`Infrastructure/Services/Messaging/EmailService.cs:27–55,137–155`). Две отправки могут прийти в обратном порядке. Сбой после фиксации не откатывает замену. №7:37–58 и №2:65 используют Update корня (`Infrastructure/Persistence/Repositories/AuthRepository.cs:7–12`), в `Infrastructure/Persistence/AuthDbContext.cs:43–54` явная проверка версии относится к Friendship. Проверить пересечение повтора и завершения подтверждения на синтетических данных. Порядок реальных транзакций и доставки не моделировался.

### READ-030-F8 · P3 · Отмена чтения становится отказом приложения

**CONFIRMED.** №1:48,60–65 и №7:26–28,41,58,67–72 передают CancellationToken, но общий catch преобразует OperationCanceledException в GET_USERS_ERROR или VERIFY_EMAIL_ERROR. U:118–121 и 204–207 сопоставляют их с 500 и 400. Это не означает, что клиент после отключения получил ответ. №4:67 явно исключает отмену. В №2,3,5,6 исключение проходит выше. Проверить отмену вызывающего отдельно от обычного сбоя репозитория и от тайм-аута зависимости. У №7 учитывать возможное завершение записи. GetUsersQueryHandlerTests:85–100 и VerifyEmailCommandHandlerTests:146–158 имитируют InvalidOperationException.

## Наблюдения по каждому файлу

**1. `GetUsersQueryHandler.cs`** · Список пользователей передаёт фильтры и итог страницы, ошибочный статус может исчезнуть. 1–21 зависимости, 23–46 разбор и фильтр, 48–58 загрузка, маппинг и TotalCount, 60–68 отказ. U:109–124 и P:711–735. GetUsersQueryHandlerTests:19–100 подменяет хранилище, фактическое упорядочивание проверяется отдельно. См. F3–F6, F8.

**2. `ResendEmailVerificationCommandHandler.cs`** · Повтор письма меняет состояние перед отправкой, подтверждённый адрес пропускается. 1–30 зависимости и срок 24 часа, 32–58 контекст и ранние выходы, 60–76 запись и письмо, 78–85 завершение. U:212–232, VerifyEmailCommandHandlerTests:164–252. Ошибка отправки выходит из метода, см. F7.

**3. `RevokeSessionCommandHandler.cs`** · Завершение одной сессии проверяет результат условного обновления и сообщает о конфликте. 1–19 зависимости, 21–49 текущая запись и состояние, 51–57 запись, 59–67 успешный ответ. U:313–329 и P:963–975. При отказе UI не перечитывает список. Authentication/Handlers/AuthSessionHandlerTests:87–151 и Infrastructure/AuthSingleSessionRevocationPostgresTests:40,111,137 покрывают обычный путь, конкуренцию и отмену.

**4. `RevokeAllSessionsCommandHandler.cs`** · Завершение всех сессий использует одну операцию UnitOfWork и пропускает исключение отмены. 1–25 зависимости, 27–57 проверки, 59–65 повторная проверка состояния и запись, 67–75 фильтр исключений. U:331–345 и P:978–988. UserSecurityHandlerTests:336–452 различает ошибки и успех, а U возвращает 400 также для REVOKE_ALL_ERROR.

**5. `UpdateUserCommandHandler.cs`** · Обновление профиля обрезает пробелы в имени и заново присваивает переданный URL. 1–22 зависимости, 24–42 текущий профиль, 44–52 изменение и запись, 54–60 маппинг после неё. U:126–140 и UserCommandHandlerTests:27–84,379. Ошибка маппинга после сохранения не возвращает старые данные. См. F1.

**6. `UploadAvatarCommandHandler.cs`** · Загрузка удерживает блокировку до завершения и удаляет старые файлы после записи ссылки. 1–36 зависимости, 38–58 контекст и блокировка, 60–79 поток и отказ процессора, 81–86 публикация, 88–104 метрики и DTO. U:58–89 сопоставляет ошибки процессора с 413, 415 или 400. Валидатор UploadAvatarCommandValidator:7–32 отдельно проверяет 5 МиБ и MIME, P:834–839 уточняет лишь 413/415. UploadAvatarCommandHandlerTests:19–166 и Infrastructure/LocalAvatarStorageTests:22–109. См. F1.

**7. `VerifyEmailCommandHandler.cs`** · Проверка почты очищает истёкшее значение и отделяет ошибку чтения от отказа по ссылке. 1–17 зависимости, 19–35 поиск, 37–46 истечение и очистка, 48–65 уже подтверждённый и обычный случаи, 67–75 исключение. U:192–232, V:79–85 предотвращает повтор эффекта в одной вкладке. VerifyEmailCommandHandlerTests:21–158. См. F2, F7–F8.

**8. `GetCurrentUserQuery.cs`** · Запрос своего профиля не принимает идентификатор извне и возвращает UserDto. 1–4 задают только тип. U:41–57 → GetCurrentUserQueryHandler:24–54. Отсутствие пользователя и ошибку чтения проверяет UserQueryHandlerTests:68–114.

**9. `GetLoginHistoryQuery.cs`** · История входов наследует нормализацию страниц и возвращает LoginHistoryPagedDto в странице. 1–6 и U:347–361 → GetLoginHistoryQueryHandler:25–58. Используются номер и размер, дополнительные унаследованные поля сами по себе сортировку не меняют. Authentication/Handlers/AuthSessionHandlerTests:152–200. См. №22 и READ-029-F7.

**10. `GetUserQuery.cs`** · Запрос деталей хранит один Guid, результат включает сведения о последних входах. 1–5 тип результата и поле, 7–12 конструктор. U:91–107 и G:55–78 → GetUserQueryHandler:24–55. Отсутствие и сбой чтения в U дают один 404. UserQueryHandlerTests:28–67, Grpc/AuthGrpcServiceTests:113–145.

**11. `GetUserAvatarsByIdsQuery.cs`** · Словарь аватаров опускает пустые адреса, отсутствие ключа допустимо. 1–6 комментарий и 7–9 тип совпадают с GetUserAvatarsByIdsQueryHandler:21–44. G:81–104 отбирает Guid, R:76–86 убирает дубли. Для неуспеха G тоже отдаёт пустой ответ. Прямой ссылки на тип запроса в tests при H не найдено.

**12. `GetUserProfilesByIdsQuery.cs`** · Сводка профиля допускает отсутствие аватара и опускает отсутствующих пользователей. 1–8 DTO, 10–16 запрос. GetUserProfilesByIdsQueryHandler:21–46 и G:107–132 преобразуют null аватара в пустую строку RPC, сохраняя имя. Прямого употребления типа запроса в tests при H не найдено. См. READ-029-F6.

**13. `GetUserSecurityQuery.cs`** · Сводка текущего пользователя возвращает один DTO без входных параметров. 1–4 и U:235–246 → GetUserSecurityQueryHandler:30–83. Контракт не гарантирует одновременность чтений входов и сессий. UserSecurityHandlerTests:473–526. Происхождение даты описано в READ-029-F4.

**14. `GetUserSessionsQuery.cs`** · Список активных сессий передаётся целиком с признаком текущего устройства. 1–4 возвращают List без страницы. U:299–311 → GetUserSessionsQueryHandler:24–54. UserQueryHandlerTests:115–168. Одинаковый адрес двух устройств в типе не различается, см. READ-029-F3.

**15. `GetUserStatisticsQuery.cs`** · Сводная статистика пользователей не принимает фильтры списка или даты. 1–4 и U:363–369 → GetUserStatisticsQueryHandler:18–52. P:715–726 запрашивает сводку отдельно перед списком. При отказе первого запроса второй пропускается. UserQueryHandlerTests:169–225, границы в READ-029-F8.

**16. `GetUsersQuery.cs`** · Параметры списка объединяют строковый статус, две необязательные даты и базовую пагинацию. 1–5 наследование, 7–11 поля. U:109–116 → №24 → №1. Параметры порядка берутся из PaginationQuery, отсутствие OrderBy ведёт к CreatedAt. GetUsersQueryHandlerTests:19–59. См. F3–F6.

**17. `ChangeEmailCommandValidator.cs`** · Смена адреса требует непустой адрес до 255 символов и пароль. 1–7 регистрация правил в конструкторе, 9–12 формат и длина, 14–18 обязательность пароля. U:175–189 → ChangeEmailCommandHandler:38–97. Занятость адреса проверяется позже. Users/Validators/ChangeEmailCommandValidatorTests:12,29.

**18. `ChangePasswordCommandValidator.cs`** · Для нового пароля проверяются длина, набор символов, отличие от старого и подтверждение. 1–10 обязательное текущее значение, 12–20 правила 8–128 и сравнение, 22–27 подтверждение. U:158–172 → ChangePasswordCommandHandler:35–106. Отдельные тесты в tests/Planora.UnitTests/Services/Validation/InputValidatorTests.cs:13,31.

**19. `Confirm2FACommandValidator.cs`** · Подтверждение настройки проверяет непустую строку из шести цифр. 1–7 конструктор, 9–15 совместные Length и Matches. U:263–280 → Confirm2FACommandHandler:27–78. Корректный формат ещё не означает успешного подтверждения. Users/Validators/TwoFactorCommandValidatorTests:19.

**20. `DeleteUserCommandValidator.cs`** · Удаление аккаунта требует непустой пароль до вызова обработчика. 1–7 тип команды, 9–13 NotEmpty. U:142–156 и P:991–1002 → DeleteUserCommandHandler:42–88. Users/Validators/UserAccountCommandValidatorTests:19 проверяет наличие, UserCommandHandlerTests:85–284 — поведение записи.

**21. `Disable2FACommandValidator.cs`** · Для отключения настройки валидатор отделяет отсутствие пароля от ошибки проверки. 1–7 тип, 9–13 NotEmpty. U:283–297 → Disable2FACommandHandler:27–76. Users/Validators/TwoFactorCommandValidatorTests:32 и UserSecurityHandlerTests:210–335 проверяют разные уровни.

**22. `GetLoginHistoryQueryValidator.cs`** · Правила истории входов применяются к уже нормализованному номеру и размеру страницы. 1–10 номер от 1, 12–17 размер 1–100. U:347–353 и №9. Users/Validators/GetLoginHistoryQueryValidatorTests:11–47 меняет закрытые поля через reflection. Этот тест не доказывает HTTP-отказ для исходного размера 101, публичный init ограничивает его до 100.

**23. `GetUserQueryValidator.cs`** · Детали пользователя требуют непустой Guid после разбора идентификатора. 1–7 привязка к №10, 9–13 NotEmpty. U:91–99 и G:55–61 имеют разные входные форматы. Users/Validators/UserAccountCommandValidatorTests:34–41 проверяет пустое и непустое значения, существование выясняется позже.

**24. `GetUsersQueryValidator.cs`** · Проверка списка ограничивает размер страницы и требует строгого порядка дат. 1–14 номер и размер, 16–22 сравнение при двух значениях. U:109–116 и №16. Односторонние границы допустимы. Users/Validators/GetUsersQueryValidatorTests:11–41. См. F3–F5.

**25. `RevokeSessionCommandValidator.cs`** · Для завершения сессии валидатор проверяет непустой идентификатор записи. 1–7 тип, 9–13 NotEmpty. U:313–321 → №3. Users/Validators/UserAccountCommandValidatorTests:34–43 проверяет оба случая. Состояние может измениться между проверкой и записью, поэтому важен результат TryRevokeAsync.

## Проверки и ограничения

Локальные Git rev-parse, branch, cat-file blob, log, diff, show и grep, сопоставление SHA-256 и числа строк, просмотр всех строк и замен. В JSON диапазоны только B, включая прежние окончания файлов №3,4,6. Интеграционные тесты приведены как проверенные исходники, результаты исполнения им не присваиваются. Не выполнялись сборки, запросы к сервисам и БД, браузерные прогоны или изменения продукта. Оценивались функциональные последствия и совместимость контрактов. Параллельные изменения после снимка в выводы не входят. Созданы только отчёт и JSON в TEMP.
