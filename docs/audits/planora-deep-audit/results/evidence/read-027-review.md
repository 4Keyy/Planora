# READ-027 · Контракты входа, выхода, восстановления и клиентских ошибок

24.12.2026 · `F:/Projects/Planora` · Полностью прочитаны 25/25 файлов. База — 737 строк, контрольный HEAD — 730, рабочее дерево — 730. Сопоставлены MediatR, HTTP, gRPC и потребители интерфейса. P2 — неверный результат операции или существенное расхождение данных. P3 — неполная проекция, отмена и зависимость от порядка завершения. Оценка ограничена прикладным поведением.

## Снимок и границы чтения

[Пакет READ-027](../../evidence/continuation-batches.json#L439) занимает строки 439–471, список путей 443–467. [Индекс](../../02_FILE_AUDIT_INDEX.csv#L266) — строки 266–274, 276, 279–293. Каждый путь встретился ровно один раз, порядок совпал. На момент сверки статус у всех `NEEDS_DEEP_REVIEW`. Предшествующие проходы по номерам файлов — `inventory-only` №1–25. В `%TEMP%/planora-read-027.json` поле lines хранит только включительный диапазон 1-N из Git B.

- B — `dc6b1781a24d43d967c418de30acda10fcafb8f9`. Размеры и SHA-256 по CSV совпали у 6 исходных файлов побайтно. Для остальных совпадение с индексом проверено по варианту исходного текста B с другими окончаниями строк (LF/CRLF), включая имеющийся на диске вариант, если текст одинаков. Размеры Git → индекс в байтах — №1 512 → 518, №2 614 → 638, №4 475 → 487, №5 200 → 207, №6 237 → 244, №7 583 → 596, №8 236 → 243, №9 361 → 370, №11 3867 → 3962, №12 5195 → 5313, №14 237 → 244, №15 741 → 763, №17 603 → 621, №19 534 → 550, №20 449 → 462, №21 2065 → 2103, №22 628 → 643, №23 1375 → 1403, №24 432 → 445.
- H — `91786f0ff6c86912103ea5615831131f5ee0f2a9`, потомок B. W — файлы на диске при одной контрольной сверке. Таблица содержит необработанные байты и SHA-256 W. Только окончания строк между H и W различаются у №1–2, 4–9, 11–12, 14–15, 17, 19–24.
- Прочитаны все строки W, включая комментарии, данные, вспомогательные типы и завершения блоков. Общие участки сопоставлены с B и H по строкам, отдельно прочитаны старые варианты заменённых и удалённых фрагментов. Ниже номера строк без префикса относятся к W. За пределами пакета точечно прочитаны связанные вызовы, тесты, контракты и инварианты. Пакет содержит прикладной код. Точки входа, границы ответственности и проверки xUnit, относящиеся к нему, указаны по файлам.

| № | CSV | Путь | B | H | W | Байт W | SHA-256 W |
|---:|---:|---|---:|---:|---:|---:|---|
| 1 | 266 | `Services/AuthApi/Planora.Auth.Application/Common/Security/FrontendLinkBuilder.cs` | 1–12 | 1–12 | 1–12 | 518 | `bd3e9e510be8c9062fddf3992c78ebcfb863a4c070fb08ab8363757e5115babf` |
| 2 | 267 | `Services/AuthApi/Planora.Auth.Application/Common/Security/OpaqueToken.cs` | 1–24 | 1–24 | 1–24 | 638 | `3c006b4930d0cd90262f8a667ba20c1ac4772cf6b68bfea3b3cf642da0a4d02a` |
| 3 | 268 | `Services/AuthApi/Planora.Auth.Application/DependencyInjection.cs` | 1–32 | 1–32 | 1–32 | 1128 | `13b49294cf5a3bb435395ac5d9bc871027a474398b26b7c16705a9b6a1ef9077` |
| 4 | 269 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Commands/Login/LoginCommand.cs` | 1–12 | 1–12 | 1–12 | 487 | `32fa152ab4052c96936725534b2cec50dff644d76c53727d1ddad220aabf4450` |
| 5 | 270 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Commands/Logout/LogoutCommand.cs` | 1–7 | 1–7 | 1–7 | 207 | `3d538855fc79a5421df314529a2b97a0d79c2a569881bc110e65cd551d4f33a8` |
| 6 | 271 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Commands/RefreshToken/RefreshTokenCommand.cs` | 1–7 | 1–7 | 1–7 | 244 | `10984b277462e36fdec9f0f2daaa5de5ee48e8d6e5bc3135a2378ccfb0725933` |
| 7 | 272 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Commands/Register/RegisterCommand.cs` | 1–13 | 1–13 | 1–13 | 596 | `4f171865a49707ea8bd16b8a93f2043fd8af0bb9a44f74e1970eba6105001feb` |
| 8 | 273 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Commands/RequestPasswordReset/RequestPasswordResetCommand.cs` | 1–7 | 1–7 | 1–7 | 243 | `53d8e690f8ffe3252fd006f34701fc18f12c410f3a085ed3dd92200a5c97fbfe` |
| 9 | 274 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Commands/ResetPassword/ResetPasswordCommand.cs` | 1–9 | 1–9 | 1–9 | 370 | `a7b0f85524c3fd7b9ce634a180278e213b81680d15f3547b29c3820fe39e757f` |
| 10 | 276 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Handlers/Logout/LogoutCommandHandler.cs` | 1–75 | 1–74 | 1–74 | 2861 | `0d9aaf831973fd3cdeac7611a330a18692c9c7d9ebc6bef4c662d4725c25600d` |
| 11 | 279 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Handlers/RequestPasswordReset/RequestPasswordResetCommandHandler.cs` | 1–95 | 1–95 | 1–95 | 4016 | `4025117d27ac4e1564e01a066c355c13a0d1ba487353884f5cdbfcc962d8487a` |
| 12 | 280 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Handlers/ResetPassword/ResetPasswordCommandHandler.cs` | 1–118 | 1–112 | 1–112 | 5126 | `621d053f6fe5deb33379886dcba249ddd1cd650e114a82fc3f26536ccb3d383b` |
| 13 | 281 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Handlers/ValidateToken/ValidateTokenQueryHandler.cs` | 1–87 | 1–87 | 1–87 | 3214 | `932bb79110cd8eedf9b282a09e50b8c6ad307941528d2dbfc8c0de6322e5d05e` |
| 14 | 282 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Queries/ValidateToken/ValidateTokenQuery.cs` | 1–7 | 1–7 | 1–7 | 244 | `7fba0376336e54e3f6258dae50b281dd679b94b31b552672462fa19096728b98` |
| 15 | 283 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Response/CsrfTokenResponse.cs` | 1–22 | 1–22 | 1–22 | 763 | `0b9490ca7c4a7ef0058cd7f13c4b52ec4178db0b09f6a32713efcfab94af2676` |
| 16 | 284 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Response/Login/LoginResponse.cs` | 1–15 | 1–15 | 1–15 | 643 | `754775d4c736bc4a992649fa742ed95b2191d1939961d35f2215ac904956a753` |
| 17 | 285 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Response/Register/RegisterResponse.cs` | 1–18 | 1–18 | 1–18 | 621 | `cc28f1be5367aa1314a0058578171f28b54c2c759ac1dc333ed4d5b6c1dc16f2` |
| 18 | 286 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Validators/Login/LoginCommandValidator.cs` | 1–24 | 1–24 | 1–24 | 999 | `41e7ddb319d17b8f0ffd390f6fc02a8b68db6fa9777f7850d827c1eb11990d3e` |
| 19 | 287 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Validators/Logout/LogoutCommandValidator.cs` | 1–16 | 1–16 | 1–16 | 550 | `8bf8ac8cc625871c2ea565522002637eccc3dcf627e7aceefd8d7f2d47585c5c` |
| 20 | 288 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Validators/RefreshToken/RefreshTokenCommandValidator.cs` | 1–13 | 1–13 | 1–13 | 462 | `03f847370f15cc9071e24cf7ac53266e48e73308b56fc9b5f6e5ef7f234689d3` |
| 21 | 289 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Validators/Register/RegisterCommandValidator.cs` | 1–38 | 1–38 | 1–38 | 2103 | `d8edb92f86ae3e44d9efc50aa26d110febbb82128f5ef48eb69503b4a13f0eec` |
| 22 | 290 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Validators/RequestPasswordReset/RequestPasswordResetCommandValidator.cs` | 1–15 | 1–15 | 1–15 | 643 | `5182562ef4ce5e108aa69383c2173f31aa659abc53e5f048ca324224831d038d` |
| 23 | 291 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Validators/ResetPassword/ResetPasswordCommandValidator.cs` | 1–28 | 1–28 | 1–28 | 1403 | `ed26532040d30798995f1ce19a4a7ab8fbc35028db7b880ebfddb5c7e2476bcb` |
| 24 | 292 | `Services/AuthApi/Planora.Auth.Application/Features/Authentication/Validators/ValidateToken/ValidateTokenQueryValidator.cs` | 1–13 | 1–13 | 1–13 | 445 | `fc47321de4e7f913a3c9621a62cf2defe1849381771a3d16d0f714dcd744d409` |
| 25 | 293 | `Services/AuthApi/Planora.Auth.Application/Features/ClientErrors/ClientErrorReport.cs` | 1–30 | 1–30 | 1–30 | 1229 | `01e00447daa0c9af900ed3c4d2090838c3b3e2f23c9ca9101191a94c2e44a19d` |

### Точные участки изменений

Слева и справа указаны включительные номера строк сравниваемых версий. ∅ означает вставку или удаление. Одинаковые скобки и атрибуты на границах сопоставлены по тексту. История B → H в порядке изменений для каждого файла — №10 `9e30dbd3` · №11 `2e8fc53d` · №12 `2e8fc53d`, `c1ed5707`.

| № | Переход | Старые → новые строки |
|---:|---|---|
| 10 | B → H | 55–62 → 55–61 |
| 11 | B → H | 70 → 70 |
| 12 | B → H | 45–46 → 45, 51–53 → 50, 56–57 → 53, 90–96 → 86–90, 99–100 → 93–94, 103–106 → 97, 110 → 101, ∅ → 108–110 |

№10 заменил изменение загруженной сущности на условный TryRevokeAsync. №11 отказался от полного Update отслеживаемой записи. №12 заменил безусловное изменение и очистку на TryResetPasswordAsync и ClearExpiredPasswordResetAsync, передал callback до фиксации, выделил общий отказ и пропускает исключение отмены. Проблема F1 с уведомлением после записи была возможна и в B:90–110. В W новых текстовых изменений в пакете нет. За пределами пакета проверены границы INV-OWN-2, INV-AUTH-1–3 и роли точек входа. У AuthenticationController.cs:206 выход требует пользователя, у 43,86,142,250,288,319,348 операции явно допускают анонимный вызов. Сами модели не устанавливают полномочия.

## Выводы и основания

### READ-027-F1 · P2 · Смена пароля зафиксирована, форма сообщает об ошибке

№12:85–105. AuthUnitOfWork.cs:129–155,295–328 возвращает изменённого пользователя после транзакции. Затем SendPasswordChangedNotificationAsync может завершиться исключением отправителя (EmailService.cs:44–49,127–155). Общий catch вернёт RESET_PASSWORD_ERROR, AuthenticationController.cs:352–363 преобразует его в 400. В frontend/src/app/auth/reset-password/page.tsx:92–113 форма не перейдёт в done. Повтор при уже очищенном значении (User.cs:230–231) попадёт в INVALID_TOKEN. ResetPasswordCommandHandlerTests.cs:307–318 вызывает исключение до записи. Проверить исключение почтового мока после успешной фиксации и отделить исход уведомления от результата изменения. Учесть обещание отправки на странице:148–149.

### READ-027-F2 · P2 · Сообщаемый срок сдвигается при каждом чтении

№13:67–76 вычисляет ExpiresAt как текущее время плюс полный интервал из TokenService.cs:82–83. Сам срок был назначен при выпуске в TokenService.cs:47. При повторном чтении того же действующего значения через несколько минут DTO сообщает более поздний момент. AuthenticationController.cs:270 возвращает этот DTO. AuthLifecycleHandlerTests.cs:510–525 проверяет только будущее время. Сопоставлять дату с фактическим сроком исходного результата стандартной библиотеки, проверить постоянство при двух чтениях. В frontend/src/store/auth.ts:124–126 используется отдельный источник, поэтому влияние на таймер браузера не установлено.

### READ-027-F3 · P3 · Фото задано обработчиком входа, но отсутствует в HTTP-ответе

№16:9, LoginCommandHandler.cs:232 и AuthenticationController.cs:88,129–138. Тип ответа декларирует ProfilePictureUrl, а проекция пропускает поле. frontend/src/app/auth/login/page.tsx:123–131 передаёт его в setAuth. В frontend/src/store/auth.ts:129–142 при отсутствии значения используется прежнее фото того же пользователя. При первом входе его может не быть. Продолжительность эффекта до отдельной загрузки профиля не проверялась. Закрепить проекцию непустого фото и явного null в AuthenticationControllerTests.cs:90–173, сохранив отдельный состав тела ответа по INV-AUTH-2.

### READ-027-F4 · P3 · Последнее полученное письмо не обязательно содержит актуальную ссылку

№11:66–79 и User.cs:253–261. Для двух запросов A и B сохранение A → B возможно при завершении отправки B → A. В единственном текущем поле останется B, позднее полученная ссылка A уже не соответствует записи. При сбое второй отправки после записи пользователь может получить только устаревшее письмо. Существующие проверки замены в AuthPasswordResetPostgresTests.cs:91–94,127 касаются состояния записи. Проверить управляемую очередность завершения отправок на подменах и согласовать подсказку формы повторной отправки. Нейтральный ответ о запросе сохранять.

### READ-027-F5 · P3 · Отмена обработана по-разному в соседних командах

№10:66–70, №11:88–91 и №13:79–83 перехватывают также OperationCanceledException. Если зависимость отреагирует на отмену, получатся соответственно LOGOUT_ERROR, Success и TOKEN_VALIDATION_ERROR. №12:101 исключает отмену из общего catch. Развести в тестах отменённый токен вызова и самостоятельную ошибку зависимости. Согласовать распространение отмены, сохраняя обычные нейтральные ответы. Доставка ответа отключившемуся клиенту из кода не следует.

### READ-027-F6 · P3 · Тест адаптера gRPC получает роли из мока, реальный DTO их не задаёт

№13:70–77 не заполняет Roles из TokenValidationDto.cs:15. AuthGrpcService.cs:44–50 при null выдаёт пустой список. AuthGrpcServiceTests.cs:31–61 подставляет уже заполненную коллекцию. AuthLifecycleHandlerTests.cs:510–525 проверяет другие поля. Различие наблюдаемо на уровне контракта данных. Уточнить ожидаемый состав ответа и связать реальный обработчик с адаптером на синтетической модели. Использование ролей клиентами этого RPC не установлено.

## Разбор по файлам

**1. `FrontendLinkBuilder.cs`** · FrontendLinkBuilder строит две ссылки с нормализованной основой и экранированием значения. 7–8 вызывает №11:73, 10–11 — RegisterCommandHandler:126, ChangeEmailCommandHandler:99 и ResendEmailVerificationCommandHandler:68. Маршруты соответствуют страницам auth/reset-password и auth/verify-email. FrontendLinkBuilderTests:8–39 проверяет слеши, пустую основу и результат Uri.EscapeDataString. Ввода-вывода нет.

**2. `OpaqueToken.cs`** · OpaqueToken централизует представление значений в ссылках и преобразование строк для сопоставления. 8–17 Generate через стандартные библиотеки, 19–23 Hash сначала убирает окружающие пробелы. Используют PasswordResetTokenService:19,29, регистрация, смена адреса и VerifyEmailCommandHandler:25. OpaqueTokenTests:7–36 проверяет формат и повторяемость. Рассмотрена только совместимость.

**3. `DependencyInjection.cs`** · AddAuthApplication регистрирует порядок обработки запросов, валидаторы и карты текущей сборки. 8–22 Program.cs:31 вызывает регистрацию MediatR, затем 24–30 добавляют FluentValidation и AutoMapper. ValidationBehavior.cs:47 может завершить запрос до обработчика. DependencyInjectionContractTests:281,367–376 проверяет регистрации. Прямые вызовы Handle в тестах не воспроизводят весь конвейер.

**4. `LoginCommand.cs`** · LoginCommand разделяет обязательные поля, необязательный второй шаг и выбор сохранения сеанса. 5–10 AuthenticationController.Login:90–100 через MediatR и №18 передаёт поля LoginCommandHandler. Возвращается доменный Result с №16. В LoginCommandHandlerTests:85–199 проверены отказы и успешный вход. Данных между вызовами record не хранит.

**5. `LogoutCommand.cs`** · LogoutCommand допускает отсутствие значения и описывает запрос идемпотентного выхода. 3–6 AuthenticationController:218–228 выбирает источник перед №19 и №10. Вызов есть также в AuthGrpcService:135–140. AuthenticationControllerTests:231–279 проверяет приоритет источников. Пустое значение обрабатывается отдельно от неверного формата.

**6. `RefreshTokenCommand.cs`** · RefreshTokenCommand представляет внутренний обмен из контроллера с ответом TokenDto. 3–6 AuthenticationController:147–159 заканчивает запрос без cookie кодом 204 до создания команды. Иначе №20 и RefreshTokenCommandHandler. AuthenticationControllerTests:175–229 и AuthLifecycleHandlerTests:351–479 покрывают обновление и ошибки. Сам record не упорядочивает запросы.

**7. `RegisterCommand.cs`** · RegisterCommand связывает пять полей формы с доменным результатом регистрации. 5–11 frontend/src/app/auth/register/page.tsx:37–53,92–99 передаёт в AuthenticationController:47–53 оба поля подтверждения и имена. См. №21, №17. AuthLifecycleHandlerTests:28–201 проверяет дубликат, сохранение и отправку. Конфликт записи относится к обработчику.

**8. `RequestPasswordResetCommand.cs`** · RequestPasswordResetCommand передаёт один адрес для нейтрального ответа о запросе письма. 3–6 вызывают страницы forgot-password:64 и sent:73 через AuthenticationController:291–299. Проверка №22 предшествует №11. RequestPasswordResetCommandHandlerTests:19–69 проверяет прямой вызов и пропуск выдачи. Параллельные команды не имеют общей очереди.

**9. `ResetPasswordCommand.cs`** · ResetPasswordCommand несёт значение ссылки, новое значение и подтверждение для формы. 3–8 frontend/src/app/auth/reset-password/page.tsx:92–96 отправляет все три поля через AuthenticationController:352–356. №23 сравнивает заполненное подтверждение, №12 использует первые два поля. ResetPasswordCommandHandlerTests:17–105,321–330 разделяет выполнение и валидацию.

**10. `LogoutCommandHandler.cs`** · Выход различает отсутствие значения, неактивную сессию и условный отзыв текущей записи. 7–23 зависимости, 25–50 ранние успешные выходы, включая несовпадение владельца. 52–64 TryRevokeAsync журналирует только фактический отзыв. 66–71 исключение даёт LOGOUT_ERROR. AuthSessionHandlerTests:24–82, AuthSingleSessionRevocationPostgresTests:36–40,111–137 описывают повтор, гонку и отмену на уровне репозитория. См. F5.

**11. `RequestPasswordResetCommandHandler.cs`** · Запрос письма сначала сохраняет изменённые поля, а затем вызывает почтовый сервис. 10–32 зависимости. 34–64 Email.Create, поиск и состояние. 66–86 срок, сохранение, ссылка и отправка. 88–92 общий нейтральный ответ при ошибке. UserRepository:16–19 загружает отслеживаемый объект. RequestPasswordResetCommandHandlerTests:75–123 и AuthPasswordResetPostgresTests:127 закрепляют обычный сценарий и старый снимок. См. F4, F5.

**12. `ResetPasswordCommandHandler.cs`** · Сброс условно меняет данные и различает устаревший запрос, отказ проверки и ошибку выполнения. 7–35 зависимости. 37–54 поиск и условная очистка. 56–83 отказы с полем NewPassword. 85–90 условная операция, 92–105 уведомление и обработка ошибок без поглощения отмены, 109–110 общий INVALID_TOKEN. ResetPasswordCommandHandlerTests:17–318 и AuthPasswordResetPostgresTests:36–94,103 проверяют повтор и замену записи. См. F1.

**13. `ValidateTokenQueryHandler.cs`** · ValidateTokenQueryHandler различает отрицательный DTO и сбой зависимости, время результата отсчитывает от чтения. 7–23 внедрение сервисов. 25–65 отсутствие результата, пользователя или блокировка дают Success с IsValid=false. 67–77 положительный DTO. 79–84 сбой даёт TOKEN_VALIDATION_ERROR. AuthLifecycleHandlerTests:482–532 оценивает обе ветви. См. F2, F5.

**14. `ValidateTokenQuery.cs`** · ValidateTokenQuery служит общим запросом для HTTP и gRPC с разным отображением результата. 3–6 AuthenticationController:253–270 и AuthGrpcService:27–50 вызывают №13 после №24. AuthenticationControllerTests:380–455 проверяет выбор источника, AuthGrpcServiceTests:31–108 подставляет DTO. Это два самостоятельных теста адаптеров.

**15. `CsrfTokenResponse.cs`** · CsrfTokenResponse хранит строковое значение и срок в секундах, совпадающий с текущим ответом. 3–20 AuthenticationController:322–343 явно устанавливает 3600 и часовой срок. AuthenticationControllerTests:478–497 ищет имена полей и параметры cookie. Соответствие двух конкретных значений и единиц в этом тесте не сравнивается. См. INV-AUTH-3.

**16. `LoginResponse.cs`** · LoginResponse передаёт поля пользователя и сеанса, публичная проекция не включает фото. 3–13 LoginCommandHandler:226–237 заполняет DTO. AuthenticationController:106–138 использует срок для RememberMe и строит свой объект. AuthenticationControllerTests:90–173 проверяет два режима. Срок этой модели относится к обновлению сеанса. См. F3.

**17. `RegisterResponse.cs`** · RegisterResponse исключает внутреннее поле из JSON и несёт дату окончания сеанса. 5–16 RegisterCommandHandler:110–119 формирует ответ. AuthenticationController:66–82 отдельно формирует cookie и проекцию. AuthenticationControllerTests:28–88 проверяет сериализацию модели и результата контроллера. См. INV-AUTH-2.

**18. `LoginCommandValidator.cs`** · Валидатор входа проверяет адрес, обязательность пароля и оба формата необязательного кода. 7–21 №3 применяет к №4 перед обработчиком. AuthValidatorTests:66–83 проверяет длины 5/6/7 и пропуск. Условия дальнейшей проверки в сервисе не входят в контракт формы.

**19. `LogoutCommandValidator.cs`** · Валидатор выхода проверяет минимальную длину только при непустом значении. 7–13 №5 до №10. LogoutCommandValidatorTests:8–41 отличает отсутствие, допустимую длину 20 и короткое значение. Вызов обработчика напрямую с коротким примером не проходит через этот валидатор.

**20. `RefreshTokenCommandValidator.cs`** · Валидатор обновления требует непустое значение после формирования команды. 7–11 №6, AuthValidatorTests:97–113 проверяет отсутствие. Не следует смешивать с выходом контроллера до MediatR при отсутствии cookie, который проверяет AuthenticationControllerTests:217–229.

**21. `RegisterCommandValidator.cs`** · Валидация регистрации согласует обязательность полей, длины, подтверждение и алфавит имён. 7–12 адрес, 14–25 длина 8–128 и совпадение подтверждения, 27–35 имена до 100. Сопоставлено с №7, AuthValidatorTests:17–64 и формой register:37–53. Уникальность адреса проверяется позже.

**22. `RequestPasswordResetCommandValidator.cs`** · Адрес для запроса сброса проверяется на заполнение, формат и предел 255 до обработчика. 7–13 №8, AuthValidatorTests:84–95. Ошибка правила завершается в ValidationBehavior, нейтральный ответ №11 на исключение Email.Create относится к следующему этапу.

**23. `ResetPasswordCommandValidator.cs`** · Валидация сброса сравнивает подтверждение только при его заполнении, форма требует оба поля. 7–19 обязательность и формат, 21–25 условное равенство. ResetPasswordCommandHandlerTests:321 и форма reset-password:43–51. Прямое создание №9 без подтверждения допускается текущим серверным условием. Это различие контрактов, отдельного требования изменить API не найдено.

**24. `ValidateTokenQueryValidator.cs`** · Проверка входного значения запроса отличается от отрицательного результата проверки в сервисе. 7–11 NotEmpty для №14. AuthValidatorTests:97–113 и AuthenticationControllerTests:435–455 наблюдают разные этапы. Мок посредника возвращает заданную ошибку, реальный конвейер для пустой строки может закончиться до №13.

**25. `ClientErrorReport.cs`** · ClientErrorReport связывает пять видов клиентских событий с текстом, путём и временем. 3–14 назначение и виды, 16–29 обязательные и необязательные поля. frontend/src/lib/client-errors.ts:20,77 отправляет маршрут и ISO-дату. ClientErrorsControllerTests:28–128 проверяет Report, отказ и запись. Проверка границ вынесена в READ-028 №1.

## Проверки и ограничения

- Локальное чтение, статус Git по области, проверка предка, история, получение исходных объектов через `git cat-file --batch`, сопоставление текстов, размеров, SHA-256 и физических строк CSV. Диапазоны в JSON проверены отдельно по числу переводов строк B с учётом последней строки без LF. Общие документы, продукт, тесты и трекеры не редактировались.
- Внешние тесты сопоставлены по исходникам, без их запуска. Названия файлов без пути даны относительно проекта Auth либо соответствующего проекта тестов. Приоритеты отражают последствия для пользователя и интеграций. Основание вывода — конкретный путь по коду. Условия возникновения и реальная частота различаются.
- Активных проверок, сборок, запусков тестов, сетевых запросов, обращения к сервисам и данным, чтения секретных конфигураций не было. Выводы касаются функциональной корректности, обработки ошибок и совместимости контрактов. Расписание потоков, тайминги, SQL и поведение инфраструктуры в работе не подтверждены. Предложенные проверки не выполнялись.
