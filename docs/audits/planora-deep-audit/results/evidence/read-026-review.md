# READ-026 · Auth Application, DTO, интерфейсы, AutoMapper и настройки клиента

24.12.2026 · `F:\Projects\Planora` · main · Построчно прочитаны 25/25 файлов. В B 456 строк, в H 461, в W 461. Выделено 3 P2 и 3 P3. Приоритеты относятся к влиянию на пользовательские сценарии и достоверность проверок.

## Снимок и границы чтения

[Состав пакета](../../evidence/continuation-batches.json#L406) задан строками 406–438, пути идут в 410–434. Порядок сохранён. Каждый путь ровно один раз найден в [индексе](../../02_FILE_AUDIT_INDEX.csv#L241). Номера записей указаны отдельно, без переноса статуса на соседние файлы. Для индекса подготовлен `%TEMP%/planora-read-026.json` с полями `path`, `lines` и `note`. Значения lines включают все строки Git B от 1 до N.

- B — `dc6b1781a24d43d967c418de30acda10fcafb8f9`. Использованы исходные Git blob, размеры и SHA-256 индекса.
- H — единая контрольная точка `91786f0ff6c86912103ea5615831131f5ee0f2a9`. Сравнение привязано к этой ревизии HEAD.
- W — файлы на диске при контрольной сверке. В таблице приведены их байты и SHA-256 до нормализации. Ссылки по номерам файлов и строкам в анализе относятся к W, если явно не указана иная версия. Сокращённые пути Auth даны от Services/AuthApi/. Имена обработчиков относятся к Planora.Auth.Application/Features, тестов Auth — к tests/Planora.UnitTests/Services/AuthApi. Профиль — frontend/src/app/(app)/profile/page.tsx.

| № | CSV | Путь | B | H | W | Байт W | SHA-256 W |
|---:|---:|---|---:|---:|---:|---:|---|
| 1 | 241 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/UpdateUserDto.cs` | 1–11 | 1–11 | 1–11 | 296 | `9798ec1218048f193ceb4450ad05f2adb5a4dce4692641b2df1635ef2aa9b823` |
| 2 | 242 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserDetailDto.cs` | 1–37 | 1–37 | 1–37 | 1038 | `d664de64c993a22b4ff6af7ea077afa88aed306ea77d51a09a271ef2015e0883` |
| 3 | 243 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserDto.cs` | 1–27 | 1–27 | 1–27 | 726 | `40a97a873423ff13d242a31c0f1101f9ae5142b9dd93f01c30c79f35ee08ba66` |
| 4 | 244 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserListDto.cs` | 1–21 | 1–21 | 1–21 | 572 | `36eca7ea91d32682d1c49d1021f733264dc2ddf93943e769ae65981c9a07cf20` |
| 5 | 245 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserSecurityDto.cs` | 1–23 | 1–23 | 1–23 | 726 | `5ae5ebdf9b80004e17932f8f43114fb0d7e756e0e83b83de641966bcba2f56a9` |
| 6 | 246 | `Services/AuthApi/Planora.Auth.Application/Common/DTOs/UserStatisticsDto.cs` | 1–23 | 1–23 | 1–23 | 577 | `68c9d290742699c113f8c748d4438a06197164a02b0c21653c7793700b34fda7` |
| 7 | 247 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IApplicationDbContext.cs` | 1–12 | 1–12 | 1–12 | 337 | `0330405990d6e760abdaa2402596e09adacc358095b9e08e03dd1a1efff3122d` |
| 8 | 248 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IAuditService.cs` | 1–12 | 1–12 | 1–12 | 327 | `a5e9179d9af16c4d98f5a81573b1255c02fdf0ced2fddbc7658f2993e1ac8b9c` |
| 9 | 249 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IAvatarMetrics.cs` | 1–14 | 1–14 | 1–14 | 545 | `bd589e21a4fce9ca8855709bcfe3f2d67543545d4fc04fdcada7805e191989b0` |
| 10 | 250 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IAvatarStorage.cs` | 1–24 | 1–29 | 1–29 | 966 | `d9ca32b64ad26640a28326fae500960a56289e2cda408258d473c510f57ad441` |
| 11 | 251 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/ICurrentUserService.cs` | 1–19 | 1–19 | 1–19 | 399 | `adab19a241ab0b855035b26b75e071529f207bb641756584694aa930a72f04d6` |
| 12 | 252 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IDateTime.cs` | 1–7 | 1–7 | 1–7 | 140 | `f1447b5be5946ece12f5298fbd9668e46265ab735deb5cb380e27de73c1f22e7` |
| 13 | 253 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IEmailService.cs` | 1–17 | 1–17 | 1–17 | 968 | `1d930233a797420a13733aaaa20b47f57b365ca90ebb652baff8cdffc3401ac5` |
| 14 | 254 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IFileStorageService.cs` | 1–18 | 1–18 | 1–18 | 454 | `c33795e863eda3b719ac63989752082f04b50a114f0391f0a6b1bb7a327fdfc4` |
| 15 | 255 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IImageProcessor.cs` | 1–28 | 1–28 | 1–28 | 621 | `a7240df4b037fd905180c6cd50beacf7097544c6bd8a2958418cfc9a26018bdf` |
| 16 | 256 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IPasswordHasher.cs` | 1–11 | 1–11 | 1–11 | 279 | `9836ec0fd01f4267a723efe99fd39b24a612f7898e16054465a6980505710ebf` |
| 17 | 257 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IPasswordResetTokenService.cs` | 1–12 | 1–12 | 1–12 | 286 | `dc083df8f810b1a32344379a57b2a5ebdac2f5f224e9b8688dd440582a4a2172` |
| 18 | 258 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IPasswordValidator.cs` | 1–15 | 1–15 | 1–15 | 491 | `d976d2210952cb666e70011598b033ddbfca67024079e0d6d03101c5b55ebcd8` |
| 19 | 259 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/IRecoveryCodeService.cs` | 1–14 | 1–14 | 1–14 | 419 | `c7f113bd93607d5a5ccb2bb34175e9c195a34067961a8de41a28a92293831484` |
| 20 | 260 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/ISecurityStampService.cs` | 1–17 | 1–17 | 1–17 | 743 | `5b459a90e55e9a2b50f6e246b7dbf5c826a3d9974ed8a8807edc6358dc4d0d45` |
| 21 | 261 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/ITokenBlacklistService.cs` | 1–8 | 1–8 | 1–8 | 400 | `0178f6e52cfcdb4aef7f7abda269800e5d9fab826069505826d31cee0461777d` |
| 22 | 262 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/ITokenService.cs` | 1–11 | 1–11 | 1–11 | 371 | `ca9b39d7bef4fbe9c9a344daaab8a55b735f0969e936af7faaebada0db975ac2` |
| 23 | 263 | `Services/AuthApi/Planora.Auth.Application/Common/Interfaces/ITwoFactorService.cs` | 1–17 | 1–17 | 1–17 | 640 | `f9ee42e523aabde47ea3f330839dc32e87aad82ee41a7bcadcb2f720fee2f73b` |
| 24 | 264 | `Services/AuthApi/Planora.Auth.Application/Common/Mappings/MappingProfile.cs` | 1–40 | 1–40 | 1–40 | 1827 | `dd5df89efbb4706debc3bc128c8b4d9133d5aab93628bab3270c414d8fcd7513` |
| 25 | 265 | `Services/AuthApi/Planora.Auth.Application/Common/Options/FrontendOptions.cs` | 1–18 | 1–18 | 1–18 | 488 | `d20964355f40631c38bc29fd2ff41a86139f73cf6bbef61f82a51241577edc62` |

### Точные участки изменений

- B → H. Только №10, e40a8716. Добавлены H:5–7 (AcquireMutationLockAsync с комментарием) и H:13–14 (PruneOldRevisions). B:1–4 соответствует H:1–4, B:5–9 соответствует H:8–12, B:10–24 соответствует H:15–29. Для JSON диапазон №10 равен 1-24. Предыдущий контракт не содержал двух этих операций. Остальные 24 Git blob не изменены.
- H → W. Содержательных правок нет. В №1, 4–8, 11–13, 16, 18, 21, 25 переводы строк CRLF, у №21 нет перевода после последней строки. В №2 строки 17–21, №3 строки 15–19 и №24 строки 31–37 заканчиваются LF, остальные в этих трёх файлах — CRLF. В остальных девяти файлах H и W идентичны побайтно.
- Сверка CSV с B учитывает эти же окончания строк. Для 9 файлов совпадают исходные байты B, для 13 — представление B с CRLF, для трёх со смешанными окончаниями — байты W, тождественные B после нормализации. №10 сверялся с CSV по B. Все выводы относятся к проверенному состоянию. Изменение №10 не доказывает, что гонка F1 появилась именно в нём.

## Выводы

P2 — существенная ошибка сценария либо риск ложного результата основной проверки. P3 — более узкие условия, недостаточное доказательство, диагностика или документация. Там, где приведена возможная последовательность событий, её частота в работающей системе не измерялась.

### READ-026-F1 · P2 · Сохранение имени из другой вкладки может вернуть ссылку на удалённый аватар

№10:5–15,18–28 и №3:13. Пусть в двух вкладках прочитана ревизия A. В первой профиль:814–831 отправляет фото B. UploadAvatarCommandHandler:49–51,81–86 держит блокировку до сохранения B и очистки. LocalAvatarStorage:113–132 при успешной очистке удалит каталог A. После этого вторая вкладка сохраняет только изменённую фамилию. Профиль:870–890 вместе с ней отправляет старый URL A. Он по-прежнему соответствует UpdateUserCommandValidator:20–38. UsersController:129 и UpdateUserCommandHandler:34–56 читают уже обновлённого пользователя и присваивают полученный URL. Проверки версии старой формы на этом пути нет. Даже без одновременных записей БД опять указывает на A, а для нового клиента файла уже нет. Если старым значением был null, оно означает удаление по docs/API.md:486–491.

Существенная граница исправления e40a8716. LocalAvatarStorageTests:52–95 проверяет очистку и ожидание при удалении, AvatarReplacementPersistenceTests:25–73 сохраняет старое фото при ошибке БД. UpdateUserCommandValidatorTests:17,30 проверяет допустимость URL, frontend/src/test/app/profile-actions.test.tsx:186 — смену сеанса во время загрузки. Нужен сценарий двух форм одного пользователя с сохранением имени после успешной замены. Отличать сохранение имени от явного удаления фото или выявлять устаревшую версию. Одна блокировка загрузки не устраняет устаревшее значение в запросе.

### READ-026-F2 · P2 · Ошибка доставки письма может выглядеть как неудачная смена уже сохранённых данных

№13:5–11. ChangeEmailCommandHandler:92–114 и ChangePasswordCommandHandler:109–121 сначала ждут изменения пользователя, затем отправляют письмо. В Planora.Auth.Infrastructure/Persistence/AuthUnitOfWork.cs:129–156,167–190,222–240,285–328 транзакция заканчивается до возврата в обработчик. EmailService:127–155 ждёт отправителя, SmtpEmailMessageSender:44 ждёт SendMailAsync. Исключение после сохранения прерывает путь к успеху в UsersController:158–189. В frontend/src/components/profile/change-email-form.tsx:68–85 и change-password-form.tsx:58–73 при ошибке не выполняется onChanged. Экран может оставить прежний адрес и показать ошибку, хотя изменение произошло.

Особенно однозначен ResetPasswordCommandHandler:85–105. Для исключения отправки без отмены он возвращает RESET_PASSWORD_ERROR, AuthenticationController:347–360 отвечает 400 после уже состоявшейся замены. Повторное выполнение не эквивалентно первой попытке. UserSecurityHandlerTests:89–130,177–206 проверяет отправку, ResetPasswordCommandHandlerTests:307 — сбой зависимости. Нужны три проверки с успешным сохранением и падающим отправителем. Отдельно сообщать результат изменения и состояние доставки. Для подтверждения почты предусмотреть повторную отправку письма без повторения изменения.

### READ-026-F3 · P2 · Дата изменения пароля обновляется при правке имени, дата изменения почты остаётся пустой

№5:11–13. GetUserSecurityQueryHandler:64–74 берёт LastPasswordChange из UpdatedAt и оставляет LastEmailChange равным null. Planora.Auth.Domain/Entities/User.cs:47,82,229 и AuthDbContextModelSnapshot:428 содержат отдельное LastPasswordChangedAt. UpdateProfile:282–294 вызывает MarkAsModified, а BuildingBlocks/Planora.BuildingBlocks.Domain/BaseEntity.cs:46–50 меняет UpdatedAt. Даже при смене почты (User.cs:297–309) обновится общая дата. Профиль:640–646,1566–1567 назовёт её «Password changed», для «Email changed» frontend/src/lib/datetime.ts:31–34 вернёт прочерк.

UserSecurityHandlerTests:473–497 проверяет ID, число и списки, обходя даты. Развести источники времени. Для пароля учесть установку при создании учётной записи, для почты согласовать отдельный источник или явно обозначить отсутствие истории. Проверить последовательность смены пароля, имени, фото и адреса с разными датами и отдельный случай без истории.

### READ-026-F4 · P3 · Список устройств теряет название и показывает создание вместо более позднего входа

№24:31–37. LoginCommandHandler:143–168 устанавливает имя нового устройства или обновляет уже существующую запись. RefreshToken.cs:26–29,72–76,101–118 хранит DeviceName и меняет LastLoginAt при повторном входе. Оба поля есть в AuthDbContextModelSnapshot:229,239. Карта игнорирует DeviceName и Browser, в LastActivityAt кладёт CreatedAt. GetUserSessionsQueryHandler:36–47 меняет только IsCurrent. В профиле:1748,1773,1782 результатом будут общие подписи «Device · Browser», отсутствие мобильной метки по этим полям и старая дата. Точное время последнего действия пользователя из этих данных неизвестно.

AuthSupportServicesTests:239–274 создаёт запись без имени и ожидает пустую строку и время создания. LoginCommandHandlerTests:204,325 рассматривает устройство отдельно. Проверить настоящую карту на именованном устройстве после повторного входа и на старой записи без метаданных. Различать последний вход и активность. Совпадающие IP уже рассмотрены в READ-025-F2.

### READ-026-F5 · P3 · Названия периодов статистики не соответствуют границам запроса

№6:15–21. GetUserStatisticsQueryHandler:24–42 передаёт начало дня UTC, now.AddDays(-7) и now.AddMonths(-1). UserRepository:88–109 сравнивает CreatedAt с этими нижними границами в одном запросе. Профиль:2150–2152 подписывает их «New today», «This week», «This month». Например, 2 апреля «This month» включает регистрацию 20 марта. Порог для недели тоже движется вместе со временем суток.

UserQueryHandlerTests:169–209 проверяет порядок порогов, а не соответствие подписям. Согласовать подписи со скользящими интервалами либо явно определить календарные границы и часовой пояс. На фиксированной дате проверить начало месяца и недели, включая запись ровно на границе.

### READ-026-F6 · P3 · Ошибки записи аватара не попадают в счётчик исходов

№9:9–13. UploadAvatarCommandHandler:42–78,81–94 фиксирует ранние отказы и успех. Если PutAsync или SaveChangesAsync выбрасывает исключение, ни один RecordOutcome для этого запроса не вызывается. AvatarMetrics:8–16 увеличивает счётчик только при явном вызове. Это влияет на интерпретацию planora.avatar.uploads в docs/INVARIANTS.md:258, не доказывает потерю опубликованного фото.

В UploadAvatarCommandHandlerTests:53–79 тест с названием ForEveryTerminalPath проходит только успешную ветку. Ошибка сохранения есть в AvatarReplacementPersistenceTests:60–73, но метрики подменены без проверки. Явно определить охват счётчика, проверить ошибку хранилища и БД, отдельно отмену. Сохранить исходное исключение и исключить двойной учёт.

## Наблюдения по каждому файлу

**1. `Planora.Auth.Application/Common/DTOs/UpdateUserDto.cs`** · UpdateUserDto повторяет поля команды изменения профиля, но HTTP принимает команду напрямую. 5–9 две обязательные по типу строки и nullable URL. Отдельных потребителей record в Auth не найдено. UsersController:129 → UpdateUserCommand:3–8 → UpdateUserCommandHandler:34–57. UserCommandHandlerTests:27,55 проверяет отсутствие пользователя и сохранение. См. F1.

**2. `Planora.Auth.Application/Common/DTOs/UserDetailDto.cs`** · Детальная карточка пользователя получает историю вторым шагом после AutoMapper. 5–17 идентификатор, имя, FullName и статус. 19–35 даты, флаги, счётчик и список. №24:11–14 намеренно пропускает список, GetUserQueryHandler:30–54 добавляет его через with. Профиль:1117, frontend/src/types/auth.ts:122–139. AuthSupportServicesTests:216–234,239–266 и UserQueryHandlerTests:28. Ошибки чтения см. READ-025-F5.

**3. `Planora.Auth.Application/Common/DTOs/UserDto.cs`** · UserDto совпадает по полям с клиентской схемой профиля, URL и две даты допускают null. 5–15 личные данные и статус, 17–25 подтверждение и даты. №24:7–9, GetCurrentUserQueryHandler:46, UploadAvatarCommandHandler:100 и профиль:618,818,854,888. frontend/src/lib/api-contract.ts:90–103,136 и frontend/src/test/quality/api-contract.contract.test.ts:97,187 проверяют форму. Они не проверяют существование картинки по URL.

**4. `Planora.Auth.Application/Common/DTOs/UserListDto.cs`** · В кратком списке FullName вычислен сервером, TypeScript использует подмножество полей. 5–19 основная строка и метаданные. №24:16–18, GetUsersQueryHandler:50 и профиль:728. docs/API.md:526,535 включает fullName, frontend/src/types/auth.ts:112–120 его не требует. Дополнительное поле само по себе чтению не мешает. GetUsersQueryHandlerTests:19,65,85,106 и AuthSupportServicesTests:266.

**5. `Planora.Auth.Application/Common/DTOs/UserSecurityDto.cs`** · Сводка сессий согласована по типам, даты смены пароля и почты не отражают соответствующие события. 5–17 флаги, число и даты, 19–21 два списка. GetUserSecurityQueryHandler:36–83 последовательно читает пользователя, активные сеансы и 10 входов. Count и список берутся из одной выборки, между чтениями состояние может измениться. Профиль:640–646 и UserSecurityHandlerTests:473–525. См. F3.

**6. `Planora.Auth.Application/Common/DTOs/UserStatisticsDto.cs`** · Статистика показывает скользящие периоды под календарными названиями. 5–13 общие счётчики, 15–21 новые записи и время. GetUserStatisticsQueryHandler:24–51 получает одну сводку, LastUpdated ставит по времени перед запросом, исключение даёт GET_STATS_ERROR. Профиль:716,2143–2153. UserQueryHandlerTests:169–225. См. F5.

**7. `Planora.Auth.Application/Common/Interfaces/IApplicationDbContext.cs`** · Контекст EF даёт доступ к трём DbSet и асинхронному сохранению с отменой. 1–11 AuthDbContext:10, DI:86. AcceptFriendRequestCommandHandler:38–64 и RejectFriendRequestCommandHandler:42–48 сохраняют переход через этот контекст. Общий catch может классифицировать отмену как обычный сбой. FriendshipHandlerTests:170,226,353 проверяет переходы и ошибки. Сам интерфейс не гарантирует атомарность двух отдельных обработчиков.

**8. `Planora.Auth.Application/Common/Interfaces/IAuditService.cs`** · Журнал принимает событие без подтверждения долговременной записи. 3–10 опциональные IP и отмена. AuditService:18–45 перехватывает ошибку сохранения и журналирует её. AuthAuditAndBlacklistServiceTests:19,45 закрепляет это поведение. Ссылок из обработчиков Auth и явной привязки IAuditService в DI не найдено. Влияние на активный путь не установлено.

**9. `Planora.Auth.Application/Common/Interfaces/IAvatarMetrics.cs`** · Метрики различают исход загрузки и объём каждого варианта, исключения до финальной записи не учитываются. 3–13 реализация AvatarMetrics:6–16, DI:145, UploadAvatarCommandHandler:42–100. UploadAvatarCommandHandlerTests:53–102 охватывает успех и отклонение процессором. См. F6.

**10. `Planora.Auth.Application/Common/Interfaces/IAvatarStorage.cs`** · Хранилище добавило блокировку до записи профиля и отдельную очистку после успеха. 3–15 операции записи, очистки и удаления. 18–28 канонический URL среднего размера. DI:144, LocalAvatarStorage:26–48,50–92,94–134. Отмена ожидания передаётся в Task.Delay, сбой очистки журналируется. LocalAvatarStorageTests:22,52,72,96 и AvatarReplacementPersistenceTests:25–73. См. F1.

**11. `Planora.Auth.Application/Common/Interfaces/ICurrentUserService.cs`** · Сервис текущего запроса предоставляет необязательные идентификатор и сетевые сведения. 5–17 поля, роли и словарь. DI:140, CurrentUserService:12–32. GetUserSessionsQueryHandler:30–45 обрабатывает отсутствие пользователя до чтения, IP используется как признак текущей строки. UserQueryHandlerTests:115–164. Влияние совпадающих адресов уже учтено в READ-025-F2.

**12. `Planora.Auth.Application/Common/Interfaces/IDateTime.cs`** · IDateTime задаёт UTC, но расчёт статистики обращается напрямую к системным часам. 3–5 DI:141, DateTimeService и AuthSupportServicesTests:216–229 сопоставляют UtcNow с границами вызова. В GetUserStatisticsQueryHandler:24 отдельный DateTime.UtcNow. Для проверки границ F5 требуется контролируемое время.

**13. `Planora.Auth.Application/Common/Interfaces/IEmailService.cs`** · Шесть методов уведомлений возвращают Task, ошибка доставки возможна уже после сохранения изменений. 5–15 DI:146–147, EmailService:27–155. RegisterCommandHandler:126–136 выделяет ошибку отправки отдельно. AuthLifecycleHandlerTests:29 и AuthSupportServicesTests:30–110 покрывают разные режимы, а не все последовательности фиксации и доставки. См. F2 и №25.

**14. `Planora.Auth.Application/Common/Interfaces/IFileStorageService.cs`** · Универсальная запись файлов отделена от публикации аватаров. 3–17 поток и массив байтов возвращают путь, удаление синхронное. DI:142, LocalFileStorageService:25–79. LocalFileStorageServiceTests:21,37,47,60,73 проверяет сохранение и удаление. В UploadAvatarCommandHandler:50–86 задействован №10, свойства двух реализаций не смешивались.

**15. `Planora.Auth.Application/Common/Interfaces/IImageProcessor.cs`** · Обработка изображения возвращает Result с вариантами 64, 128 и 512 либо ошибку. 3–9 поток, объявленная длина и отмена. 11–27 структура варианта. DI:143, UploadAvatarCommandHandler:60–81 прекращает запись при Failure. LocalAvatarStorage:65–91 ожидает три размера. AvatarDecodeBoundaryTests:14–92 проверяет длину, обрыв, отмену и результат обрезки. Неполный набор от реального процессора не установлен.

**16. `Planora.Auth.Application/Common/Interfaces/IPasswordHasher.cs`** · Синхронные операции над паролем используются при входе и изменении данных, возвращают строку или bool. 3–9 DI:109, LoginCommandHandler:84,180 и ChangePasswordCommandHandler:54,108. LoginCommandHandlerTests:88,237,260,279 и UserSecurityHandlerTests:31,89. Проверено соответствие сигнатур и результатов, без исследования алгоритмов.

**17. `Planora.Auth.Application/Common/Interfaces/IPasswordResetTokenService.cs`** · Восстановление пароля отделяет срок и создание значения от проверки с nullable-параметрами. 3–11 DI:111, RequestPasswordResetCommandHandler:66–88, ResetPasswordCommandHandler:40–56,85–106. RequestPasswordResetCommandHandlerTests:75,111 и ResetPasswordCommandHandlerTests:199,225,307 охватывают ошибки зависимостей и отсутствие данных. Доставка письма разобрана в F2.

**18. `Planora.Auth.Application/Common/Interfaces/IPasswordValidator.cs`** · Валидация сочетает немедленный результат и два асинхронных запроса с отменой. 3–13 DI:110. ChangePasswordCommandHandler:61–105 применяет предикаты до сохранения. Значение по умолчанию для количества записей — 5. UserSecurityHandlerTests:31,89 и ResetPasswordCommandHandlerTests:250,276. Проверены только типы и ветвление, внешних запросов не было.

**19. `Planora.Auth.Application/Common/Interfaces/IRecoveryCodeService.cs`** · Контракт выдачи списка и однократного использования кода разделяет два асинхронных результата. 3–12 DI:115. Confirm2FACommandHandler:73 получает список, LoginCommandHandler:113 ожидает bool. Confirm2FACommandHandlerTests:15,59 и LoginCommandHandlerTests:114 проверяют ветви обработчиков. Из одной сигнатуры нельзя вывести поведение одновременных запросов.

**20. `Planora.Auth.Application/Common/Interfaces/ISecurityStampService.cs`** · Метка времени передаётся как nullable DateTime, чтение отделено от записи. 3–16 DI:114. ChangePasswordCommandHandler:111 и ChangeEmailCommandHandler:95 передают запись как callback. TokenBlacklistFilter:71 читает значение. AuthSessionRevocationPostgresTests:26 описывает порядок операции. Фактическая транзакция не запускалась.

**21. `Planora.Auth.Application/Common/Interfaces/ITokenBlacklistService.cs`** · Сервис состояния предусматривает чтение, запись с длительностью и очистку, все с необязательной отменой. 3–7 DI:113. TokenBlacklistFilter:32 не задаёт токен отмены явно. AuthApiFilterTests:61 и AuthAuditAndBlacklistServiceTests:58,78 охватывают результаты и ошибки адаптера. Оценка ограничена контрактом и передачей ошибок.

**22. `Planora.Auth.Application/Common/Interfaces/ITokenService.cs`** · Сервис выдаёт значения и сроки синхронно, два асинхронных метода допускают отсутствие результата. 3–10 DI:108, ValidateTokenQueryHandler:21–27,67. Параметра отмены у этих двух методов нет, наличие долгого ожидания из этого не следует. AuthLifecycleHandlerTests:482,510 различает отрицательный результат и сбой.

**23. `Planora.Auth.Application/Common/Interfaces/ITwoFactorService.cs`** · Контракт настройки второго фактора совмещает формирование строк и асинхронную проверку. 3–15 DI:112, Confirm2FACommandHandler:61 и LoginCommandHandler:107 используют результат bool и передают контекст пользователя. Confirm2FACommandHandlerTests:15,59, LoginCommandHandlerTests:114. Рассмотрена совместимость вызовов, без исследования механизмов защиты.

**24. `Planora.Auth.Application/Common/Mappings/MappingProfile.cs`** · Профиль AutoMapper переводит восемь пар типов, но теряет сохранённые сведения о сеансе. 3–18 проекции пользователя. 20–24 краткие записи. 26–29 для истории не заполняются три дополнительных поля, GetLoginHistoryQueryHandler:37–57 передаёт результат без дополнений. Профиль:1821–1835 показывает UserAgent и Unknown. AuthSessionHandlerTests:152,180 и AuthSupportServicesTests:239–275. 31–37 см. F4.

**25. `Planora.Auth.Application/Common/Options/FrontendOptions.cs`** · Базовый адрес для писем очищается от пробелов и конечных слешей, пустое значение заменяется локальным. 3–16 DI:134–135, FrontendLinkBuilder:8,11 формирует два маршрута. RequestPasswordResetCommandHandler:73, ResendEmailVerificationCommandHandler:68 и ChangeEmailCommandHandler:99. FrontendLinkBuilderTests:14,22,32 проверяет нормализацию и кодирование. Доступность полученных ссылок и реальные параметры среды не проверялись.

## Проверки и ограничения

Сверены 25 уникальных путей, размеры и хеши, порядок ревизий, строки через git show, история и фрагменты git diff -U0. Прочитаны текущие тексты и прежние варианты заменённых строк. Вне таблицы точечно сопоставлены вызовы, тесты и документация. Диапазон 1–N не распространяется на внешние зависимости. Результат ограничен одной контрольной точкой. Индекс и трекеры не изменялись.

Цепочка подключения проверена по Planora.Auth.Api/Program.cs:30–37, Planora.Auth.Application/DependencyInjection.cs:8–26 (включая AddMaps для сборки приложения) и Planora.Auth.Infrastructure/DependencyInjection.cs:86,108–115,134–147. Сокращение DI в наблюдениях обозначает последний файл. Дополнительно сопоставлены docs/INVARIANTS.md:124,166–168,233,258,283–285, docs/API.md:136,404,414–429,474–491,520–535, frontend/src/types/auth.ts:39–63,79–151. Для служебных интерфейсов проверялись только сигнатуры, использование, передача результата и обработка ошибок. Реальные данные и настройки среды не исследовались.

Проводилась только статическая инженерная проверка. Сборки, тестовые наборы, браузер, Compose, SMTP, сетевые вызовы и живые сервисы не запускались. Описания проверок отражают их код, без утверждения о прохождении. Предложенные регрессии не внесены в продукт.
