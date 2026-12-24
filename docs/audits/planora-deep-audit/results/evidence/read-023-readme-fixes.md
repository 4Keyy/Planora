# READ-023 · Сверка README

24.12.2026 · [Исходный разбор](read-023-review.md) · [README](../../../../../README.md)

В README закрыты 13 расхождений P2/P3. F4 уже исправлен владельцем в `b57e10ee` и учтён в [сверке сессий](read-025-refresh-fixes.md). Строка 65 сохранена побайтно. Исходный HEAD при начале работы — `623df018`. Номера строк ниже относятся к README после правок.

| READ-023 | Строки | Уточнение и основание |
|---|---|---|
| F1 | 70 | Именной доступ, снимок All friends, текущая дружба и старые публичные записи. Обработчики CreateTodo, DuplicateTodo, UpdateTodo и `TodoAccessPolicy.cs:14–24`. |
| F2 | 74, 113 | После переподключения клиент восстанавливает комнаты и запрашивает сводку. История зависит от сохранения уведомлений. См. `frontend/src/lib/realtime/client.ts:313–318`, `hooks.ts:78–82` и `store/notifications.ts:189–239`. |
| F3 | 76 | Досрочная отправка удаления, общий таймер для группы, возврат отказавших строк и подтверждение в архиве. См. `undo-bar.tsx:92–97,121–156`, `tasks/page.tsx:602–667` и `tasks/completed/page.tsx:589`. |
| F5 | 250–279 | При `-Clean -SkipFrontend` оба запуска сохраняют `.next`. Ошибка остановки процесса или проверки порта блокирует старт. См. `Start-Planora-Local.ps1:822–841,874–881,1335–1351` и `Start-Planora-Docker.ps1:319–321,719–726`. |
| F6, F7 | 320, 340–356 | Команды из корня, отдельный стенд Playwright и проверка письма в Mailpit. Log пишет только тему. См. `frontend/e2e/README.md:19–88,109–113` и `EmailService.cs:259–261`. |
| F8, F9 | 71–73, 112 | Роль владельца зависит от типа задачи. Заметка берётся из описания. Отправка и чтение переписки имеют разные условия. См. `TodoItem.cs:468–480`, `GetCommentsQueryHandler.cs:50–53,103`, `SendMessageCommandHandler.cs:45–46`, `MessageRepository.cs:43–54`. |
| F10 | 75 | Экран, фокус, диалог и права на смену приоритета. См. `frontend/src/lib/page-shortcuts.ts`, `use-list-navigation.ts` и `docs/features.md:658,672–673`. |
| F11, F12 | 40–56, 116–126, 216–245, 265–290 | Next.js на хосте, привязки Compose и пределы проверки LAN. Разделены статические зависимости, доступность API и готовность хранилищ. См. `docker-compose.yml:63,81,119–120`, оба лаунчера, `ArchitectureTests.cs:74–215`, `HealthCheckExtensions.cs:62–77`. |
| F13 | 137–170, 188, 307 | Уточнены ветки Node, версия в CI и фиксированный пользователь Compose. Обновлены AutoMapper, SignalR.StackExchangeRedis, Next.js, TypeScript и Axios по `Directory.Packages.props` и `frontend/package-lock.json`. |
| F14 | 340–366 | Пропуск проверок хранения и запуск контейнера различаются. Для перезапуска брокера нужны оба результата. Генерация SQL не доказывает применение миграций. См. `PostgresRetention.cs:23–29`, `TodoActiveListPostgresTests.cs:462`, `.github/workflows/ci.yml:146–167` и `migrations.yml:11–21,38–58`. |

## Проверки и остаток

Локально проверены 66 ссылок и изображений README (40 разных адресов, три якоря), ссылки отчёта, версии в таблицах и `git diff --check`. Для нового файла пробельные ошибки проверены отдельно.

В README открытых пунктов READ-023 не осталось. При интеграции по `EmailService.cs` сверены также `.env.example`, `docs/secrets-management.md`, `docs/auth-security.md`. Описание Log исправлено во всех трёх местах. Сверка статическая. Сборки, тесты, сервисы, внешние ссылки и фактическую доставку почты не проверяли.
