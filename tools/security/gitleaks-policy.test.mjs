import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import test from "node:test"

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const executable = process.env.PLANORA_GITLEAKS_BIN || "gitleaks"

test("gitleaks scans runtime paths and literal values without suppressing substrings", () => {
  const temporaryRoot = resolve(tmpdir())
  const directory = mkdtempSync(join(temporaryRoot, "planora-gitleaks-policy-"))
  // These random values have never been credentials for a service.
  const value = randomBytes(32).toString("hex")
  const cases = [
    ["control.txt", `JWT_SECRET=${value}`, true],
    ["docker-compose.yml", `JWT_SECRET=${value}`, true],
    ["docs/configuration.md", `JWT_SECRET=${value}`, true],
    [".env.example", `JWT_SECRET=${value}`, true],
    ["service.template", `JWT_SECRET=${value}`, true],
    ["CHANGELOG.md", `JWT_SECRET=${value}`, true],
    ["graphify-out/runtime.json", `JWT_SECRET=${value}`, true],
    ["substring-test.txt", `JWT_SECRET=${value.slice(0, 16)}test${value.slice(16)}`, true],
    ["substring-dummy.txt", `JWT_SECRET=${value.slice(0, 16)}dummy${value.slice(16)}`, true],
    ["reference-suffix.txt", `RABBITMQ_PASSWORD=${value}\u0024{RABBITMQ_PASSWORD}`, true],
    ["reference-default.txt", `RABBITMQ_PASSWORD=\u0024{RABBITMQ_PASSWORD:-${value}}`, true],
    ["rabbit-container-password.txt", `RABBITMQ_DEFAULT_PASS=${value}`, true],
    ["required-reference-suffix.txt", `Email__Password=\u0024{EMAIL_PASSWORD:?provide a password}${value}`, true],
    ["reference.txt", "RABBITMQ_PASSWORD=${RABBITMQ_PASSWORD}", false],
    ["required-reference.txt", "Email__Password=${EMAIL_PASSWORD:?provide a password}", false],
    ["rabbit-required-reference.txt", "RABBITMQ_PASSWORD=${RABBITMQ_PASSWORD:?provide a password}", false],
    ["rabbit-container-reference.txt", "RABBITMQ_DEFAULT_PASS=${RABBITMQ_PASSWORD:?provide a password}", false],
    ["empty-default-reference.txt", "Email__Password=${EMAIL_PASSWORD:-}", false],
    ["empty-email-setting.txt", "Email__Password=\nNONSECRET_SETTING=not-a-credential", false],
    ["configuration-reference.txt", "Email__Password=%EMAIL_PASSWORD%", false],
  ]

  try {
    const configPath = join(directory, "scanner-config.toml")
    writeFileSync(configPath, readFileSync(join(repository, ".gitleaks.toml")))
    for (const [path, line] of cases) {
      const target = join(directory, path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, `${line}\n`)
    }

    const result = spawnSync(executable, [
      "dir", directory, "--config", configPath, "--redact=100", "--no-banner", "--no-color",
      "--report-format=json", "--report-path=-", "--log-level=error", "--timeout=30",
    ], { encoding: "utf8", timeout: 40_000, windowsHide: true })
    assert.equal(result.error, undefined, "Gitleaks must be installed or configured through PLANORA_GITLEAKS_BIN")
    assert.ok(result.status === 0 || result.status === 1, `Gitleaks failed with status ${result.status}; diagnostics suppressed`)
    let report
    try {
      report = JSON.parse(result.stdout)
    } catch {
      assert.fail("Gitleaks did not return JSON; diagnostics suppressed")
    }
    const paths = report.map((entry) => entry.File.replaceAll("\\", "/"))
    const outcomes = cases.map(([path, , expected]) => ({
      path,
      expected,
      detected: paths.some((detected) => detected === path || detected.endsWith(`/${path}`)),
    }))
    assert.deepEqual(outcomes.filter(({ expected, detected }) => expected !== detected), [])
  } finally {
    const resolved = resolve(directory)
    assert.equal(dirname(resolved), temporaryRoot, "Refusing cleanup outside the owned temporary directory")
    assert.ok(resolved.startsWith(join(temporaryRoot, "planora-gitleaks-policy-")))
    rmSync(resolved, { recursive: true, force: true })
  }
})

test("only complete PostgreSQL examples in the root template are placeholders", () => {
  const name = ".env.production.example"
  const rows = readFileSync(join(repository, name), "utf8").split(/\r?\n/)
    .filter(line => /^ConnectionStrings__\w+Database=/.test(line))
  assert.equal(rows.length, 6)
  const expected = ["Auth", "Category", "Collaboration", "Messaging", "Realtime", "Todo"]
  assert.deepEqual(rows.map(row => row.match(/^ConnectionStrings__(\w+)Database=/)[1]).sort(), expected)
  const temporaryRoot = resolve(tmpdir())
  const directory = mkdtempSync(join(temporaryRoot, "planora-gitleaks-policy-"))
  try {
    const value = randomBytes(32).toString("hex")
    const controls = rows.flatMap(row => [
      row.replace("<password>", value),
      row.replace("<password>", "<password>" + value),
      row.replace("<postgres-host>", "localhost"),
      row.replace("<user>", "operator"),
      row + "Application Name=fixture",
    ])
    writeFileSync(join(directory, name), [...rows, ...controls].join("\n") + "\n")
    mkdirSync(join(directory, "nested"))
    writeFileSync(join(directory, "nested", name), rows.join("\n") + "\n")
    const scan = spawnSync(executable, [
      "dir", ".", "--config", join(repository, ".gitleaks.toml"), "--redact=100",
      "--report-format=json", "--report-path=-", "--log-level=error", "--no-banner", "--no-color",
    ], { cwd: directory, encoding: "utf8", timeout: 40_000, windowsHide: true })
    assert.equal(scan.status, 1, "The synthetic controls must trigger the scanner")
    let report
    try {
      report = JSON.parse(scan.stdout)
    } catch {
      assert.fail("Invalid scanner output")
    }
    const matches = report.filter(x => x.RuleID === "planora-postgres-connection-string-literal")
    const hits = file => matches.filter(x => x.File.replaceAll("\\", "/") === file)
      .map(x => x.StartLine).sort((a, b) => a - b)
    assert.deepEqual(hits("nested/" + name), rows.map((_, i) => i + 1))
    assert.deepEqual(hits(name), controls.map((_, i) => rows.length + i + 1))
  } finally {
    const resolved = resolve(directory)
    assert.equal(dirname(resolved), temporaryRoot)
    assert.ok(resolved.startsWith(join(temporaryRoot, "planora-gitleaks-policy-")))
    rmSync(resolved, { recursive: true, force: true })
  }
})
