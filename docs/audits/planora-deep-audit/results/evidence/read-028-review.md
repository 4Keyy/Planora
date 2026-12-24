# READ-028 · Клиентские ошибки, заявки, дружба и снимки gRPC

24.12.2026 · `F:/Projects/Planora` · Полностью прочитаны 25/25 файлов. База — 815 строк, контрольный HEAD — 798, рабочее дерево — 798. P2 — подтверждённое расхождение результата и состояния при описанном условии. P3 — устойчивость выдачи, обработка ошибок и границы тестов. Совпадающие выводы READ-074 обозначены как тот же дефект, без удвоения приоритетов.

## Снимок и границы чтения

[Пакет READ-028](../../evidence/continuation-batches.json#L472) занимает строки 472–504, список путей 476–500. [Индекс](../../02_FILE_AUDIT_INDEX.csv#L294) — строки 294–318. Каждый путь встретился ровно один раз, порядок совпал. На момент сверки статус у всех `NEEDS_DEEP_REVIEW`. Предшествующие проходы по номерам файлов — `inventory-only` №1–25. В `%TEMP%/planora-read-028.json` поле lines хранит только включительный диапазон 1-N из Git B.

- B — `dc6b1781a24d43d967c418de30acda10fcafb8f9`. Размеры и SHA-256 по CSV совпали у 15 исходных файлов побайтно. Для остальных совпадение с индексом проверено по варианту исходного текста B с другими окончаниями строк (LF/CRLF), включая имеющийся на диске вариант, если текст одинаков. Размеры Git → индекс в байтах — №2 231 → 238, №4 231 → 238, №6 213 → 220, №8 223 → 230, №10 378 → 390, №15 1457 → 1463, №18 573 → 588, №19 258 → 265, №21 450 → 463, №22 322 → 332.
- H — `91786f0ff6c86912103ea5615831131f5ee0f2a9`, потомок B. W — файлы на диске при одной контрольной сверке. Таблица содержит необработанные байты и SHA-256 W. Только окончания строк между H и W различаются у №2, 4, 6, 8, 10, 15, 18–19, 21–22.
- Прочитаны все строки W, включая комментарии, данные, вспомогательные типы и завершения блоков. Общие участки сопоставлены с B и H по строкам, отдельно прочитаны старые варианты заменённых и удалённых фрагментов. Ниже номера строк без префикса относятся к W. За пределами пакета точечно прочитаны связанные вызовы, тесты, контракты и инварианты. Пакет содержит прикладной код. Точки входа, границы ответственности и проверки xUnit, относящиеся к нему, указаны по файлам.

| № | CSV | Путь | B | H | W | Байт W | SHA-256 W |
|---:|---:|---|---:|---:|---:|---:|---|
| 1 | 294 | `Services/AuthApi/Planora.Auth.Application/Features/ClientErrors/ClientErrorReportValidator.cs` | 1–39 | 1–39 | 1–39 | 1387 | `1b42ae33a8f59cddd498c65fdb55824f955a3263c4999b811179bfa3b4cb2d74` |
| 2 | 295 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/AcceptFriendRequest/AcceptFriendRequestCommand.cs` | 1–7 | 1–7 | 1–7 | 238 | `3b9354e98df93f9eac66a9face8480776a226c2526c8f78388ea0da1699cdb08` |
| 3 | 296 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/AcceptFriendRequest/AcceptFriendRequestCommandHandler.cs` | 1–72 | 1–72 | 1–72 | 3168 | `0d9b3c23dac2d4e50bb5c8224cbdbd3c8b1d14531e49c5e4e4ce9782df415d8a` |
| 4 | 297 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/RejectFriendRequest/RejectFriendRequestCommand.cs` | 1–7 | 1–7 | 1–7 | 238 | `cf539bcc4ed942b791dfd417823975a8bb0040d13e8b7f910e8894bb48b8a7b5` |
| 5 | 298 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/RejectFriendRequest/RejectFriendRequestCommandHandler.cs` | 1–56 | 1–56 | 1–56 | 2406 | `bc47007337377ca33aa2ab9a6a2ae977b1614ade6192d4d453ec8d476d6f298a` |
| 6 | 299 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/RemoveFriend/RemoveFriendCommand.cs` | 1–7 | 1–7 | 1–7 | 220 | `64d5a494c9752e5c9537fb4102e40924c6f5512e44c94d5bb8e7479349a14f73` |
| 7 | 300 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/RemoveFriend/RemoveFriendCommandHandler.cs` | 1–69 | 1–69 | 1–69 | 3067 | `a83a1fca0ac3fa4fbe695414d0adee4f89b921332e0861585c279a2b966cdd65` |
| 8 | 301 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/SendFriendRequest/SendFriendRequestCommand.cs` | 1–7 | 1–7 | 1–7 | 230 | `1c955c7f66f69c261b8263a06ce2f3c12ea7baae9193feb783863f5505e0da1e` |
| 9 | 302 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/SendFriendRequest/SendFriendRequestCommandHandler.cs` | 1–91 | 1–82 | 1–82 | 3971 | `9a514ee557cfcead18c6116b1778457cceef0011ba99bb0e0244f7213da0c0d6` |
| 10 | 303 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/SendFriendRequest/SendFriendRequestCommandValidator.cs` | 1–12 | 1–12 | 1–12 | 390 | `48b1961a772872d54e57c3c1f03f1dbdfc71d96ea104bdc62e62c8dea4f106d6` |
| 11 | 304 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/SendFriendRequestByEmail/SendFriendRequestByEmailCommand.cs` | 1–5 | 1–5 | 1–5 | 229 | `afc8e27d4f5cc6c60e8c42acb76fbc6bda72fce3da5e9919aab77b26fa0fe083` |
| 12 | 305 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/SendFriendRequestByEmail/SendFriendRequestByEmailCommandHandler.cs` | 1–96 | 1–88 | 1–88 | 3507 | `06dd3ddd022d4ff15d2aaf82f04987e70e235379b353447bc63ab66d88f2aa04` |
| 13 | 306 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Commands/SendFriendRequestByEmail/SendFriendRequestByEmailCommandValidator.cs` | 1–12 | 1–12 | 1–12 | 521 | `fcaf203a6ba323ac16c0a3efd229e619abb4d4babd038569998bf256c5e04686` |
| 14 | 307 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/AreFriends/AreFriendsQuery.cs` | 1–7 | 1–7 | 1–7 | 236 | `eaa1b05fa5143291e9d59f82f703070dba33a7af802b812748d33f68bfae6a1d` |
| 15 | 308 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/AreFriends/AreFriendsQueryHandler.cs` | 1–34 | 1–34 | 1–34 | 1463 | `8599919d3e2efa7fcf300062bd8cbd0084f6a53729402bd8d466248925f215ff` |
| 16 | 309 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriendIds/GetFriendIdsQuery.cs` | 1–7 | 1–7 | 1–7 | 231 | `b3e10ec5ab314a6b2ebc098cfa23e22e7ce26726516488cd3f7bf893bbb6b221` |
| 17 | 310 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriendIds/GetFriendIdsQueryHandler.cs` | 1–30 | 1–30 | 1–30 | 1103 | `7bdbaa683c4d42e41aecd7faeffea8cbb31a7e726a63392daa49559b3a8fbc19` |
| 18 | 311 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriendRequests/FriendRequestDto.cs` | 1–15 | 1–15 | 1–15 | 588 | `70e452014efeeb3624fb424586f0e6ca54798dde9866ee94b844d49f103ff6bd` |
| 19 | 312 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriendRequests/GetFriendRequestsQuery.cs` | 1–7 | 1–7 | 1–7 | 265 | `104213e1ef951fb74a8ae5794654d6763c66dc0eabb445754b87960076622d5c` |
| 20 | 313 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriendRequests/GetFriendRequestsQueryHandler.cs` | 1–88 | 1–88 | 1–88 | 3944 | `deacc67052d5eef47158c580da7a5bec483c29d7ed053f20bf345ac6e3b752e1` |
| 21 | 314 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriends/FriendDto.cs` | 1–13 | 1–13 | 1–13 | 463 | `858db205ff39ec704832f318421df99076ab78a688d6cc80ef3cdb324cb761df` |
| 22 | 315 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriends/GetFriendsQuery.cs` | 1–10 | 1–10 | 1–10 | 332 | `de7ce18262ced54e49086d5cdc7535a5feeae128283c37d8e93e2ba95a7d237d` |
| 23 | 316 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriends/GetFriendsQueryHandler.cs` | 1–99 | 1–99 | 1–99 | 4506 | `e98853440ebdde05a5d6b590a2a82332f288fc329fd95fcfb74cbc86ca8fc52d` |
| 24 | 317 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriendships/GetFriendshipsQuery.cs` | 1–5 | 1–5 | 1–5 | 265 | `a672794605147ef0118a7d03a72ddf3d7bd2a126925abed8e3a3af03fb21a4aa` |
| 25 | 318 | `Services/AuthApi/Planora.Auth.Application/Features/Friendships/Queries/GetFriendships/GetFriendshipsQueryHandler.cs` | 1–20 | 1–20 | 1–20 | 1119 | `3cc50a5abb1d6cb9b5eb8c1d9ab3ff3ba9d0a2b8d37f0ed9d2ea2d1a8ea88eba` |

### Точные участки изменений

Слева и справа указаны включительные номера строк сравниваемых версий. ∅ означает вставку или удаление. Одинаковые скобки и атрибуты на границах сопоставлены по тексту. История B → H в порядке изменений для каждого файла — №9 `f505ebf2` · №12 `f505ebf2`.

| № | Переход | Старые → новые строки |
|---:|---|---|
| 9 | B → H | 11 → ∅, 19 → ∅, 26 → ∅, 60–68 → ∅, 70–71 → 58–62, 83 → 74 |
| 12 | B → H | 11 → ∅, 19 → ∅, 26 → ∅, 68–71 → 65–67, 75–78 → ∅, 90 → 82 |

В B №9:60–71 и №12:68–78 читали состояние пары и отдельно сохраняли новую заявку. В H оба обработчика вызывают TryCreatePendingAsync без локального контекста и пропускают OperationCanceledException. FriendshipRepository.cs:12–52 упорядочивает два Id, в транзакции ждёт блокировку пары, отдельным чтением проверяет Accepted и Pending, при отсутствии добавляет запись, при выходе отсоединяет кандидата. AuthFriendshipPostgresTests.cs:23–62,87–119,153–162 описывает встречные и однонаправленные заявки, отмену, повтор и сохранённую отклонённую связь. Фактическое исполнение не проверялось. Изменение не объединяет прежние дубли. H и W совпадают по тексту.

FriendshipsController.cs:16 требует пользователя. Инициатор изменений берётся из контекста, решения по заявке принадлежат адресату. Контрольная документация — docs/INVARIANTS.md:41–47,63–65 и docs/architecture.md:138,348,370. Ссылки на профиль ниже относятся к frontend/src/app/(app)/profile/page.tsx.

## Выводы и основания

### READ-028-F1 · P2 · Удаление уже сохранено, сбой отправки возвращает ошибку без повторной доставки из Auth

№7:41–65 сохраняет изменение на строке 50 и напрямую вызывает IEventBus на 56–58. Регистрация BuildingBlocks.Infrastructure/DependencyInjection.cs:74 ведёт к RabbitMqEventBus.cs:58–111, где ошибка может выйти наружу. При сбое до доставки нет записи для повтора в этом обработчике. Для единственной связи следующий вызов уже попадёт в NOT_FRIENDS либо отсутствие. FriendshipsController.cs:104–113 выдаст 400, профиль:1103–1111 в ветке ошибки не обновит список. На стороне Todo обработка события начинается в FriendshipRemovedEventConsumer.cs:35–39. Это уже описанное отступление от INV-COMM-3 в docs/architecture.md:370. Проверить отказ отправки после записи, повтор и согласованный ответ. Использовать имеющийся Auth outbox с постановкой в ту же транзакцию и проверкой отката. Фактическое состояние брокера не исследовалось.

### READ-028-F2 · P2 · Одно успешное удаление оставляет вторую принятую связь

№7:41–50 запрашивает одну запись через FriendshipRepository.cs:59–65 (FirstOrDefaultAsync). Friendship.cs:80–88 меняет только этот объект. Для набора из AuthAcceptedFriendshipsCanonicalizationTests.cs:58–89 две встречные строки приняты, после одного удаления вторая по-прежнему входит в №15:22–31, №23:34–41 и №25:9–16. Даже после 204 и сообщения Friend removed профиль при перечитывании снова получит друга. Проверить оба порядка и оба направления, завершать действующие связи пары согласованно с одним событием. Встречаемость таких исторических пар не измерялась.

### READ-028-F3 · P2 · Список, Id и снимок расходятся для одной исторической пары

Тот же случай, что READ-074-F1. №17:18–27 сохраняет повторные Id. №23:39–66 обходит первоначальный список Id, хотя UserRepository.cs:76–84 уже исключил дубли для чтения пользователей. Поиск First дважды возьмёт дату одной и той же первой строки. В №23:75 TotalCount завышен, №25:12–16 возвращает один элемент. Профиль:689–693 принимает страницу как есть, frontend/src/hooks/use-friends.ts:29–49 отдельно убирает повторы через Map. Согласовать канонизацию до подсчёта и пагинации, сохранив разницу между обязательным FriendsSince и допускающим null AcceptedAt. Проверить одинаковые даты, оба порядка и размер страницы 1.

### READ-028-F4 · P3 · Смещение страницы может выйти за диапазон int

Тот же случай, что READ-074-F2. №22:6–8, №23:74–80 и PaginationParameters.cs:9–22. Номер ограничен снизу, размер сверху. Произведение двух int может переполниться. При отрицательном результате Skip в памяти вернёт начало списка, при проверяемой арифметике исключение попадёт в QUERY_FAILED. GetFriendsPagingTests.cs:20–66 этот диапазон не рассматривает. Вычислять смещение в long и до приведения сравнивать с количеством записей, проверять пустую дальнюю страницу и корректный TotalCount.

### READ-028-F5 · P3 · Повторная работа растёт быстрее объёма выдачи

№23:34–66 загружает весь список и пользователей до разбиения. Для n уникальных связей с найденными пользователями n поисков First делают суммарно n(n+1)/2 проверок строк, так как Id обходятся в порядке исходного списка. Хук use-friends.ts:28–49 запрашивает страницы последовательно. В №15:18–29 для ответа да/нет также читаются все принятые связи, хотя IFriendshipRepository.cs:13 и FriendshipRepository.cs:87–94 уже содержат AreFriendsAsync. Проверить эквивалентность на обеих ориентациях и пустом результате, строить проекцию одним обходом до сортировки. Задержка не измерялась.

### READ-028-F6 · P3 · Конкурирующие решения по заявке сводятся к общей ошибке

№3:38–47,64–68 и №5:33–42,48–52. Если другая вкладка уже решила заявку, повторный переход из состояния вне Pending выбрасывает доменное исключение (Friendship.cs:42–63). При одновременном сохранении у Friendship задан контроль версии в AuthDbContext.cs:48–53. Оба вида конфликта попадают в общий отказ. Профиль:1082–1100 предотвращает повтор в текущей вкладке, при отказе показывает сообщение без загрузки актуального состояния. Проверить потерю актуальности между чтением и сохранением, различать конфликт и сбой зависимости, перечитывать состояние после конфликта. Двойная фиксация не установлена.

### READ-028-F7 · P3 · Отмена чтения теряется в части адаптеров и обработчиков

№15:22–25 и №17:18–21 передают полученный токен в репозиторий, но AuthGrpcService.cs:153,200 вызывает Send(query) без context.CancellationToken. Снимок на строке 172 передаёт токен. №3:64, №5:48, №7:62, №20:80 и №23:91 перехватывают отмену как общую ошибку, в отличие от №9:74 и №12:82. AuthGrpcServiceTests.cs:170–226 допускает любой токен. Сверить передачу одного токена и отдельно проверить отмену до записи и после фиксации. После фиксации учитывать F1.

### READ-028-F8 · P3 · Предикат пути рассчитывает на непустую ссылку после проверки обязательности

№1:33–37. При null в модели и продолжении цепочки FluentValidation после NotEmpty вызов StartsWith обращается к отсутствующей строке. ClientErrorsController.cs:37–40 ожидает результат валидации. Клиент client-errors.ts:73 подставляет корневой путь, ClientErrorsControllerTests.cs:87–105 использует строковые варианты. Применимость к HTTP зависит от этапа привязки и режима остановки правил, фактический ответ не утверждается. Проверить валидатор напрямую на null и пустой строке, гарантировать обычную ошибку поля.

## Разбор по файлам

**1. `ClientErrorReportValidator.cs`** · ClientErrorReportValidator согласует пять видов сообщений, пределы текста и формат пути с клиентом. 9–18 виды, 20–31 имя, сообщение 1000, стек 8000 и digest, 33–37 путь 300. frontend/src/lib/client-errors.ts:22–25,44–52,73–77 формирует данные READ-027 №25. ClientErrorsController.cs:35–58 явно вызывает ValidateAsync и даёт 400 или 202. ClientErrorsControllerTests:28–128. См. F8.

**2. `AcceptFriendRequestCommand.cs`** · Команда принятия передаёт Id заявки, личность действующего пользователя берётся отдельно. 1–7 FriendshipsController:74–83 создаёт №2 из параметра маршрута, отправляет в №3. FriendshipsControllerTests:182–194 захватывает значение. Общего изменяемого состояния у record нет.

**3. `AcceptFriendRequestCommandHandler.cs`** · Принятие доступно адресату, сохранение предшествует бизнес-событию и ответу. 9–27 зависимости. 29–43 текущий пользователь, поиск и адресат. 45–62 Friendship.Accept, Update, SaveChangesAsync, журнал. 64–68 общий ACCEPT_FAILED. FriendshipDomainTests:32–67 и FriendshipHandlerTests:168–195,224–248,351–382 проверяют роли, переход и исключения. См. F6, F7.

**4. `RejectFriendRequestCommand.cs`** · Команда отклонения связывает идентификатор заявки с результатом отказа или успеха. 1–7 FriendshipsController:89–98 создаёт №4 и передаёт в №5. FriendshipsControllerTests:196–208 проверяет Id, выбор адресата остаётся в обработчике.

**5. `RejectFriendRequestCommandHandler.cs`** · Отклонение проверяет адресата, изменяет ожидающую заявку и сохраняет контекст. 7–22 зависимости. 24–38 AUTH_REQUIRED, FRIENDSHIP_NOT_FOUND и FORBIDDEN. 40–46 Friendship.Reject, Update и сохранение. 48–52 общий REJECT_FAILED. FriendshipHandlerTests:197–210 проверяет статус, отдельный дополнительный SaveChangesAsync не утверждается. См. F6 и READ-074-F6.

**6. `RemoveFriendCommand.cs`** · Удаление адресуется другому участнику по FriendId, без Id конкретной связи. 1–7 FriendshipsController:104–113 создаёт №6 для №7. FriendshipsControllerTests:210–222 сопоставляет значение. Семантика пары существенна при нескольких строках. См. F2.

**7. `RemoveFriendCommandHandler.cs`** · Удаление изменяет одну принятую связь и после сохранения напрямую публикует событие. 12–30 зависимости. 32–46 пользователь, поиск и статус. 48–60 Remove, Update, SaveChangesAsync и PublishAsync. 62–66 общий REMOVE_FAILED. FriendshipHandlerTests:212–221,249–257,384–388 проверяет успех, отсутствие и сбой поиска. Отказ публикации не подставлен. См. F1, F2.

**8. `SendFriendRequestCommand.cs`** · Команда отправки по идентификатору описывает получателя без отдельного поля отправителя. 1–7 FriendshipsController:43–51 передаёт в №10 и №9. FriendshipsControllerTests:151–164 проверяет Id. При успехе ответ указывает действие GetFriendRequests, состояние определяется обработчиком.

**9. `SendFriendRequestCommandHandler.cs`** · Создание по Id различает существующую дружбу и ожидающий запрос в результате единой операции. 9–27 зависимости. 29–55 текущий пользователь, CanAddFriends, исключение себя и поиск адресата. 57–62 TryCreatePendingAsync с двумя явными кодами. 64–78 журнал, SEND_FAILED, отмена распространяется. FriendshipHandlerTests:23–57,126–166,369–374. Гонки разобраны в разделе изменений.

**10. `SendFriendRequestCommandValidator.cs`** · Валидатор команды по Id исключает пустой Guid до поиска пользователя. 5–9 NotEmpty в конвейере READ-027 №3. UserAccountCommandValidatorTests:34–45 проверяет оба варианта. Существование получателя и совпадение участников относятся к №9.

**11. `SendFriendRequestByEmailCommand.cs`** · Команда отправки по почте принимает строковый адрес и возвращает общий Result. 1–5 FriendshipsController:57–69 направляет её через №13 в №12. FriendshipsControllerTests:166–180 проверяет передачу строки. В профиле:1015–1024 успех сопровождается условным пояснением.

**12. `SendFriendRequestByEmailCommandHandler.cs`** · Отправка по адресу сохраняет нейтральный результат для пропуска и повтора заявки. 9–27 зависимости. 29–47 пользователь и возможность отправки. 49–63 Email.Create, поиск, пропуск отсутствующего и себя. 65–80 TryCreatePendingAsync, при наличии статуса нет нового события. 82–86 SEND_FAILED без поглощения отмены. FriendshipHandlerTests:59–124 и AuthFriendshipPostgresTests:23,87–119.

**13. `SendFriendRequestByEmailCommandValidator.cs`** · Проверка почтовой команды отделяет неверный ввод от нейтрального ответа при отсутствии адресата. 5–11 заполнение, формат и предел 255 до №12. Проверки прямого Handle в FriendshipHandlerTests:63–124 обходятся без MediatR. Отдельного теста с именем этого валидатора в просмотренных тестах не найдено.

**14. `AreFriendsQuery.cs`** · AreFriendsQuery задаёт два Id и ожидает Result с логическим значением. 1–7 AuthGrpcService:193–207 создаёт этот запрос для №15. HTTP-метод FriendshipsController:188–213 использует №16. AuthGrpcServiceTests:199–226 проверяет передачу и отказ RPC.

**15. `AreFriendsQueryHandler.cs`** · Проверка пары читает весь список принятых связей одного участника и ищет вторую сторону. 9–16 репозиторий. 18–31 обе ориентации пары, результат Any. Ошибки чтения уходят вызывающему коду, переданный токен используется. FriendshipHandlerTests:322–349 покрывает наличие и отсутствие. См. F5, F7.

**16. `GetFriendIdsQuery.cs`** · GetFriendIdsQuery используется двумя HTTP-действиями и отдельным методом gRPC. 1–7 FriendshipsController:152–177,188–213 и AuthGrpcService:147–163. Возвращаемый список в HTTP завёрнут в value. FriendshipsControllerTests:91–149 и AuthGrpcServiceTests:170–197 проверяют разные способы отображения ошибок.

**17. `GetFriendIdsQueryHandler.cs`** · Список Id проецирует противоположную сторону каждой принятой связи без группировки. 9–16 зависимость, 18–27 чтение с токеном и ToList. Исключения передаются адаптерам. FriendshipHandlerTests:322–349 проверяет одну связь. В HTTP при исключении предусмотрен пустой ответ, в gRPC явно обработан Result.Failure. См. F3, F7.

**18. `FriendRequestDto.cs`** · DTO запроса различает Id заявки, Id пользователя и время отправки. 3–13 №20:65–75 заполняет контакт, имя, необязательное фото, дату и строку статуса. frontend/src/types/auth.ts:163 и профиль:1953,1975,1985,2021 используют friendshipId для строки и действий. FriendshipHandlerTests:294–320 проверяет Id второй стороны.

**19. `GetFriendRequestsQuery.cs`** · Запрос ожидающих заявок по умолчанию выбирает входящее направление. 1–7 FriendshipsController:133–142 передаёт Incoming в №20. Профиль:695–700 запрашивает направления двумя вызовами. FriendshipsControllerTests:46–73 проверяет передачу false. Между чтениями возможна смена статуса.

**20. `GetFriendRequestsQueryHandler.cs`** · Обработчик заявок фильтрует направление до пакетного чтения профилей и пропускает отсутствующих. 7–22 зависимости. 24–36 контекст и Pending. 38–57 вычисление второй стороны, один GetByIdsAsync. 59–78 сборка №18, дата с заменой на CreatedAt. 80–84 QUERY_FAILED. FriendshipHandlerTests:294–320,363–367 проверяет направление и сбой. Порядок исходной выборки не закреплён.

**21. `FriendDto.cs`** · FriendDto содержит Id пользователя и обязательную дату начала дружбы. 3–11 №23:58–66 заполняет контакт и фото, FriendsSince получает AcceptedAt или CreatedAt. frontend/src/types/auth.ts:159 ожидает строковую дату. Это отдельное представление от допускающего null №24. FriendshipHandlerTests:260–292 проверяет Id и почту.

**22. `GetFriendsQuery.cs`** · GetFriendsQuery задаёт номер страницы 1 и размер 10 по умолчанию. 6–8 FriendshipsController:118–128 формирует запрос. Нормализация выполняется в №23 при обработке. GetFriendsPagingTests:20–66 проверяет большой размер, последовательные страницы и нули. См. F4.

**23. `GetFriendsQueryHandler.cs`** · Список друзей собирается целиком перед разбиением и устойчиво сортируется по дате и Id для уникальных пар. 8–23 зависимости. 25–46 контекст, Accepted и загрузка пользователей. 48–67 поиск связи и проекция №21. 69–89 нормализация, TotalCount и страница. 91–95 QUERY_FAILED. GetFriendsPagingTests:41–106 использует разные даты и одну перестановку. См. F3–F5, F7.

**24. `GetFriendshipsQuery.cs`** · Контракт снимка допускает неизвестное историческое время принятия. 3–5 неизменяемые FriendshipInfoDto и GetFriendshipsQuery. AuthGrpcService:166–190 сохраняет отсутствие Timestamp. AuthFriendshipsSnapshotContractTests:24–36,79–114 проверяет дескрипторы, передачу отмены, дату и неверный аргумент.

**25. `GetFriendshipsQueryHandler.cs`** · Снимок сводит встречные строки к одному другу и сохраняет неизвестную либо самую раннюю дату. 3–10 чтение Accepted по Id из запроса с токеном. 11–18 GroupBy второй стороны, любой null имеет приоритет над Min. Ошибка чтения распространяется наружу. AuthAcceptedFriendshipsCanonicalizationTests:18–52,58–89 проверяет обе ориентации и неизменность двух записей. AuthFriendshipsSnapshotContractTests:38–77 проверяет фильтрацию.

## Проверки и ограничения

- Локальное чтение, статус Git по области, проверка предка, история, получение исходных объектов через `git cat-file --batch`, сопоставление текстов, размеров, SHA-256 и физических строк CSV. Диапазоны в JSON проверены отдельно по числу переводов строк B с учётом последней строки без LF. Общие документы, продукт, тесты и трекеры не редактировались.
- Внешние тесты сопоставлены по исходникам, без их запуска. Названия файлов без пути даны относительно проекта Auth либо соответствующего проекта тестов. Приоритеты отражают последствия для пользователя и интеграций. Основание вывода — конкретный путь по коду. Условия возникновения и реальная частота различаются.
- Активных проверок, сборок, запусков тестов, сетевых запросов, обращения к сервисам и данным, чтения секретных конфигураций не было. Выводы касаются функциональной корректности, обработки ошибок и совместимости контрактов. Расписание потоков, тайминги, SQL и поведение инфраструктуры в работе не подтверждены. Предложенные проверки не выполнялись.
