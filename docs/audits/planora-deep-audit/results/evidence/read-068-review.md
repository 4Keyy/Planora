# READ-068 · Порядок задач, сохранённые фильтры и контракты frontend

15.12.2026 · `F:\Projects\Planora` · 16/16 файлов прочитаны полностью. В рабочей копии 1 940 строк, в baseline 1 938. Подтверждены два способа получить пустую страницу архива при наличии задач и зависимость восьми тестов сортировки от часового пояса. Исправления и обновление общего индекса не входят в эту проверку.

## Снимок и границы чтения

Состав и порядок взяты из [continuation-batches.json](../../evidence/continuation-batches.json#L1682) строк 1682–1705. При входе все 16 записей [индекса](../../02_FILE_AUDIT_INDEX.csv) имели статус `NEEDS_DEEP_REVIEW`, проход `inventory-only`, пустой диапазон. Ветка `main`. Начальный HEAD `888692b7b9cd38a4d2169aa94a952f991a4112b4`, контрольный HEAD `a6b59b54c0c96c31a338d6be8aa996fd2bf41319`. Параллельные изменения между ними не затронули 16 путей. По этим путям нет staged или unstaged diff.

Использованы `git status --short`, `git diff --numstat`, `git diff dc6b1781 -- <16 путей>`, `git ls-tree` и `git cat-file --batch`. Сравнение текстов после приведения CRLF к LF дало следующие результаты.

- От базы `dc6b1781a24d43d967c418de30acda10fcafb8f9` отличаются только строки 167–168 текущего `src/types/todo.ts`. Добавлены комментарий и необязательный `sourceSubtaskId?: string | null` в `TodoComment` (коммит `145eeea5`). Базовый файл занимает 7 960 байт, SHA-256 `22b67ee6183c334373024fd078b590aa558d64d2096bb4f032a61cc921800329`. Строки 1–166 общие, базовые 167–228 соответствуют текущим 169–230.
- Снимок продолжения `4c0286827eb83fe953d615d224bd63078a776233` совпадает по содержанию всех 16 файлов с проверенным кодом. У `src/test/types/todo.test.ts` есть разница окончаний строк с Git blob, исходная запись индекса совпадает с рабочими байтами. В таблице указаны SHA-256 файлов на диске без нормализации. Диапазоны включительны.

| Путь | База | Рабочая копия | Байт | SHA-256 рабочей копии |
| --- | --- | --- | ---: | --- |
| `frontend/src/test/quality/usability-contract.test.tsx` | 1–92 | 1–92 | 3433 | `2e5c297f9213b28599f02f47f0c21b0619fe2201017215567d86bb76dd68a70b` |
| `frontend/src/test/store/toast.test.ts` | 1–110 | 1–110 | 4170 | `a0ae44fc845ba5080d79604043be2324797a1bbeb2344ce43f677717d5fdd626` |
| `frontend/src/test/time-zone.ts` | 1–21 | 1–21 | 1029 | `f3393fa3dbc3a24c6a942d4172130ee75a5d738cd1b7a2a698488a29379e8026` |
| `frontend/src/test/types/todo.test.ts` | 1–51 | 1–51 | 1754 | `e3842b5a077d8317fc06488e0d0bf0dc73850ddba56e3d8af29e349d9fff1cef` |
| `frontend/src/test/utils/active-list-order.contract.test.ts` | 1–110 | 1–110 | 4632 | `0d14ecae2dcfab4859e96aedddc947b437ff1b449cb0d7a0e65adabc8eaa91ce` |
| `frontend/src/test/utils/category-filter.test.ts` | 1–79 | 1–79 | 2396 | `3482bd33211184ea817d3dc441428edcd9daa2b0cdfe76c522c588a62bfc3dab` |
| `frontend/src/test/utils/completion-window.test.ts` | 1–41 | 1–41 | 2019 | `70c4cb04e05abbccb8a08772b0fb7df519cfa64421eb9e51cb5d4ce5f82744fd` |
| `frontend/src/test/utils/deletion-countdown.test.ts` | 1–52 | 1–52 | 2369 | `4035c62f41c757d5e674e8921bbc57d5ed728bfc8f13ebc716f756bfd2370f19` |
| `frontend/src/test/utils/sort-tasks.golden.test.ts` | 1–45 | 1–45 | 2074 | `5a50cd6b52396ec0b8f798bfd40585b5a45dfaf2fea85f415bc1eb4e4e373761` |
| `frontend/src/test/utils/sort-tasks.test.ts` | 1–509 | 1–509 | 22155 | `c6310c88621bb807b0ade65b1990e719509ab1c08a9bcdc18d188c7b8aaf2f10` |
| `frontend/src/test/utils/todo-utils.test.ts` | 1–103 | 1–103 | 3396 | `b5bb34bf2ad4ccd1cfca6857b97decb51ba9afdbed996ae2af63c0acc706b681` |
| `frontend/src/types/todo.ts` | 1–228 | 1–230 | 8087 | `057437773a723156f4fb76dcda5bfe7adbb75d38735b5f62a4cc54dc641d3331` |
| `frontend/src/utils/category-filter.ts` | 1–45 | 1–45 | 1413 | `2105df502fb573a5a177ca7d933cdc348c431e14f440732630b9dd5b8c1f7643` |
| `frontend/src/utils/sort-tasks.ts` | 1–267 | 1–267 | 12770 | `a77d8ade42ff1bf61395888fa56b2498aec553c7fdeff1883c387eed010070e8` |
| `frontend/tailwind.config.ts` | 1–142 | 1–142 | 5804 | `1ea03c8f51bfa58e8139b1cf6950368da1abac0d2272abc95d5e53d9205609cf` |
| `frontend/tsconfig.json` | 1–43 | 1–43 | 747 | `91db340035e76465413dc0a268a017f267ba406ecdfc49149b05d956c9a38ea5` |

## Подтверждённые проблемы

### READ-068-F1 · P2 · Фильтр архива применяется после разбиения на страницы

**CONFIRMED в jsdom.** При 21 завершённой задаче и единственном совпадении на второй странице первая страница показывает 0 карточек и не объясняет, что произошло. Переход на следующую страницу при том же фильтре показывает нужную карточку. Счётчик и навигация продолжают учитывать весь результат запроса по датам.

- В `frontend/src/app/(app)/tasks/completed/page.tsx:41,100–101,154–170,185–205` запрос содержит `pageNumber`, `pageSize=20`, `isCompleted=true` и при наличии границы дат. Категории не входят в критерии запроса. Смена дат сбрасывает страницу, смена категории не сбрасывает.
- Строки 309–313 отбирают совпадения только среди полученных строк. На 421–444 условие пустого состояния смотрит на серверный `totalCount`, а сетка получает `visibleTodos`. Воспроизведение с сохранённым `["cat"]` и ответом 20 из 21 показало подпись `1 category`, пустую сетку и отсутствие сообщения. После Next page появился `task-one`.
- `GetUserTodosQuery.cs:7–11` принимает один `CategoryId`, интерфейс допускает несколько. `GetUserTodosQueryHandler.cs:67–70,140–156` учитывает категорию зрителя. `TodoRepository.cs:179,286–287` считает и ограничивает результат на сервере. Один выбранный ID и набор ID требуют согласованных правил. Выполнение SQL здесь не проверялось.

**Передача T11 и владельцу Todo API.** Для фильтра по всему архиву отбирать доступные зрителю задачи до подсчёта и пагинации, сбрасывать страницу на 1 и учитывать набор категорий при отбрасывании опоздавшего ответа. Если продукт предполагает фильтрацию только текущей страницы, явно обозначить это, показать сообщение и действие сброса при нуле совпадений. Правило охвата стоит уточнить в `docs/frontend.md:138–140`. Регрессия должна проверять 21 задачу, единственное совпадение за границей первой страницы и переключение фильтра при незавершённом запросе.

### READ-068-F2 · P2 · Неразрешимый сохранённый фильтр скрывает весь архив

**CONFIRMED в jsdom.** Два независимых входа в `todos-cat-filter:viewer` — `[null,7]` и `["deleted"]`. Каталог успешно загружен и содержит только `cat`. В обоих случаях на единственной странице из 20 задач отображались `0 categories`, 0 карточек и кнопка Clear category filter. После нажатия возвращались все 20 карточек и исчезал ключ. Утраты данных не было.

- `frontend/src/utils/category-filter.ts:14–36` отделяет ключи пользователей, но на строке 26 проверяется только форма массива. Приведение к `string[]` оставляет числа и null внутри. Тесты `src/test/utils/category-filter.test.ts:45–61` охватывают сломанный JSON, объект вместо массива и исключения Storage. Содержимое массива не проверяют.
- Валидная строка тоже может устареть. В `src/app/(app)/categories/page.tsx:182–195` удаление обновляет кеш категорий. Старый выбор восстанавливают `tasks/page.tsx:213` и `tasks/completed/page.tsx:122`. В `components/todos/quick-filter-bar.tsx:44–51,97–107` активность определяется длиной сохранённого массива, подпись — числом найденных категорий. Расхождение воспроизведено загрузкой уже устаревшего ключа. Удаление через реальный сервис не выполнялось.
- Активные задачи используют тот же отбор на `tasks/page.tsx:602–605`, но дают подсказку и сброс на 783–795. В архиве при положительном `totalCount` объяснения нет. В отличие от F1, при таком фильтре переходы по страницам не помогут.

**Передача T11/T13.** При чтении исключить нестроковые и пустые значения, устранить повторы. После успешного получения полного справочника того же пользователя сверить выбор с существующими ID. Не стирать выбор при загрузке, ошибке или смене пользователя до подтверждения данных. Проверить также смесь действительного и удалённого ID, поздний ответ и ручной сброс.

### READ-068-F3 · P3 · Восемь тестов сортировки зависят от TZ

**CONFIRMED на Node 22.18.0.** В UTC обе серии прошли 60/60. В `Pacific/Kiritimati` прошли 52/60. Причины различаются.

1. `src/test/utils/sort-tasks.test.ts:17,178,339,391` фиксирует 1 мая 2026 года в 12:00 UTC. В UTC+14 уже 2 мая, 02:00. Срок 2 мая становится сегодняшним. Падают два варианта на строке 212, три на 261 и один на 450. Например, в трёх группах получено `pending, working` вместо `working, pending`, потому что первая задача перешла в срочную группу.
2. `src/test/utils/sort-tasks.golden.test.ts:21–24,33,41` и `src/test/fixtures/golden-tasks.ts:5–13,23–25` строят сроки из местного времени, обычно 09:00. Для UTC+14 это предыдущая дата UTC. Строка 33 получает первым `u-working-today`, строка 41 — `r-held-opened`. Падают оба теста.
3. `src/lib/calendar-date.ts:25–36` и `src/utils/sort-tasks.ts:97–118,147–164` различают календарную дату срока в UTC и локальный день зрителя. Это соответствует `docs/frontend.md:115–120`. Доказан дефект фикстур. Оснований менять порядок продукта по этим падениям нет.

**Передача T13.** Фиксировать «сейчас» как полдень локального дня, а календарные сроки создавать через UTC-полночь нужной даты. Настоящие моменты создания и завершения оставить моментами. Проверять UTC, UTC+14 и зону западнее UTC, восстанавливая TZ после каждого случая. Пример раздельной подготовки дат есть в `active-list-order.contract.test.ts:34–45,84–93`.

## Остальные наблюдения по файлам

Пути ниже относительно `frontend/`. Тесты запускаются Vitest в jsdom. Утверждения о компонентах ограничены используемыми подменами. Код утилит выполняется синхронно, запросами и отменой управляют вызывающие страницы.

| Файл и строки | Роль, границы и проверенное поведение |
| --- | --- |
| `src/test/quality/usability-contract.test.tsx:6–36,38–92` | Подмены friends и API, управляемые часы, заголовок, aria-expanded, отсутствие самофокуса и доступные имена четырёх кнопок CreateTodoPanel. Заголовок первого теста обещает подсказку клавиши, проверка исключает Press. На 79–80 проверяется только перенос фокуса по B. Реальная вставка символа в поле этим тестом не доказана. |
| `src/test/store/toast.test.ts:7–110` | Восемь проверок Zustand store. Очистка и возврат таймеров, длительность, счётчик повторов, pause/resume, Undo без onDismiss, истечение, обновление по id и лимит. В тесте 82–89 проверено истечение. Ручное удаление из `components/ui/toast.tsx:162,242,323` и одновременные источники паузы этим случаем не покрыты. |
| `src/test/time-zone.ts:9–21` | Сохраняет начальные TZ и зону Intl при импорте. Восстанавливает имя до удаления изначально отсутствовавшей переменной. Среда процесса общая, параллельные смены в одном процессе не изолированы. Проверен также `quality/time-zone-helper.test.ts`. |
| `src/test/types/todo.test.ts:12–51` | Псевдонимы статусов, неизвестное значение и null, числовые приоритеты и Critical, два формата списка категорий. Проверка статуса не проверяет владение объектом. |
| `src/test/utils/active-list-order.contract.test.ts:11–45,47–110` | Читает `tests/fixtures/active-list-order.json` от cwd frontend. Эмулирует открытые, собственные скрытые и маскированные DTO, фиксирует зону и время, сравнивает прямой и обратный ввод. Владелец InProgress и зритель-исполнитель различаются. Реальное маскирование и запрос PostgreSQL этим прогоном не выполнялись. |
| `src/test/utils/category-filter.test.ts:7–79` и `src/utils/category-filter.ts:1–45` | Для отсутствующего пользователя чтение пустое и запись пропускается. Нет окна или Storage недоступен — безопасный возврат. Выбор раздельный по userId, подсказка Completed общая для браузера. Последняя запись замещает предыдущую. Хранилище не подтверждает права. См. F2. |
| `src/test/utils/completion-window.test.ts:4–41` | Пустой выбор, один день и интервал, локальные границы и суффикс Z. `tasks/completed/page.tsx:185–196` передаёт границы в API. Реализация `utils/completion-window.ts` включает последнюю миллисекунду. Тест проверяет часы, минуты и секунды, без проверки точности сервера и перехода DST. |
| `src/test/utils/deletion-countdown.test.ts:4–52` | Пропущенная и ошибочная дата, 30 суток до удаления, различение сегодня/завтра по местному календарю, нижняя граница 0. Это подсказка для `TaskDeletionBadge`. Фактическое удаление и настройки retention не проверялись. |
| `src/test/utils/sort-tasks.golden.test.ts:6–45` | Эталон 48 идентификаторов, неизменность входного массива, освобождение места после смены приоритета. Ограничение по времени в F3. |
| `src/test/utils/sort-tasks.test.ts:14–173,175–334,336–385,387–474,476–509` | Даты, статусы, приоритеты, видимость, аудитория, работа, стабильность, удержание при раскрытии и оценки высоты. Случаи с некорректными датами на 95–108 и 146–162 проверяют длину результата. Порядок ошибочных записей они не закрепляют. |
| `src/test/utils/todo-utils.test.ts:31–103` | Локальная очистка четырёх полей категории по null или пустому GUID. При откате удаления putBack учитывает прежний индекс, уже вернувшийся ID и не мутирует массив. Входной null для локального отображения не доказывает очистку по PUT. |
| `src/types/todo.ts:1–70,72–149,151–180,182–230` | Нормализация статусов, поля автора и зрителя, участники, ответы, параметры записи и отдельные признаки очистки. `sameUserId` исключает пустой GUID и сравнивает идентификаторы без учёта регистра. В UI это подсказка о владельце, авторизация остаётся на сервере. `CommentDto.cs:40` допускает null. `branch-feed.tsx:314–316,537,816` сопоставляет источник по ID, учитывает обновления и пропускает отсутствующий источник. `branch-feed.test.tsx:299–411` проверяет совпадающие названия, переименование, удаление, polling и старые записи. Это клиентская часть BE-006. |
| `src/utils/sort-tasks.ts:51–118,125–181,201–204,206–242,261–267` | `dashboard/page.tsx:362` и `tasks/page.tsx:598,601` передают viewerId. Ключ учитывает серверные флаги, видимость, работу зрителя, сроки и приоритет. Для равных ключей сохраняется входной порядок. На сервере `TodoRepository.cs:233–252` добавляет ID в конце. Произвольную перестановку полных равенств эталон не доказывает. `use-task-visibility.ts:127` удерживает старое место до изменения ключа. Список копируется, ключ рассчитывается один раз на элемент, затем сравниваются ключи. Оценка высоты для MasonryColumns не измеряет геометрию браузера. |
| `tailwind.config.ts:26–67,68–114,115–142` | Сканирование путей, в том числе src/test, шкалы design-tokens, размеры контролов, слои и tailwindcss-animate. В перечисленных keyframes изменяются opacity и transform. Shimmer задан отдельно как 1200ms, meter-tick и meter-tock чередуются. Контракт токенов запущен, визуальная частота кадров не измерялась. |
| `tsconfig.json:2–30,31–43` | Строгая проверка с bundler, ES2020, alias @/*, noEmit и incremental. Включены TS/TSX и типы Next, исключены зависимости и отчёты. Vitest использует собственный alias. Запуск тестов не доказывает успешность tsc или Next build. |

## Проверки и воспроизведение

Node v22.18.0, Vitest 5.0.5. Все запуски последовательные, `maxWorkers=1`, без shuffle и повторов. Стартовый пояс Europe/Moscow. Продолжительность включает подготовку окружения. Первый запуск с загрузчиком runner остановился до тестов на `__dirname` в `vitest.config.ts` (exit 1). В последующих командах задан cwd в процессе Node. Файл конфигурации не менялся.

| Прогон | Файлов | Результат | Exit | Секунды |
| --- | ---: | --- | ---: | ---: |
| 10 тестовых файлов READ-068 и quality/{time-zone-helper,design-tokens.contract} | 12 | 134/134 | 0 | 126,06 |
| Completed, 13 существующих и 3 диагностических случая в памяти | 1 | 16/16, в том числе три воспроизведения F1/F2 | 0 | 10,55 |
| Pacific/Kiritimati, обе серии sort-tasks | 2 | 52/60, 6 + 2 падения | 1 | 10,78 |
| UTC, обе серии sort-tasks и components/branch-feed.test.tsx | 3 | 97/97 | 0 | 44,43 |

Наборы пересекаются. В диагностических случаях проверено **присутствие дефекта**. Пропусков нет. После исправлений следует инвертировать проверки нежелательного состояния. Контракт покрытия не менялся.

Следующий эквивалент команд запускается из корня в отдельном процессе PowerShell 7. Для Vitest использован Node API, чтобы отключить чтение файлов окружения и запись кеша. В рабочей копии не создавались временные тестовые файлы.

```powershell
$d = 'docs/audits/planora-deep-audit'
$paths = (Get-Content "$d/evidence/continuation-batches.json" -Raw | ConvertFrom-Json |
    Where-Object batch_id -eq 'READ-068').paths
$cases = @($paths | Where-Object { $_ -match '\.test\.tsx?$' } | ForEach-Object { $_.Substring(9) })
$cases += 'src/test/quality/time-zone-helper.test.ts','src/test/quality/design-tokens.contract.test.ts'
Set-Location frontend
$env:RAYON_NUM_THREADS='1'
$env:UV_THREADPOOL_SIZE='1'
$js=@'
import {startVitest} from "vitest/node";
globalThis.__dirname=process.cwd();
const ctx=await startVitest(process.argv.slice(1),
  {watch:false,run:true,cache:false,maxWorkers:1,configLoader:"runner",reporters:["default"]},
  {envDir:false,optimizeDeps:{noDiscovery:true}});
await ctx.close()
'@
node --input-type=module -e $js @cases
"main exit=$LASTEXITCODE"
$sortCases = $paths[8..9] | ForEach-Object { $_.Substring(9) }
$env:TZ='Pacific/Kiritimati'
node --input-type=module -e $js @sortCases
"UTC+14 exit=$LASTEXITCODE"
$env:TZ='UTC'
node --input-type=module -e $js @sortCases src/test/components/branch-feed.test.tsx
"UTC exit=$LASTEXITCODE"
```

Для воспроизведения F1/F2 из `frontend` в исходном часовом поясе использована подмена Vite только при загрузке теста. В `src/test/app/completed-page.test.tsx:13–45,58–100` уже есть подмены API, карточек, сетки и тестовый пользователь. Код страницы, QuickFilterBar и чтение localStorage выполняются как есть.

```powershell
$js=@'
import {startVitest} from "vitest/node";
globalThis.__dirname=process.cwd();
const add=`
it.each(["[null,7]",'["deleted"]','["cat"]'])("READ068 filter=%s",async raw=>{
  localStorage.setItem("todos-cat-filter:viewer",raw)
  const actual=raw==='["cat"]'
  const requests=requestsWith(Promise.resolve(response([{id:"cat",name:"Work"}])))
  render(<CompletedTasksPage />)
  await waitFor(()=>expect(requests.length).toBe(1))
  const rows=Array.from({length:20},(_,i)=>({...task,id:"f"+i}))
  await act(async()=>requests[0].resolve(response({items:rows,totalCount:actual?21:20})))
  const label=await screen.findByText(actual?"1 category":"0 categories")
  expect(screen.queryAllByRole("article")).toHaveLength(0)
  expect(screen.queryByText(/No (completed )?tasks/)).toBeNull()
  if(actual){
    expect(requests[0].config.params).toEqual({pageNumber:1,pageSize:20,isCompleted:true})
    fireEvent.click(screen.getByRole("button",{name:"Next page"}))
    await waitFor(()=>expect(requests.length).toBe(2))
    await act(async()=>requests[1].resolve(response({items:[{...task,categoryId:"cat"}],totalCount:21})))
    expect(await screen.findByTestId("task-one")).toBeInTheDocument()
  } else {
    fireEvent.click(screen.getByRole("button",{name:"Clear category filter"}))
    expect(screen.queryAllByRole("article")).toHaveLength(20)
    expect(localStorage.getItem("todos-cat-filter:viewer")).toBeNull()
  }
})
`;
const plugin={name:"read068",enforce:"pre",transform(src,id){
  if(id.endsWith("/completed-page.test.tsx"))
    return src.replace('  it.each(["empty", "failed"])',add+'\n  it.each(["empty", "failed"])')
}};
const ctx=await startVitest(["src/test/app/completed-page.test.tsx"],
  {watch:false,run:true,cache:false,maxWorkers:1,configLoader:"runner",reporters:["verbose"]},
  {envDir:false,plugins:[plugin],optimizeDeps:{noDiscovery:true}});
await ctx.close()
'@
node --input-type=module -e $js
"diagnostic exit=$LASTEXITCODE"
```

Проверить присутствие всех трёх строк `READ068 filter=` в выводе. Диагностика не обращается к рабочей БД и не меняет профили браузера. Результаты подтверждают поведение в jsdom. Playwright, физические устройства, PostgreSQL, полный CI и независимый review в этом проходе не запускались. Код, схема и каденции анимаций не менялись. Общий индекс и реестр оставлены владельцу аудита.
