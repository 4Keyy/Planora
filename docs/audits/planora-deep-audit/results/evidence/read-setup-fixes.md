# READ-002, 003, 016, 017, 018, 020, 022, 024 · Исправления примеров и документации

24.12.2026 · Исходный HEAD `555d192f1e565ff0abb7b33065ec70b166f8146c`. Перед записью все восемь файлов совпадали с этим HEAD и снимками соответствующих обзоров. Изменены шесть файлов. Для двух деклараций повторена проверка без изменения. Номера строк ниже относятся к результату в рабочем дереве.

## Что исправлено и на чём основано

| Обзор | Файл и строки | Результат |
|---|---|---|
| [002](read-002-review.md) F1 | `.env.example` 4–10 | Первичное создание без замены в PowerShell и через cp -n. Существующую конфигурацию предлагается сверять по именам, сохраняя выключенную очистку и пробный режим. Все исходные 66 назначений остались прежними. |
| 002 F2 | `.env.example` 57–61 | В Windows PowerShell 5.1 нет статического GetBytes(Int32). Пример использует экземпляр, буфер и освобождение в finally. |
| 002 F3 | `.env.example` 23–24, 294 | Collaboration указан среди потребителей БД и в справочнике. Локальный 5060 подтверждён в Start-Planora-Local.ps1 и профиле запуска, привязка Docker 5060 → 80 в docker-compose.yml, 322. Для Realtime отражено условие подключения хранилища. |
| [003](read-003-review.md) F1 | `.env.production.example` 41–48 | Для каждого общего лимита сначала вычитается резерв. При шести пулах по 10 верхняя граница 60. При удвоении числа экземпляров 120. Учитывается перекрытие при обновлении. Удалены непроверяемые сведения о тарифах и обещание о состоянии соединения после перезапуска. |
| 003 F2 | `.env.production.example` 57–61 | Три пары значений исходного примера совпадали. Оставлена одна тройка RabbitMq в написании из шести блоков docker-compose.yml и ConfigurationValidator.cs, 56. Одновременно задавать прежние и новые варианты не предлагается. Проверка не охватывает сторонние сценарии, различающие регистр. |
| 003 F3 | `.env.production.example` 49–55 | Добавлены два примера для Collaboration и Realtime с заполнителями из прежнего образца. Ключи сверены с GetConnectionString в соответствующих Infrastructure/DependencyInjection.cs. Имена БД взяты из docs/configuration.md, 446 и 448. Шесть примеров используют различные имена БД. Настройки развёртывания не менялись. |
| [016](read-016-review.md) F1 | `CHANGELOG.md` 25, 92 | Разведены прежний выбор одного друга в a627208b и замена в 212bcf7c. Для уже выбранного друга описаны остаток 1–12, пустой выбор и превышение лимита. Основание — audience-map.ts, 300–305, audience-map.tsx, 147–185 и примеры в audience-map.test.ts, 176–180. |
| 016 F2 | `CHANGELOG.md` 1891–1893 | Из Git взят docs/ui-audit/tools/live-scan.mjs именно на 82846182. Семь полных и пять сокращённых маршрутов, девять размеров и подмножество из пяти, три режима. (7 × 9 + 5 × 5) × 3 = 264. Число исторических замеров сохранено. |
| 016 F3 | `CHANGELOG.md` 2157–2159 | Запись от 25 июня отделена от абзаца об очистке своим заголовком третьего уровня. |
| 016 F4 | `CHANGELOG.md` 4759 | Историческая нормализация привязана к b8a8f3bf. Она теряла конечные подчёркивания. Тест двух DTO подтверждает только конкретную пару. Текущий комментарий в PlanoraSwaggerExtensions.cs, 119–124, требует проверки уникальности в каждом документе. |
| [017](read-017-review.md) F1 | `CONTRIBUTING.md` 30–46 | Создание локального файла отделено от запуска. Обе инструкции используют один вызов с запретом замены, без раздельной проверки существования и последующего перезаписывающего копирования. |
| 017 F2 | `CONTRIBUTING.md` 75–123 | После каждой из 11 внешних команд проверяется её результат. При отказе сценарий прерывается. Блок документации входит в каталог с остановкой при ошибке и восстанавливает его в finally. |
| [018](read-018-review.md) | `Directory.Packages.props` 1–115 | В обзоре нет подтверждённой ошибки. Центральное управление включено, у всех 88 имён есть версия. Настройки и зависимости не изменялись. |
| [020](read-020-review.md) F1 | `CONTRIBUTING.md` 3 | Связаны 2(d), вводная оговорка раздела 2, ограничения 3(b), 3(c), 3(e) и раздел 5. Вопрос о разрешении конкретного способа передачи остаётся за владельцем. Дополнительный канал или разрешение не вводились. |
| 020 F2 | `LICENSE` 170 | Заголовок раздела 8 теперь перечисляет темы подпунктов (a)–(c). Сравнение с исходной версией подтвердило идентичность остальных 196 строк. Содержание условий и выбор юрисдикции не менялись. |
| [022](read-022-review.md) | `Planora.sln` 1–549 | В обзоре нет подтверждённой ошибки. Проверены 32 проекта, 16 папок, 384 назначения конфигураций и 38 связей без циклов. Сохранено отображение платформ в Any CPU. |
| [024](read-024-review.md) F1 | `SECURITY.md` 29–36 | При недоступности указанной приватной опции предложено сохранить сведения в частном порядке и дождаться доступности или обновления инструкции. Адресов и запасных каналов не добавлено. |
| 024 F2 | `SECURITY.md` 56–59, 129–145 | Связь с обзором 06.10.2026 восстановлена по версии SECURITY.md в 396a449b и её отличиям от dc6b1781. Ревизия указывает на запись обзора. Это не переоценка приложения на текущем HEAD. |

