import fs from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { createListRetryPolicy } from "@/lib/list-retry"

// Every path the client calls must have a route through the API gateway, in both gateway
// configurations: a call without one answers 404 at the gateway and works nowhere but in tests,
// which mock the network. `GET /auth/api/v1/users` (the admin user list) had none — only
// `/auth/api/v1/users/{everything}`, which needs a segment after `users` (FE-11, API-12).

const frontend = process.cwd()
const repoRoot = path.resolve(frontend, "..")

type Route = {
  UpstreamPathTemplate: string
  UpstreamHttpMethod?: string[]
  DownstreamScheme: string
  QoSOptions?: { BreakDuration: number }
}

function routes(file: string) {
  const config = JSON.parse(fs.readFileSync(path.join(repoRoot, "Planora.ApiGateway", file), "utf8")) as { Routes: Route[] }
  return config.Routes.map((route) => ({
    template: route.UpstreamPathTemplate,
    breakMs: route.QoSOptions?.BreakDuration,
    websocket: /^wss?$/i.test(route.DownstreamScheme),
    // `{everything}` takes one or more segments; any other placeholder takes exactly one.
    pattern: new RegExp(`^${route.UpstreamPathTemplate
      .replace(/[.*+?^$()|[\]\\]/g, "\\$&")
      .replace(/\{everything\}/g, "\u0000")
      .replace(/\{[^}]+\}/g, "[^/]+")
      .replace(/\u0000/g, ".+")}$`),
    methods: (route.UpstreamHttpMethod ?? []).map((method) => method.toUpperCase()),
  }))
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "test" ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : []
  })
}

/** `METHOD /path` for every call through the shared client, and `ANY /path` for direct fetches. */
function clientCalls(): string[] {
  const calls = new Set<string>()
  const placeholder = (raw: string) => raw.replace(/\$\{[^}]+\}/g, "x").split(/[?#]/)[0]
  const files = sourceFiles(path.join(frontend, "src")).filter(file => {
    const text = fs.readFileSync(file, "utf8")
    for (const match of text.matchAll(/\$\{getApiBaseUrl\(\)\}(\/[\w/.{}$-]+)/g)) {
      calls.add(`ANY ${placeholder(match[1])}`)
    }
    return /\bapi\s*\./.test(text)
  })

  // Resolve only the source files with client calls. In particular, two local
  // constants named "url" in different scopes must not mask each other.
  const program = ts.createProgram(files, { noResolve: true, noLib: true, types: [], jsx: ts.JsxEmit.Preserve })
  const checker = program.getTypeChecker()
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { expression, name } = node.expression
      if (ts.isIdentifier(expression) && expression.text === "api" && /^(get|post|put|patch|delete)$/.test(name.text)) {
        const arg = node.arguments[0]
        let value: ts.Expression | undefined = arg
        if (arg && ts.isIdentifier(arg)) {
          const decl = checker.getSymbolAtLocation(arg)?.valueDeclaration
          value = decl && ts.isVariableDeclaration(decl) && ts.isVariableDeclarationList(decl.parent)
            && (decl.parent.flags & ts.NodeFlags.Const) ? decl.initializer : undefined
        }
        const url = value && ts.isStringLiteralLike(value) ? value.text
          : value && ts.isTemplateExpression(value)
            ? value.head.text + value.templateSpans.map(span => "x" + span.literal.text).join("")
            : undefined
        if (!url?.startsWith("/")) throw new Error(`Unresolved API path in ${node.getSourceFile().fileName}: ${node.getText()}`)
        calls.add(`${name.text.toUpperCase()} ${url.split(/[?#]/)[0]}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  for (const file of program.getSourceFiles()) visit(file)
  return [...calls].sort()
}

describe("every client call has a gateway route", () => {
  const calls = clientCalls()

  it("finds the client's calls", () => {
    expect(calls.length).toBeGreaterThan(40)
    expect(calls).toContain("GET /auth/api/v1/users")
    expect(calls).toContain("ANY /realtime/hubs/notifications")
    expect(calls).toContain("GET /realtime/api/v1/notifications")
    expect(calls).toContain("GET /realtime/api/v1/notifications/summary")
    expect(calls).toContain("POST /realtime/api/v1/notifications/read")
    expect(calls).toContain("GET /todos/api/v1/todos/x/subtasks")
  })

  it.each(["ocelot.json", "ocelot.Docker.json"])("%s lets New task retry after a category circuit break", (file) => {
    const category = routes(file).find(route => route.pattern.test("/categories/api/v1/categories"))
    // The breaker can open on the third failed read. The last automatic GET
    // must still have a chance to reach a recovered service.
    const unavailable = { isAxiosError: true, response: { status: 503 } }
    const lastDelay = createListRetryPolicy().delay(unavailable, 2)
    expect(category?.breakMs).toBeGreaterThan(0)
    expect(category?.breakMs).toBeLessThan(lastDelay ?? 0)
  })

  it.each(["ocelot.json", "ocelot.Docker.json"])("%s routes them all", (file) => {
    const table = routes(file)
    const unrouted = calls.filter((call) => {
      const [method, url] = call.split(" ")
      // The GET-only WebSocket wildcard also matches the notification list
      // and summary by path, but cannot carry those HTTP requests.
      const hub = url === "/realtime/hubs/notifications"
      const requiredMethod = hub ? "GET" : method
      return !table.some((route) => route.websocket === hub && route.pattern.test(url)
        && (requiredMethod === "ANY" || route.methods.length === 0 || route.methods.includes(requiredMethod)))
    })
    expect(unrouted).toEqual([])
  })
})
