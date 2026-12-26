# READ-058 · Карточка задачи, клавиатура и общие компоненты интерфейса

24.12.2026 · `F:\Projects\Planora` · Прочитаны полностью 25/25 файлов. В базе 4 458 строк, в HEAD и рабочем дереве по 4 437. Первыми стоит исправить завершение с клавиатуры без предупреждения и повторную обработку удерживаемого пробела. Продукт и общий индекс в этом проходе не изменялись.

## Снимок и границы чтения

Состав и порядок задаёт [continuation-batches.json](../../evidence/continuation-batches.json#L1352), строки 1352–1384. В [индексе](../../02_FILE_AUDIT_INDEX.csv#L1033) это строки 1033–1057. На входе у всех записей `NEEDS_DEEP_REVIEW`, `inventory-only`, пустые диапазоны. Ссылки на код ниже даны относительно `frontend/src`, на тесты — относительно `frontend/src/test`. Сокращения Dashboard, Tasks и архив обозначают `app/(app)/dashboard/page.tsx`, `app/(app)/tasks/page.tsx` и `app/(app)/tasks/completed/page.tsx`. Дополнительные файлы проверены по связанным фрагментам, в покрытие пакета они не включены.

Ветка `main`. B — `dc6b1781a24d43d967c418de30acda10fcafb8f9`. H — контрольный HEAD `2b5afbf25712923190c1e4710e2e37764aa38c54`. W — файлы на диске. По всем 25 путям снимок продолжения `4c0286827eb83fe953d615d224bd63078a776233`, начальный HEAD `28e0e58db965a206985d2b9d6531ea6cfd9b59fc` и H совпали. За время чтения менялись другие пути, в том числе страницы и тесты. Вызовы и номера строк относятся к проверенной рабочей копии. Внешние изменения не включены в вывод о тождестве 25 файлов.

Полностью прочитаны W и обе стороны различий B → H. Общие участки сопоставлены по содержимому. Проверены `git --no-optional-locks status --short` по путям, `git cat-file --batch`, `git log`, `git diff --numstat` и `git diff -U0`. В пакете нет staged и unstaged изменений. Для 21 файла размер и SHA-256 B совпали с индексом побайтно. Для №7, 16, 22, 25 оба значения совпали после представления LF как CRLF. Размеры Git blob и CSV соответственно 60 780 → 61 993, 4 365 → 4 488, 2 696 → 2 765 и 20 230 → 20 726 байт. У тех же четырёх H и W различаются только окончаниями строк. После приведения CRLF к LF совпали 25/25.

Переход B → H затронул три файла (+28/−49). Все координаты включительны.

- №5, `5c6e5576`, +25/−47. B 3, 8, 10, 32–36, 44–59, 61–62, 72–78 → H 3, 8, 10, 32–38, 47–48. Вместо отдельных состояний и добавления следующей страницы в начало поток получает ключ todoId и useCommentPages. B 87–88, 104, 117–118 → H 66, 82, 95 меняют обновление списка после записи. B 240–248 до сообщений → H 307–316 после сообщений. Убрано предварительное продвижение номера страницы при ошибке, повторная загрузка блокируется на время запроса. SHA-256 исходного blob `afc390db7c138b42f182699f063116eead0ea7e9f87a5c6c77c3f24d9cb0c658`.
- №7, `2099a23d`, +2/−1. B 522 → H 522–523. На время ожидания, для завершённой карточки и при наведении на контрол whileHover сохраняет цель с y=0 для обработки ухода указателя. B 523–1213 → H 524–1214. SHA-256 исходного blob `a27a91fd77b0e0f8f650f0884f35ece122592add1ca401a44635ab23cacc4ca7`.
- №20, `fe6089d9`, +1/−1. Строка 19 добавляет maxFrameDisplacement=40 в параметры useHeightTransition. SHA-256 исходного blob `e769fb0a02c90dccf7f801da2d6017696499d2efba30bf5eb720ef589e595c54`.

Таблица включает пустые строки. Байты и контрольные суммы W взяты до нормализации. В отдельном JSON поле `lines` содержит полный диапазон B в формате `1-N` для исходного индекса.

| № | Путь | B | H | W | Байт W | SHA-256 W |
|---:|---|---|---|---|---:|---|
| 1 | `frontend/src/components/todos/keyboard-hints.tsx` | 1–309 | 1–309 | 1–309 | 13188 | `3b994a1d7e0d4643c9aa9671148b6bc0bf93c7ed0e4e47ea6d4806997d3cbdb4` |
| 2 | `frontend/src/components/todos/plate-placeholder.tsx` | 1–30 | 1–30 | 1–30 | 1006 | `acee1a9e95ce4a242949b16cf49084b31273a55122c3e7f2b4d6b9aeafb0d1ce` |
| 3 | `frontend/src/components/todos/plate.ts` | 1–19 | 1–19 | 1–19 | 1073 | `66aaf3e54702863bc6ba4f67d7ecf92bba57c2d6e4fe11bfb3505a05f639568f` |
| 4 | `frontend/src/components/todos/quick-filter-bar.tsx` | 1–140 | 1–140 | 1–140 | 7168 | `4d3dc52cdea8e1e5ce0171ea5a9d64190c7b256847789fae7e24f678e87d173f` |
| 5 | `frontend/src/components/todos/task-comments.tsx` | 1–376 | 1–354 | 1–354 | 13871 | `f7fcb3213998cc65b10846eecfcee7e4e04910ecfeb8fc034398444b61c38b28` |
| 6 | `frontend/src/components/todos/task-deletion-badge.tsx` | 1–61 | 1–61 | 1–61 | 2320 | `caf17f14c14065d853bc832ed6db5293a002dcd6c08a0f302c06f68fbf13e06e` |
| 7 | `frontend/src/components/todos/todo-card.tsx` | 1–1213 | 1–1214 | 1–1214 | 62091 | `d4564139a8a24ad65633af6ce159db1ba586ac344e3cfe596db876761d196237` |
| 8 | `frontend/src/components/todos/todo-skeleton.tsx` | 1–27 | 1–27 | 1–27 | 1233 | `6fb7e62a897e82433d8a89be3b0b62ce69128256f31945dea42d102e915bd446` |
| 9 | `frontend/src/components/todos/worker-join-button.tsx` | 1–102 | 1–102 | 1–102 | 3661 | `8290ec1bac41b7b6209e17aa4d7c2e47ea2e10b00184f2db851dd6c2b33d7568` |
| 10 | `frontend/src/components/ui/audience-motion.tsx` | 1–310 | 1–310 | 1–310 | 12355 | `2e211fd6bb3dddee5099a649fab40f5ef73aabd6aba03d3930eee4a25e489ff6` |
| 11 | `frontend/src/components/ui/audience-ring.tsx` | 1–90 | 1–90 | 1–90 | 3706 | `35f6844ff4d380bcb952b70b2a7e9e37c0d87a508e94335018fb68a925466383` |
| 12 | `frontend/src/components/ui/autosave-indicator.tsx` | 1–81 | 1–81 | 1–81 | 2931 | `ceea1f9f18791040e40bd1181fe8566369380a96a6644feec318c03976458338` |
| 13 | `frontend/src/components/ui/avatar.tsx` | 1–102 | 1–102 | 1–102 | 3166 | `7ad45a045b385459ff3292202df212ac04bc54855aa773beb7ae593eafb6f758` |
| 14 | `frontend/src/components/ui/button.tsx` | 1–115 | 1–115 | 1–115 | 4735 | `4dcd20939a94f02ed9919a67f4d8a4f82bf621df0c3f8cd93c8ffff66cacad3b` |
| 15 | `frontend/src/components/ui/card.tsx` | 1–82 | 1–82 | 1–82 | 2064 | `2797ce13d3d3d4cb684ffc66f35e055ca4abf42503274f21d6e5e1fd505e776c` |
| 16 | `frontend/src/components/ui/confirm-dialog.tsx` | 1–123 | 1–123 | 1–123 | 4488 | `88a78d373d8bbd82ed7879a36813c44423ae412be83852b2eb2146ea0ad76932` |
| 17 | `frontend/src/components/ui/dropdown-menu.tsx` | 1–118 | 1–118 | 1–118 | 4772 | `5a8bc36ebf0e0433604f4649586ba5accfb57489224b5089f9c23956db88cf01` |
| 18 | `frontend/src/components/ui/field-label.ts` | 1–14 | 1–14 | 1–14 | 789 | `14890dfe1c1bf69f4781afb238b3a56e5746f10ac29c1227c4f464a3072b8865` |
| 19 | `frontend/src/components/ui/field.tsx` | 1–132 | 1–132 | 1–132 | 4601 | `5d63a64d2e4c37ae15151f597bccf0883ce6d927cb9b47a919f45b39fca36cfc` |
| 20 | `frontend/src/components/ui/height-glide.tsx` | 1–25 | 1–25 | 1–25 | 1200 | `19dba99570504a95ed3a2ea6cacfaef55096eaf88010361f7bc847a54c0bc84d` |
| 21 | `frontend/src/components/ui/icon-picker.tsx` | 1–193 | 1–193 | 1–193 | 6392 | `1cb68ee9a1a33edabdc57e955ce02e3dd5a1e4a9aaba0d33c1ec42702900744e` |
| 22 | `frontend/src/components/ui/ink-check.tsx` | 1–69 | 1–69 | 1–69 | 2765 | `afd8f0614d4cfe12e2682c27eae818e01320f6b0e3756c7720b87ce64abff7c0` |
| 23 | `frontend/src/components/ui/input.tsx` | 1–88 | 1–88 | 1–88 | 3429 | `2cacee361d572edcc3853c9fc01cb759b0db4c1dccaf9cf75b89ef38da6529c9` |
| 24 | `frontend/src/components/ui/key-legend.tsx` | 1–143 | 1–143 | 1–143 | 5427 | `95e6139d1a00f0897372d796f7dcbe5454dc6be845010a03fd0fb2051426e039` |
| 25 | `frontend/src/components/ui/masonry-columns.tsx` | 1–496 | 1–496 | 1–496 | 20726 | `df65729eae6e2d26b757f8be5f923e2869ba869aac1f41fbfabd81c4c1ec74e9` |

## Подтверждённые проблемы

### READ-058-F1 · P2 · Space и массовое завершение пропускают предупреждение об открытых подзадачах

**CONFIRMED по цепочке вызовов.** В [правиле завершения](../../../../features.md#finishing-a-task-with-unfinished-subtasks) 379–398 подтверждение предусмотрено для любого участника при наличии открытых шагов, пока он от него не отказался. [Таблица клавиш](../../../../features.md#the-keyboard-over-the-task-list) связывает Space с тем же действием. Для задачи в работе с `openSubtaskCount=2` и включённым предупреждением кнопка проходит через [TodoCard](../../../../../frontend/src/components/todos/todo-card.tsx#L332) 332–347,404–411,835–856,1151–1164. До согласия пользователя onComplete не вызывается. BranchFeed 735–747 также запрашивает подтверждение.

У видимой активной строки с фокусом вне вложенной кнопки [useListNavigation](../../../../../frontend/src/hooks/use-list-navigation.ts#L515) 515–537 вызывает onToggleComplete. Tasks 667–672 и Dashboard 643–649 отправляют его прямо в handleComplete (417–428 и 473–489). Tasks 968–986 последовательно вызывает тот же обработчик для выделенных строк. [useTaskActions](../../../../../frontend/src/hooks/use-task-actions.ts#L234) 234–275 выбирает статус или отметку читателя и учитывает уже завершившего задачу автора. Проверки подзадач на этом пути нет. Задача может уйти из активных без возможности выбрать продолжение работы. Действие самого сервера и состояние дочерних записей здесь не проверялись.

`components/todo-heavy-components.test.tsx` 259–304 проверяет кнопку и отказ от предупреждений. `hooks/use-list-navigation.test.tsx` 277,365 и `app/tasks-page-actions.test.tsx` 178–210 проверяют части пути независимо. Демонстрация `app/_landing/keyboard-console.tsx` 181–184 делегирует Space кнопке и имеет регрессию `app/keyboard-console-sandbox.test.tsx` 96–118. Для рабочих страниц нужен общий запрос подтверждения до записи, включая выделение. У активной карточки кнопка способна также взять задачу в работу, поэтому слепое повторение click изменило бы смысл Space. Проверить отмену без вызовов, согласие ровно один раз, opt-out, ноль шагов, личное завершение и повторное открытие.

### READ-058-F2 · P2 · Удержание пробела повторяет операцию и может завершить следующую строку

**CONFIRMED для вызовов хука, локальное воспроизведение.** У `TodoCard` 338,350,391,405,845 есть локальный pending. Ветвь Space в `hooks/use-list-navigation.ts` 363–369,515–537 его не читает и принимает `event.repeat`. Для цифр на 564 предусмотрено исключение повторов. В `use-task-actions.ts` 234–275 нет общей блокировки по id. Пока первая запись ожидает ответа, уходит второй вызов для той же строки. После исключения выполненной строки (Tasks 424 или Dashboard 477) эффект 291–303 оставляет курсор на занятом теперь другой строкой индексе.

В jsdom для [A,B] клавиша J, Space и повтор Space дали `A,A`. После явной подстановки [B] следующий repeat дал `B`, курсор оставался видим. Так одна удерживаемая клавиша может затронуть другую задачу. Это три обращения к обработчику, число принятых сервером изменений неизвестно. В `hooks/use-list-navigation.test.tsx` 991–996 удержание проверено для цифры. Нужен тест с отложенным первым ответом, исчезновением A и повтором до keyup. При повторе Space на активной строке сохранить подавление прокрутки, пропустить мутацию. Параллельное завершение с кнопки и клавиатуры защищать общим состоянием операции по id.

### READ-058-F3 · P2 · После отказа в Strict Mode карточка остаётся занятой

**CONFIRMED в изолированном React development StrictMode.** `frontend/next.config.js` 133 включает строгий режим. В `todo-card.tsx` 162–181,261–269 mountedRef начинается с true. Очистка эффекта ставит false, следующая установка его не восстанавливает. При повторном запуске эффекта для смонтированной карточки finally на 381–387 и 397–401 уже не снимает фазу. Сброс 303–306 зависит от id, варианта, статуса и факта участия. После ошибки, которую `use-task-actions.ts` 270–275,286–307 отображает и поглощает, эти значения могут не измениться. Кнопка 845–846 остаётся disabled и busy, обработчик открытия 529–530 тоже отказывает.

В минимальном компоненте с теми же хуками и завершающимся без смены props callback получены `completing/true`, `reopening/true`, `joining/true`. Без StrictMode все три результата `ready/false`. Reduced motion исключил задержки 360/260/280 мс. Это ограничено повторной установкой эффекта, частота в production неизвестна. `todo-card-reveal-intent.test.tsx` 88–110 проверяет другую блокировку. Восстанавливать флаг при установке эффекта и проверять повторную попытку после отказа под StrictMode для трёх действий.

### READ-058-F4 · P2 · Редактор категории подтверждает несохранённое значение

**CONFIRMED на контракте индикатора и хука.** [AutosaveIndicator](../../../../../frontend/src/components/ui/autosave-indicator.tsx#L17) 17–22,40–46 объявляет `All changes saved` либо `Couldn’t save — will retry`. `components/categories/category-dialog.tsx` 96–107,245–263,352–355 передаёт неизменённый статус и запрещает сохранение пустого обрезанного имени. В [useAutosave](../../../../../frontend/src/hooks/use-autosave.ts#L88) 88–109,112–124 после изменения во время debounce предыдущий saved сохраняется. Проверка невалидного значения на строке 93 завершает обработчик до смены статуса. В режиме редактирования можно стереть имя, изменить описание и продолжать видеть подтверждение сохранения. При закрытии 135–139 вызывается flush с той же валидацией.

Проверено с мемоизированным значением формы и задержкой по умолчанию 600 мс. После A → B был один вызов и статус saved. Пустое имя через 660 мс всё ещё давало saved при единственной записи B. После отказа для C получили error и за следующие 1 300 мс нового вызова не было. В catch нет расписания повторов. Повтор возможен при правке, flush, скрытии или выходе (126–132,147–178). `components/category-dialog.test.tsx` 251–266, `hooks/use-autosave.test.tsx` 55–106,143–165 и `components/autosave-indicator.test.tsx` 6–18 по отдельности не проверяют сохранённое → невалидное в редактировании. Следует снять saved при расхождении, явно сообщить об обязательном имени и указать реальное условие повтора после ошибки.

### READ-058-F5 · P3 · Занятая кнопка теряет доступное имя

**CONFIRMED на эквивалентной DOM-разметке.** [Button](../../../../../frontend/src/components/ui/button.tsx#L90) 90–109 ставит disabled и aria-busy, исключает spinner из доступного дерева и применяет invisible к единственной подписи. Установленный Tailwind в `lib/corePlugins.js` 677–679 задаёт visibility:hidden. В `app/auth/login/page.tsx` 339–341 нет отдельного aria-label. То же относится к созданию категории на 338–341. Для такой кнопки computeAccessibleName вернул `Sign in` до загрузки и пустую строку при загрузке. `components/ui.test.tsx` 28–47 проверяет busy и наличие узла, которое сохраняется и при потере имени. Сохранить доступную подпись при той же геометрии, проверять имя во время загрузки. Проверка со скринридером не выполнялась.

### READ-058-F6 · P3 · Ответ на правку одного комментария закрывает другой редактор

**CONFIRMED внутри TaskComments.** [Обработчик](../../../../../frontend/src/components/todos/task-comments.tsx#L75) 75–89 после await обновляет по id только A, затем безусловно сбрасывает общий editingId. На 257–275,284–289 блокируется Save, но остаются доступны переключение на B и ввод. Если начать править B, пока сохраняется A, успешный ответ A закрывает поле B. Повторное открытие на 288 загружает исходный текст B поверх черновика. Ключ todoId на 32–38 разделяет задачи, но оба комментария принадлежат одной.

Локально отложенный ответ A дал editingId=null при черновике B. В `worker-and-comments.test.tsx` 371–462 проверены одиночное редактирование, отмена и ошибка, а 529–577 относятся к страницам. Проверить смену редактора во время записи и повторное открытие того же id, связывать сброс с сеансом редактирования. В `frontend/src` найден лишь тестовый импорт TaskComments. Влияние на текущую BranchFeed не установлено.

### READ-058-F7 · P3 · Анимация выбранных связей остаётся активной вне экрана

**CONFIRMED по условиям запуска и очистки.** [AudienceLink](../../../../../frontend/src/components/ui/audience-motion.tsx#L214) 214,229–246 запускает отдельный animate с repeat:Infinity пока on, pulse и разрешено движение. Зависимости эффекта не включают видимость. `app/_landing/audience-console.tsx` 234–235,283,353 останавливает по onScreen часы дрейфа, но передаёт on по выбору и оставляет pulse=true по умолчанию. В `components/todos/audience/audience-map.tsx` 591–592,857–859,1192–1203 pulse зависит от орбиты и faint. При прокрутке за границу экрана выбранная связь остаётся смонтированной, значение travelling не меняется. При снятии выбора, reduce или размонтировании stop предусмотрен.

`components/audience-motion.test.tsx` 13–70,113–130 проверяет часы и импульс раздельно. Передавать видимость в условие импульса, сохраняя линию и выбор. Проверить остановку и единственный перезапуск с IntersectionObserver. Здесь установлен жизненный цикл эффекта, расход CPU, батареи и влияние на кадры не измерялись.

## Остальные наблюдения по файлам

**№1 · `keyboard-hints.tsx`**. KeyHintsDock сохраняет открытое состояние за модальным окном и подсвечивает команды. Space описан как завершение, проверка подзадач зависит от страницы (F1–F2). Dashboard 643–656,964. Группы 48–71, измерение и отключение ResizeObserver 114–124, возврат фокуса 99–104,126–138, Escape внутри региона 225–240, открытие полной карты 295. Скрытие сохраняет open. keyboard-hints.test.tsx 39–67,75–134 проверяет фокус, эхо, Escape и возврат панели.

**№2 · `plate-placeholder.tsx`**. CreatePlatePlaceholder и FilterPlatePlaceholder резервируют место до загрузки. У фильтра вторая строка скрывается на sm, оба блока скрыты от скринридера. Dashboard loading.tsx 55 и page.tsx 28, Tasks loading.tsx 14–15 и page.tsx 36. Строки 11–12,23–26 используют общую поверхность и ряд, без подписок и вводимых значений. Прямого импорта в src/test нет. Точный сдвиг макета не измерялся.

**№3 · `plate.ts`**. PLATE_SURFACE, PLATE_ROW и PLATE_ICON задают общие границы и размеры формы, заглушки и фильтра. Поведение и права остаются у вызывающей стороны. Константы 13,16,19 используются в create-todo-panel.tsx 35, plate-placeholder.tsx 1, quick-filter-bar.tsx 7. Ряд sm:h-20, значок 44 px при базовом rem 16 px. Событий нет. Косвенно quick-filter-bar.test.tsx 28–60, без утверждений о геометрии.

**№4 · `quick-filter-bar.tsx`**. QuickFilterBar разрешает выбранные ID через категории и ограничивает ряд четырьмя значками. Отсутствующие ID могут включить active с нулевым счётчиком, страницы фильтруют их заранее. Tasks 188–189,736–738 и архив 77–78,397–399 передают готовый выбор через use-category-filter.ts 28. Строки 44–51,75–110 считают известные категории, сброс делегирован onClear, клавиша F лишь показана. quick-filter-bar.test.tsx 28–86 проверяет открытие, сброс, переполнение и неизвестные ID. Старую находку READ-068 на этом основании не переношу.

**№5 · `task-comments.tsx`**. TaskComments перезапускает поток по todoId и делегирует страницы useCommentPages. Поздний успех редактирования A закрывает черновик B (F6). Найден только тестовый потребитель. 32–57 загрузка и прокрутка, 59–99 запись и ошибки, 135–195 описание для владельца, 221–300 системные и обычные строки, 307–350 пагинация и ввод. canComment скрывает ввод, автор правит своё, владелец видит удаление. use-comment-pages.ts 27–63,89–92 отбрасывает устаревшие ответы и сохраняет префикс при ошибке. У первого отказа нет отдельного индикатора. worker-and-comments.test.tsx 258–477,492–577,686–799.

**№6 · `task-deletion-badge.tsx`**. TaskDeletionBadge различает личное исчезновение и общее удаление в title и aria-label. При пустой или неверной дате ничего не рисует, обновление дня зависит от рендера. Архив 490–496 передаёт personal для отметки читателя. Строки 26–58 и utils/deletion-countdown.ts 35–55 считают локальные календарные дни, порог предупреждения 3 дня. Видимый текст deletes общий. Серверный срок здесь не меняется. task-deletion-badge.test.tsx 21–61 проверяет границы и личную подсказку.

**№7 · `todo-card.tsx`**. TodoCard разделяет открытие, скрытие, взятие и завершение. Страницы пропускают подтверждение и принимают повтор Space, в Strict Mode после отказа зависает pending (F1–F3). Dashboard 910–921, Tasks 804–821,893–899, архив 481–488 и демонстрации landing. 189–217 учитывают владельца, аудиторию, статус и заполнение. 250–273,295–326 ограничивают смену приоритета, передают фокус и снимают оптимистичное скрытие при reject. 529–548 открывают задачу и отмечают прочтение, 649–717 ограничивают удаление владельцем. 1170–1214 сравнивают ссылку, pending и курсор, игнорируют функции. todo-heavy-components.test.tsx 169–432, todo-card-priority-keys.test.tsx 68–104, todo-card-reveal-intent.test.tsx 51–110 и todo-card-notification.test.tsx 30–144.

**№8 · `todo-skeleton.tsx`**. TodoSkeleton выводит декоративную заглушку, в архиве без метаданных. Комментарий об отсутствии минимальной высоты расходится с текущей рейкой TodoCard. Dashboard 831, Tasks 750,880 и архив 421. 1–5 ссылаются на EYE_CORNER_MIN_BODY, тогда как todo-card.tsx 833 задаёт min-h-[106px] открываемой карточке. 7–27 не принимают данные задачи и не запускают запрос. todo-small-components.test.tsx 17 проверяет рендер, величина сдвига неизвестна.

**№9 · `worker-join-button.tsx`**. WorkerJoinButton скрыт от владельца, для участника выход важнее признака full. finally снимает pending, отклонение callback остаётся без локального сообщения. 26–38 прерывают всплытие и повторную обработку, 41–100 разделяют выход, заполненность и вступление. В src найден только worker-and-comments.test.tsx 58–223, включая второй клик. В самом TodoCard другая реализация.

**№10 · `audience-motion.tsx`**. У AudienceLink остановка часов дрейфа вне видимой области не отменяет отдельную бесконечную анимацию вдоль линии (F7). Размонтирование освобождает ресурсы. 27–60 ограничивают шаг времени и отключают наблюдение, 85–100 задают дрейф, 128–141 защищают расчёт при нулевой длине, 183–202 задерживают исчезновение, 217–265 управляют пружинами и импульсом. audience-motion.test.tsx 13–70,97–130 проверяет наблюдатель, паузу, геометрию, затухание и reduce.

**№11 · `audience-ring.tsx`**. AudienceRing использует общую redactionArc и скрывает декоративное содержимое. При reduce первый рисунок статичен, последующие обновления получают ненулевую длительность. audience-map.tsx 839, audience-console.tsx 270, sharing-ceiling.tsx 111. Строки 50–58,74–80,87. При reduce ветка duration возвращает DURATION_UI, 220 мс по lib/animations.ts 56 и design-tokens.ts 211. Фактическое движение SVG не измерялось. В src/test прямой проверки смены viewerCount на кольце не найдено.

**№12 · `autosave-indicator.tsx`**. AutosaveIndicator озвучивает переданный статус. При очистке имени категории остаётся All changes saved, после отказа повтор требует нового события (F4). 17–22,40–79 задают подпись, live region и смену значков. Записью управляет CategoryDialog 96–107,352. autosave-indicator.test.tsx 6–18 проверяет готовые статусы по отдельности.

**№13 · `avatar.tsx`**. Avatar откладывает разрешение URL до эффекта и после ошибки переходит к инициалам. Индексация UTF-16 может разрезать составной символ. Например, audience-console.tsx 172,426 и task-comments.tsx 113,239. 24–52 сбрасывают ошибку при смене src, 54–63 выбирают имя, email или U, 73–98 передают priority и onError. Между сменой props и эффектом состояние ещё хранит прежний URL. ui-wrappers.test.tsx 423–486 проверяет резервные значения, адреса и lazy. Смену ответа изображения в браузере не проверял.

**№14 · `button.tsx`**. Button блокирует повтор при loading, но скрывает единственную текстовую подпись вместе с её доступным именем (F5). asChild передаёт управление дочернему элементу. 76–88 отделяют Slot, 90–109 сохраняют размер и задают busy. Вызовы login/page.tsx 339–341 и category-dialog.tsx 338–341. ui.test.tsx 28–61 проверяет disabled, наличие текста в DOM, spinner и asChild.

**№15 · `card.tsx`**. Card и секции передают атрибуты и ref без собственной логики. CardTitle объявляет HTMLParagraphElement для фактического h3. 33–46 расходятся по типу и тегу. Вызовы Card и CardContent в todo-card.tsx 597,727 и импорт в category-card.tsx 8. ui.test.tsx 78 проверяет композицию. Ошибка компиляции или пользовательский сбой из-за ref не установлены.

**№16 · `confirm-dialog.tsx`**. ConfirmDialog сбрасывает отказ от будущих предупреждений при открытии и связывает заголовок и описание. После onConfirm сразу вызывает onClose. TodoCard 1151–1164 и BranchFeed 1906–1917. 35–43,73–89,94–119 передают Overlay фокус и закрытие, чекбокс локален. Обработчик синхронный по контракту, ожидание и сообщение об ошибке принадлежат вызывающему. ui-wrappers.test.tsx 89–183 и docs/features.md 221.

**№17 · `dropdown-menu.tsx`**. DropdownMenu согласует управляемое и локальное открытие. При уходе триггера за экран закрывает портал и подавляет возврат фокуса. 13–34,40–47,54–77 хранят ref и флаг восстановления. В управляемом режиме родитель должен принять onOpenChange. Прямые импорты в src только в тестах. ui-radix-and-icon.test.tsx 14 и dropdown-viewport.test.tsx 110–122.

**№18 · `field-label.ts`**. FIELD_LABEL_CLASS экспортируется из обычного модуля для серверных и клиентских потребителей. Это сохраняет строку класса при передаче через cn. 1–14 объясняют границу модулей. app/page.tsx 13 и field.tsx 4,71 используют один экспорт. field.test.tsx 107–120 сравнивает значение между модулями. Эффектов и изменяемого состояния нет.

**№19 · `field.tsx`**. Field связывает label, подсказку и ошибку через useId. Ошибка объявляется первой, реальная привязка требует передать свойства дочернему контролу. 39–67 описывают контракт, 83–129 задают htmlFor, aria-invalid, aria-describedby, required и alert. Дополнительная ссылка вне label. Login 218,298. field.test.tsx 13–102 проверяет уникальность, порядок, ошибку и скрытую подпись. Сохранение формы вне компонента.

**№20 · `height-glide.tsx`**. HeightGlide передаёт форме страницы ограничение шага 40 px и клип снизу, отключает переход при reduce. Вложенная сетка не анимирует высоту повторно. Dashboard 848–855,899–908. 15–24 делегируют наблюдение и отмену use-height-transition.ts 212–255,297–349. height-glide.test.tsx 22–39 проверяет spring, clip и reduce, use-height-transition.test.tsx 225–235 задаёт лимит самому хуку. Кадры реальной страницы не профилировались.

**№21 · `icon-picker.tsx`**. Категории используют ICON_PICKER_ITEMS, сам IconPicker в src найден в тестах. Кнопки именованы, выбранная помечена, скрытый триггер не получает фокус назад. 56–100,111–126 задают список и резервный Tag, 129–178 открывают портал и вызывают onIconSelect перед закрытием. category-look.tsx 8,195 берёт только данные. ui-radix-and-icon.test.tsx 36–51 и dropdown-viewport.test.tsx 103–110.

**№22 · `ink-check.tsx`**. InkCheck рисует контрастную заливку и штрих. При reduce обнуляет длительность и задержку, состояние и доступное имя остаются у кнопки. 24–65 задают разные токены ink и paper и скрывают графику от скринридера. TodoCard 845–856,909, импорты auth-chrome.tsx 7 и error-scene.tsx 8. Косвенно todo-heavy-components.test.tsx 169. Прямого теста времён штриха в src/test не найдено.

**№23 · `input.tsx`**. Input сохраняет ref и события формы, добавляет обёртку только для счётчика. Порог предупреждения 80%, значение синхронизируется через effect и onChange. 23–36,50–80. Profile 1355–1371 включает showCount. Для неконтролируемого поля defaultValue читается при инициализации, внешний reset без change требует отдельной проверки. ui-wrappers.test.tsx 15–44 проверяет разметку, blur, порог и ввод.

**№24 · `key-legend.tsx`**. KeyLegendRow озвучивает платформенные сочетания. useLitKey различает эхо действия и обычное нажатие, снимает слушателей и таймер через cleanup. 31–68,72–87,112–139. keyboard-hints.tsx 222,271 и keyboard-console.tsx 239. При повторе того же значения за 700 мс таймер продлится, ключ kbd останется тем же вопреки комментарию 90–93. keyboard-hints.test.tsx 75 и use-list-navigation.test.tsx 1043 проверяют эхо.

**№25 · `masonry-columns.tsx`**. MasonryColumns хранит DOM в порядке списка, размещает по измеренным высотам и после 180 мс покоя пересчитывает колонки. Наблюдатель и таймер очищаются. Dashboard 899–908, Tasks 796,886 и архив 472. 34–87 выбирают левую из колонок в пределах 24 px от минимума, 190–233 следят за текущими ключами и шириной, 260–361 разделяют restack и deal, 363–403 хранят позиции по ключу, 405–496 переключают CSS grid на transform. Без ResizeObserver после измерения изменения высот не отслеживаются. gap не включён в signature, у проверенных страниц постоянен. ui-wrappers.test.tsx 202–339 и masonry-deal.golden.test.ts 73–83.

## Проверки и воспроизведение

Сопоставлены названия и порядок 25 путей, размеры, SHA-256, диапазоны B/H/W, вызывающие компоненты, обработчики и целевые тесты. При проверке границ доступа учтён [INV-AZ-3](../../../../INVARIANTS.md#authorization--privacy). У скрытой задачи карточка использует визуальные признаки DTO. Ограничения интерфейса не доказывают серверную авторизацию. Код сервисов и живые данные этой проверкой не охвачены.

Локальные пробы выполнены последовательно в памяти через Node 24.22.3, React 19.3.1 и jsdom. Приведённый ниже сценарий читает указанные строки локальных файлов в `frontend`. В нём сняты типы через экспериментальный stripTypeScriptTypes, внешние эффекты заменены заглушками. Для F3 используются настоящие эффекты React и минимальная кнопка, для F5 — эквивалентная разметка с применённым стилем, для F6 — исходный обработчик с управляемым промисом. Для F2 и F4 загружены тела хуков. Замена списка после ответа смоделирована явно. У формы сохранена мемоизация объекта по имени, как в CategoryDialog. Если создавать новый объект на каждом рендере, смена статуса сама перевыставляет таймер и искажает проверку повтора.

Выполнять в отдельной PowerShell-сессии из корня на проверенном снимке, с установленными зависимостями и доступным Node 24. Признаки воспроизведения приведены в F2–F6.

```powershell
Set-Location -LiteralPath frontend
$n = (Get-Command node -All | Where-Object { $_.Source -like '*CodexPrimaryRuntime*' } | Select-Object -First 1).Source
$env:NODE_OPTIONS = ''
$env:NODE_DISABLE_COMPILE_CACHE = '1'
@'
import fs from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import {JSDOM} from 'jsdom'
import React,{useEffect,useRef,useState,act} from 'react'
const {window}=new JSDOM('<div id="root"></div>')
Object.assign(globalThis,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true})
const {createRoot}=await import('react-dom/client')
console.log(process.version, React.version)
const file=f=>fs.readFileSync('src/'+f,'utf8').split(/\r?\n/)
const s=file('components/todos/todo-card.tsx')
const snippet=(a,b)=>s.slice(a-1,b).join('\n')
const code=[snippet(162,163),snippet(169,170),snippet(177,181),snippet(261,269),snippet(303,306),snippet(349,402)].join('\n')
const Probe=Function('React','useEffect','useRef','useState',stripTypeScriptTypes(`return function Probe({variant,join}){
const todo={id:'a',status:'unchanged'},isWorkingOnThis=false,isVisibilityPending=false,intentTimerRef=useRef(null)
const shouldReduceMotion=true,haptic=()=>{},isOwner=true,onJoin=async()=>{},onComplete=async()=>{}
${code}
return React.createElement("button",{disabled:isCompletionPending,onClick:join?handleJoin:runCompletionToggle},completionPhase || "ready")
}`.replace('return function','function'))+'\nreturn Probe')(React,useEffect,useRef,useState)
for(const strict of [false,true])for(const mode of ['complete','reopen','join']){
 const root=createRoot(document.querySelector('#root'))
 const card=React.createElement(Probe,{variant:mode==='reopen'?'completed':'default',join:mode==='join'})
 await act(async()=>root.render(strict?React.createElement(React.StrictMode,null,card):card))
 const btn=document.querySelector('button')
 await act(async()=>btn.click())
 console.log(strict,mode,btn.textContent,btn.disabled)
 await act(async()=>root.unmount())
}
const {computeAccessibleName}=await import('dom-accessibility-api')
const btn=document.createElement('button')
btn.innerHTML='<svg aria-hidden="true"></svg><span>Sign in</span>'
document.body.appendChild(btn)
console.log('visible',computeAccessibleName(btn))
btn.disabled=true;btn.setAttribute('aria-busy','true');btn.lastElementChild.style.visibility='hidden'
console.log('busy',JSON.stringify(computeAccessibleName(btn)))
const rows=file('components/todos/task-comments.tsx')
let resolveA,editing='A',draft='a',timeline={items:[{id:'A'},{id:'B'}]}
const save=Function('updateComment','setTimeline','setEditingId',`
const todoId='t',editContent='a',submitting=false,setSubmitting=()=>{},setError=()=>{}
${stripTypeScriptTypes(rows.slice(74,89).join('\n'))}
return handleEditSave`)(()=>new Promise(r=>resolveA=r),fn=>timeline=fn(timeline),id=>editing=id)
const flight=save('A')
editing='B';draft='new B'
resolveA({id:'A',content:'a'})
await flight
console.log('edit after A',editing,draft,timeline.items)
globalThis.HTMLElement=window.HTMLElement
const source=f=>file(f).join('\n').replace(/^import .*|^export \{ isTextEntry \}/gm,'').replace(/^export /gm,'')
const {useListNavigation,useAutosave}=Function('React',`
const {useCallback,useEffect,useMemo,useRef,useState}=React, useReducedMotion=()=>true, echoKey=()=>{}, noteKeyboardAim=()=>{},priorityDigit=()=>null
${stripTypeScriptTypes(['lib/text-entry.ts','hooks/use-list-navigation.ts','hooks/use-autosave.ts'].map(source).join('\n'))}
return {useListNavigation,useAutosave}`)(React)
let ids=['A','B'],calls=[],nav
function List(){nav=useListNavigation({ids,enabled:true,onToggleComplete:id=>calls.push(id)});return null}
const formRoot=createRoot(document.querySelector('#root'))
const press=(key,repeat=false)=>act(async()=>document.body.dispatchEvent(new window.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,repeat})))
await act(async()=>formRoot.render(React.createElement(List)))
await press('j');await press(' ');await press(' ',true)
console.log(nav.activeId,nav.cursorVisible,calls)
ids=['B'];await act(async()=>formRoot.render(React.createElement(List)))
await press(' ',true)
console.log(nav.activeId,nav.cursorVisible,calls)
let status,saves=[]
function Form({name}){status=useAutosave({value:React.useMemo(()=>({name}),[name]),validate:data=>data.name.length>0,onSave:async d=>{saves.push(d.name);if(d.name==='C')throw Error('test')}}).status;return null}
const show=async name=>{await act(async()=>formRoot.render(React.createElement(Form,{name})));console.log(JSON.stringify(name),status,saves)}
const settle=async (ms=660)=>{await act(async()=>await new Promise(r=>setTimeout(r,ms)));console.log(ms,status,saves)}
await show('A');await show('B');await settle();await show('');await settle();await show('C');await settle();await settle(1300)
await act(async()=>formRoot.unmount())
window.close()
'@ | & $n --input-type=module -
```

Сборки, Vitest, TypeScript, Playwright, живые API, внешние действия и независимый повтор аудита не выполнялись. Упомянутые тесты прочитаны по связанным сценариям. Оценки P2/P3 отражают возможное изменение пользовательских данных, блокировку действия или ограниченный эффект в интерфейсе. Они не означают, что частота инцидентов измерена. Единственное изменение в checkout — этот отчёт. Отдельная выгрузка `%TEMP%\planora-read-058.json` оставлена владельцу общего индекса.
