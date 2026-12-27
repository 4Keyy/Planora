# Фактический охват файлов

Продолжение исполнения: [актуальный индекс](02_FILE_AUDIT_INDEX.csv),
[READ-070/READ-071](results/evidence/read-070-071-review.md),
[READ-021](results/evidence/read-021-review.md),
[READ-059](results/evidence/read-059-review.md),
[READ-060](results/evidence/read-060-review.md),
[READ-069](results/evidence/read-069-review.md),
[READ-068](results/evidence/read-068-review.md),
[READ-076](results/evidence/read-076-review.md),
[READ-062](results/evidence/read-062-review.md),
[READ-063](results/evidence/read-063-review.md),
[READ-064](results/evidence/read-064-review.md),
[READ-065](results/evidence/read-065-review.md),
[READ-066](results/evidence/read-066-review.md),
[READ-067](results/evidence/read-067-review.md),
[READ-077](results/evidence/read-077-review.md),
[READ-078](results/evidence/read-078-review.md),
[READ-019](results/evidence/read-019-review.md),
[READ-053](results/evidence/read-053-review.md),
[READ-054](results/evidence/read-054-review.md),
[READ-072](results/evidence/read-072-review.md),
[READ-073](results/evidence/read-073-review.md),
[READ-074](results/evidence/read-074-review.md),
[READ-075](results/evidence/read-075-review.md),
[READ-079](results/evidence/read-079-review.md),
[READ-080](results/evidence/read-080-review.md),
[READ-002](results/evidence/read-002-review.md),
[READ-003](results/evidence/read-003-review.md),
[READ-006](results/evidence/read-006-review.md),
[READ-016](results/evidence/read-016-review.md),
[READ-017](results/evidence/read-017-review.md),
[READ-018](results/evidence/read-018-review.md),
[READ-020](results/evidence/read-020-review.md),
[READ-022](results/evidence/read-022-review.md),
[READ-024](results/evidence/read-024-review.md),
[READ-025](results/evidence/read-025-review.md),
[READ-026](results/evidence/read-026-review.md),
[READ-027](results/evidence/read-027-review.md),
[READ-028](results/evidence/read-028-review.md),
[READ-031](results/evidence/read-031-review.md),
[READ-032](results/evidence/read-032-review.md),
[READ-050](results/evidence/read-050-review.md),
[READ-051](results/evidence/read-051-review.md),
[READ-052](results/evidence/read-052-review.md),
[READ-023](results/evidence/read-023-review.md),
[READ-029](results/evidence/read-029-review.md),
[READ-030](results/evidence/read-030-review.md),
[READ-056](results/evidence/read-056-review.md),
[READ-058](results/evidence/read-058-review.md),
[READ-061](results/evidence/read-061-review.md),
[READ-055](results/evidence/read-055-review.md),
[READ-057](results/evidence/read-057-review.md),
[READ-011](results/evidence/read-011-review.md),
[READ-012](results/evidence/read-012-review.md),
[READ-013](results/evidence/read-013-review.md),
[READ-014](results/evidence/read-014-review.md),
[READ-033](results/evidence/read-033-review.md),
[READ-034](results/evidence/read-034-review.md),
[READ-035](results/evidence/read-035-review.md),
[READ-036](results/evidence/read-036-review.md),
[READ-037](results/evidence/read-037-review.md),
[READ-038](results/evidence/read-038-review.md),
[READ-039](results/evidence/read-039-review.md),
[READ-040](results/evidence/read-040-review.md),
[READ-041](results/evidence/read-041-review.md),
[READ-042](results/evidence/read-042-review.md),
[READ-043](results/evidence/read-043-review.md),
[READ-044](results/evidence/read-044-review.md),
[READ-045](results/evidence/read-045-review.md),
[READ-046](results/evidence/read-046-review.md),
[READ-047](results/evidence/read-047-review.md),
[READ-001/004/007/048/049](results/evidence/read-001-004-007-048-049-review.md),
[READ-005/008/009](results/evidence/read-005-008-009-review.md),
[READ-010](results/evidence/read-010-review.md),
[READ-015](results/evidence/read-015-review.md),
[шесть ресурсов и декларация Next.js](results/evidence/brand-and-types-20261227.md).

На 27 декабря 2026 года в исходной выборке 1558 файлов. Из них 1515 имеют
статус REVIEWED и 43 статус READ. Необработанных пачек не осталось.
В отдельных строках проверены указанные диапазоны. Список не охватывает
файлы, добавленные после исходной инвентаризации. Приёмка приложения и
проверки окружения учитываются отдельно.

## Исходное состояние до выполнения пачек

[CSV — каждый tracked файл](02_FILE_AUDIT_INDEX.csv), [исходная инвентаризация](evidence/inventory.json), [пачки продолжения](evidence/continuation-batches.json).

Baseline содержит 1558 tracked файлов. READ/REVIEWED: 230 (14.76%). Это доля файлов, не строк и не доказательство полноты тестирования. REVIEWED может относиться к указанным ranges; столбец lines первичен.

| Статус | Число |
| --- | --- |
| REVIEWED | 185 |
| NEEDS_DEEP_REVIEW | 1321 |
| READ | 45 |
| EXCLUDED_WITH_REASON | 6 |
| BLOCKED | 1 |

NEEDS_DEEP_REVIEW включает inventory-only и частично прочитанные файлы; различие в pass/lines/note. EXCLUDED_WITH_REASON — assets/generated fragments с причиной. Full raw reading скриптом для hash/symbol scan не повышает статус. JSON реестры трёх исследователей и root сохранены для provenance.

У всех исходных файлов сохранён SHA256; foreign dirty next-env отражает working tree, baseline HEAD для сравнения отдельно. Значимые untracked источники на старте не обнаружены; локальные инструкции и codex-protocol прочитаны, в published inventory не включены. .env и credentials не читались. Ignored bin/obj/node_modules/.next/logs — runtime artifacts, не исходный audit scope. Поиск ignored service migrations не выявил дополнительных файлов.

Первоначальный план предусматривал 80 пачек максимум по 25 файлов, сначала privacy/transactions/broker, затем остальные handlers/validators/DTO, migrations, tests, UI, tooling. Для каждого файла записать callers, trust boundary, errors/cancellation, concurrency, tests и точное доказательство. Наличие task или passing suite не меняет статус файла автоматически.
