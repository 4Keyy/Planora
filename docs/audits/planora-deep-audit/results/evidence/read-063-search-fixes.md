# READ-063 · Исправления поиска в command-palette

**Исправлены READ-063-F2, READ-063-F5, READ-063-F7 и READ-062-F10. READ-062-F9 открыт** из-за границы разрешённых файлов.

Корень `F:\Projects\Planora`, ветка `main`, исходный HEAD `52985d035e13ef77d249282fde7b38730bff3972`. В начале у палитры и её тестов не было локальных правок. В ходе работы HEAD общего дерева изменился до `5bb7724b`. В этом диапазоне нет изменений целевых файлов. Staging, commit, push и операции с ветками в рамках задачи не выполнялись.

## Воспроизведение и результат

| Пункт | До исправления | Что изменено и чем проверено |
| --- | --- | --- |
| READ-063-F2 | При готовых данных Enter по `flights` открывал `/branch/t1`. При задержке пропадал combobox. Явное создание также затирало `Original draft`. | `index.tsx` не выделяет Create автоматически, пока поиск загружается или недоступна часть задач. Клик и выбор стрелкой работают. Ранний Enter не ставится в очередь. После ответа новый Enter открывает найденную задачу или заполняет пустую форму при отсутствии совпадений. Панель применяет предложенное название только к пустому полю в момент получения запроса. Тесты с настоящими CreateTodoPanel и useNewTaskShortcut проверяют оба порядка, фокус, название, описание, отсутствие submit и явный выбор. |
| READ-063-F5 | При отказе только `isCompleted=true` запрос `milk` давал No results без Try again. | `index.tsx` различает отказ открытых, завершённых и обоих списков. В поиске задач неполный ответ не даёт ложного пустого состояния. Есть предупреждение, доступный статус и повтор. Рабочие строки остаются доступны. Проверены переходы по открытой задаче и найденной после повтора завершённой, успешная пустая выдача, отказ обоих списков, поздний ответ после закрытия и смены аккаунта. |
| READ-063-F7 | В UTC+14 упали 12 из 125 исходных тестов. Из них 3 в основном наборе, 4 в chrome, 1 в sections и 4 в search. Локальный полдень записывался как предыдущая дата UTC. | Общие тестовые даты задают локальное 7 октября 2026 года, 09:30. Срок формируется через Date.UTC из календарного дня, события остаются моментами времени. В основном наборе подменяется только Date с восстановлением после каждого теста. Проверки дат, порядка и скрытых задач сохранены. Продуктовый календарь не менялся. |
| READ-062-F10 | Для `Résumé` в NFD запрос `resume` получал 40.5 вместо 0 в заголовке. При совпадении в описании или категории пропадал результат с оценкой 25. | `search.ts` нормализует строку перед поиском и возвращает позиции совпадений в исходных единицах UTF-16. Проверены NFC/NFD в обе стороны, подсветка категории и заголовка, разрывные совпадения, emoji, несколько знаков над буквой и запрос из одного знака. В ключевых словах сохранён поиск по подстроке. |

## READ-062-F9 · За пределами разрешённых изменений

[Замечание READ-062-F9](read-062-review.md) относится к `frontend/src/test/components/advanced-search-bar.test.tsx:121–129`. Поиск по `frontend/src` нашёл `todoRecentSearches` только в этой проверке. При пустом value в `frontend/src/components/todos/advanced-search-bar.tsx:66–76` возвращаются все три задачи. Проверка счётчика повторяет строку 82. История палитры использует отдельный ключ `planora:palette-recent:<userId>`.

Тест AdvancedSearchBar не менялся и не запускался. Для отдельной правки можно заменить устаревший сценарий проверкой фильтра по описанию. С текущими фикстурами запрос `frontend` должен дать один результат по `Cover frontend`, а после изменения value на `nomatch` счётчик должен оставаться прежним через 199 мс и перейти к нулю через следующую миллисекунду. Новое хранилище для этого не требуется.