## Проверки и границы

- Для 16 замечаний сначала сверены проблемные формулировки и примеры на исходных версиях, затем проверено наличие исправлений и согласованность содержимого в рабочем дереве. До правки удовлетворено 0 из 16 целевых условий, после — 16 из 16. Это проверки документации и примеров.
- В Windows PowerShell 5.1.26100.10248 и PowerShell 7.6.9 разобраны семь блоков PowerShell. В каждой оболочке прошёл 21 сценарий на подстановках. Четыре случая копирования покрывают первое создание, два сохранённых переопределения и уже записанный другим исполнителем маркер. Два случая проверяют освобождение объекта на успехе и при исключении. Для четырёх последовательностей проверены полный успех каждой и остановка в каждой из 11 позиций отказа. Команды, байты, файловые операции и смена каталога подменены в памяти. Проверены сигнатуры методов без генерации значений. Настоящие конкурентные процессы, файловая система назначения и Unix cp не испытывались.
- Проверены 7 якорей CONTRIBUTING и 9 якорей SECURITY, состав изменённых путей и git diff --check. Активных назначений в производственном примере теперь 37, повторов имён без учёта регистра нет. У прежних сохранённых ключей значения не менялись.
- Настоящие файлы окружения и данные доступа не открывались. Установки, restore, сборки, прикладные тесты, CI, сетевые запросы, базы и развёртывания исключены. Рабочие настройки, общие отчёты, трекеры и индекс Git не правились.

## Повторяемая проверка примеров

Блок для Python 3 из корня проекта использует только стандартную библиотеку. Он проверяет структуру текущих примеров, проекта и решения без загрузки переменных окружения, исполнения команд из документации и печати значений. Числа фиксируют данный снимок. При изменении состава проекта их следует сверить с новой ревизией.

```python
from pathlib import Path
import re
from xml.etree import ElementTree as ET

def read(name):
    return Path(name).read_text(encoding="utf-8-sig")

def settings(text):
    rows = [s.split("=", 1) for s in text.splitlines() if s and not s.startswith("#")]
    assert len(rows) == len({k.casefold() for k, v in rows})
    return dict(rows)

local = read(".env.example")
guide = read("CONTRIBUTING.md")
first = '[System.IO.File]::Copy("$PWD/.env.example", "$PWD/.env", $false)'
assert first in local and first in guide and "cp -n .env.example .env" in local
assert "GetBytes($bytes)" in local and "finally { $rng.Dispose() }" in local
assert re.search(r"^# collaboration-api +\| 5060 +\| 5060 ", local, re.M)
assert len(settings(local)) == 66
prod = settings(read(".env.production.example"))
assert {k for k in prod if k.casefold().startswith("rabbitmq__")} == {
    "RabbitMq__" + k for k in ("HostName", "UserName", "Password")
}
names = ("Auth", "Todo", "Category", "Messaging", "Collaboration", "Realtime")
db = [prod["ConnectionStrings__" + n + "Database"] for n in names]
assert len({re.search(r";Database=([^;]+)", s)[1] for s in db}) == 6
sizes = [int(re.search(r"Maximum Pool Size=(\d+)", s)[1]) for s in db]
assert sizes == [10] * 6 and 2 * sum(sizes) == 120
doc = guide.split("## Required Checks\n")[1].split("## Change Guidelines\n")[0]
commands = doc.splitlines()
steps = [i for i, s in enumerate(commands) if re.match(r"\s*(dotnet|docker|npm) ", s)]
assert len(steps) == 11
assert all("if (-not $? -or $LASTEXITCODE -ne 0)" in commands[i+1] for i in steps)
assert "} finally {\n    Pop-Location" in doc
root = ET.fromstring(read("Directory.Packages.props"))
assert root.findtext("PropertyGroup/ManagePackageVersionsCentrally") == "true"
packages = root.findall("ItemGroup/PackageVersion")
assert len(packages) == len({p.attrib["Include"].lower() for p in packages}) == 88
assert all(p.get("Version") for p in packages)
lines = [s.strip() for s in read("Planora.sln").splitlines()]
projects = [re.findall(r'"([^"]+)"', s) for s in lines if s.startswith("Project(")]
ids = {i for _, _, _, i in projects}
folders = {i for _, name, path, i in projects if name == path}
cs = {i for _, _, path, i in projects if path.endswith(".csproj")}
assert len(ids) == len(projects) == lines.count("EndProject") == 48
assert len(cs) == 32 and len(folders) == 16 and not cs & folders
def section(name):
    i = next(i for i, s in enumerate(lines) if s.startswith("GlobalSection(" + name + ")"))
    return lines[i+1:lines.index("EndGlobalSection", i+1)]
cfg = section("ProjectConfigurationPlatforms")
expected = {f"{i}.{m}|{p}.{op} = {m}|Any CPU" for i in cs
            for m in ("Debug", "Release") for p in ("Any CPU", "x86", "x64")
            for op in ("ActiveCfg", "Build.0")}
assert len(cfg) == 384 and set(cfg) == expected
edges = section("NestedProjects")
tree = dict(s.split(" = ") for s in edges)
assert len(tree) == len(edges) == 38 and set(tree) <= ids and set(tree.values()) <= folders
for node in tree:
    seen = set()
    while node in tree:
        assert node not in seen
        seen.add(node)
        node = tree[node]
print("OK")
```