Предлагаемая замена строк 121–129, без применения и запуска за пределами палитры.

```tsx
  it("counts description matches until the next search settles", () => {
    vi.useFakeTimers()
    const { rerender } = render(<AdvancedSearchBar {...defaultProps} value="frontend" />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced/ }))
    expect(screen.getByText("1 tasks found")).toBeInTheDocument()

    rerender(<AdvancedSearchBar {...defaultProps} value="nomatch" />)
    act(() => { vi.advanceTimersByTime(199) })
    expect(screen.getByText("1 tasks found")).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(1) })
    expect(screen.getByText("0 tasks found")).toBeInTheDocument()
  })
```

## Проверки

Node v24.22.3, второй результат `Get-Command node.exe -All`. Vitest 5.0.5, jsdom, API и навигация подменены. В каждом запуске `maxWorkers: 1`, `fileParallelism: false`, изоляция файлов сохранена. Фильтр финальных прогонов — `src/test/components/command-palette`, пять файлов. Логи и вспомогательные файлы находятся в `%TEMP%\planora-read063-b833874f`.

| Лог | Результат |
| --- | --- |
| `red-tz2.log` | Исходный код и исходные тесты, Pacific/Kiritimati. 12 упали, 113 прошли, код 1 |
| `red-search.log` | Новые сценарии до правок продукта. 10 упали, 4 прошли, 78 вне фильтра, код 1 |
| `green-focus.log` | Тот же фильтр после правок. 14 прошли, 78 вне фильтра, код 0 |
| `green-tz.log` | Промежуточный набор в UTC+14. 138 из 138, код 0 |
| `final-local.log` | Europe/Moscow, 141 из 141, 44,25 с, код 0 |
| `final-plus14.log` | Pacific/Kiritimati, 141 из 141, 37,96 с, код 0 |
| `final-minus.log` | America/Los_Angeles, 141 из 141, 34,51 с, код 0 |
| `eslint.log` | ESLint семи файлов с `--max-warnings 0`, код 0, пустой вывод |
| `types-final.log` | TypeScript 5.9.3, только семь файлов, 0 диагностик, без emit |
| Git | `git diff --check` по изменённым отслеживаемым файлам прошёл |

При первом запуске загрузчик конфигурации не разрешил `__dirname` (`red-tz.log`). Для процесса проверки в TEMP указан текущий каталог frontend. Для адресной проверки TypeScript после TS5074 указано расположение tsbuildinfo в TEMP. Конфиги проекта не менялись.

## Изменённые файлы и ограничения

- `frontend/src/components/command-palette/index.tsx`
- `frontend/src/components/command-palette/search.ts`
- `frontend/src/test/components/command-palette.test.tsx`
- `frontend/src/test/components/command-palette-chrome.test.tsx`
- `frontend/src/test/components/command-palette-search.test.ts`
- `frontend/src/test/components/command-palette-sections.test.ts`
- `frontend/src/test/components/command-palette-dates.ts` (новый)
- `docs/audits/planora-deep-audit/results/evidence/read-063-search-fixes.md` (этот отчёт)

При интеграции проверка перенесена в CreateTodoPanel. Чтение DOM по placeholder исключено. Полный компонент формы подключён к тесту. Отложенная загрузка палитры, предварительное чтение, фокус при открытии и параметры движения сохранены. Сценарии раннего ввода проходят с обоими режимами движения. Скорость отрисовки, реальные браузеры, живая база, сеть, полная сборка и общее покрытие не проверялись. Другие отчёты, трекер и общие документы не менялись.

Совместный прогон после переноса защиты заголовка в форму и интеграции с исправлениями создания и выбора категории прошёл 209/209 в 11 файлах на Node 24.22.3. Проверены палитра, create-todo-panel, category-popover и use-new-task-shortcut.
