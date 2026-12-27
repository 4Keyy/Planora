import { act, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
// The live shader runs on "/" only. Defaulting the pathname to "/" keeps the device
// heuristics below honest: without it every layer test would be static for the route's
// sake, and a test for "static on a low-core device" would pass for the wrong reason.
const nav = vi.hoisted(() => ({ pathname: "/" as string | null }))
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }))

import { hexToVec3, ColorBends } from "@/components/backgrounds/color-bends"
import { ColorBendsLayer } from "@/components/backgrounds/color-bends-layer"
import { tokens } from "@/lib/design-tokens"

// ─── WebGL context mock ───────────────────────────────────────────────────────
//
// jsdom has no GPU, so `canvas.getContext("webgl")` returns null and the component
// bails out before it registers a single listener. This stub is the whole WebGL 1
// surface the component touches, and no more: every entry is a spy, so a test can
// assert on the exact calls (did it delete the program on unmount? did it lose the
// context?) instead of on a library's behaviour.
//
// `getShaderParameter` / `getProgramParameter` return true so compilation and
// linking "succeed"; a test that wants the failure path overrides them.

const GLMock = vi.hoisted(() => {
  const contexts: Record<string, ReturnType<typeof vi.fn>>[] = []
  const loseContext = vi.fn()

  const make = () => {
    const gl: Record<string, unknown> = {
      // Enum values the component passes back to us. Their numbers are irrelevant
      // to the stub — only their identity matters.
      VERTEX_SHADER: 35633, FRAGMENT_SHADER: 35632, COMPILE_STATUS: 35713,
      LINK_STATUS: 35714, ARRAY_BUFFER: 34962, STATIC_DRAW: 35044, FLOAT: 5126,
      TRIANGLE_STRIP: 5, COLOR_BUFFER_BIT: 16384, DEPTH_TEST: 2929, BLEND: 3042,

      createShader: vi.fn(() => ({})),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      getShaderInfoLog: vi.fn(() => ""),
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({})),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      getProgramInfoLog: vi.fn(() => ""),
      deleteProgram: vi.fn(),
      useProgram: vi.fn(),
      getUniformLocation: vi.fn((_p: unknown, name: string) => ({ name })),
      getAttribLocation: vi.fn(() => 0),
      createBuffer: vi.fn(() => ({})),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      deleteBuffer: vi.fn(),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      enable: vi.fn(),
      disable: vi.fn(),
      clearColor: vi.fn(),
      clear: vi.fn(),
      viewport: vi.fn(),
      drawArrays: vi.fn(),
      uniform1f: vi.fn(),
      uniform1i: vi.fn(),
      uniform2f: vi.fn(),
      uniform3fv: vi.fn(),
      getExtension: vi.fn((name: string) => (name === "WEBGL_lose_context" ? { loseContext } : null)),
      isContextLost: vi.fn(() => false),
    }
    contexts.push(gl as Record<string, ReturnType<typeof vi.fn>>)
    return gl
  }

  return { make, contexts, loseContext }
})

// ─── Browser API stubs ────────────────────────────────────────────────────────

class ObserverStub { observe = vi.fn(); disconnect = vi.fn() }

const originalBrowserProperties = ([
  [document, "visibilityState"],
  [navigator, "hardwareConcurrency"],
  [navigator, "connection"],
  [navigator, "deviceMemory"],
] as const).map(([target, key]) => ({ target, key, descriptor: Object.getOwnPropertyDescriptor(target, key) }))

beforeEach(() => {
  vi.clearAllMocks()
  GLMock.contexts.length = 0
  // Every canvas created in a test hands back the stub context.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    ((type: string) => (type === "webgl" ? GLMock.make() : null)) as unknown as HTMLCanvasElement["getContext"]
  )
  vi.stubGlobal("ResizeObserver", ObserverStub)
  vi.stubGlobal("IntersectionObserver", ObserverStub)
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1))
  vi.stubGlobal("cancelAnimationFrame", vi.fn())
  vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: false, media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  Object.defineProperty(document, "visibilityState", { value: "visible", writable: true, configurable: true })
  vi.stubGlobal("devicePixelRatio", 1)
  vi.stubGlobal("innerWidth", 1440)
  // Every scenario starts as a capable desktop, so a fallback cannot pass due to a previous device.
  Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, get: () => 16 })
  Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: false } })
  Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 8 })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const { target, key, descriptor } of originalBrowserProperties) {
    if (descriptor) Object.defineProperty(target, key, descriptor)
    else Reflect.deleteProperty(target, key)
  }
})

// ─── hexToVec3 ────────────────────────────────────────────────────────────────

describe("hexToVec3()", () => {
  it("converts #000000 to (0,0,0)", () => {
    const v = hexToVec3("#000000")
    expect(v[0]).toBeCloseTo(0); expect(v[1]).toBeCloseTo(0); expect(v[2]).toBeCloseTo(0)
  })

  it("converts #ffffff to (1,1,1)", () => {
    const v = hexToVec3("#ffffff")
    expect(v[0]).toBeCloseTo(1); expect(v[1]).toBeCloseTo(1); expect(v[2]).toBeCloseTo(1)
  })

  it("converts red #ff0000 to (1,0,0)", () => {
    const v = hexToVec3("#ff0000")
    expect(v[0]).toBeCloseTo(1); expect(v[1]).toBeCloseTo(0); expect(v[2]).toBeCloseTo(0)
  })

  it("expands 3-digit shorthand #f00 to (1,0,0)", () => {
    const v = hexToVec3("#f00")
    expect(v[0]).toBeCloseTo(1); expect(v[1]).toBeCloseTo(0); expect(v[2]).toBeCloseTo(0)
  })

  it("expands 3-digit shorthand #fff to (1,1,1)", () => {
    const v = hexToVec3("#fff")
    expect(v[0]).toBeCloseTo(1); expect(v[1]).toBeCloseTo(1); expect(v[2]).toBeCloseTo(1)
  })

  // ── The NaN regression ──────────────────────────────────────────────────────
  //
  // Every case above passes a valid hex, which is why this shipped: the layer handed
  // `hexToVec3` the strings "var(--pl-line-strong)", "var(--pl-ink-subtle)" and
  // "var(--pl-ink-muted)". `.replace("#","")` leaves them untouched, `parseInt("va", 16)`
  // is NaN, and all three colours went to the GPU as [NaN, NaN, NaN] through a clean
  // `uniform3fv` call with uColorCount = 3. No error, no warning, a broken background.
  //
  // A uniform cannot resolve a CSS custom property — WebGL never sees the cascade.

  it("never returns NaN for a CSS custom property", () => {
    const v = hexToVec3("var(--pl-line-strong)")
    expect(v.every(Number.isFinite)).toBe(true)
  })

  it("never returns NaN for any non-hex input", () => {
    for (const bad of ["var(--x)", "rebeccapurple", "rgb(1,2,3)", "", "#", "#12", "#12345", "nonsense"]) {
      const v = hexToVec3(bad)
      expect(v.every(Number.isFinite), `hexToVec3(${JSON.stringify(bad)}) produced a non-finite channel`).toBe(true)
    }
  })

  it("gives the real token hex real channels", () => {
    // The three tones the background actually ships, from tokens.color.
    for (const hex of [tokens.color.lineStrong, tokens.color.inkSubtle, tokens.color.inkMuted]) {
      const v = hexToVec3(hex)
      expect(v.every(Number.isFinite)).toBe(true)
      expect(v.every((c) => c > 0 && c < 1)).toBe(true)
    }
  })

  it("converts #808080 to equal rgb channels", () => {
    const v = hexToVec3("#808080")
    expect(v[0]).toBeCloseTo(0x80 / 255)
    expect(v[0]).toBeCloseTo(v[1])
    expect(v[1]).toBeCloseTo(v[2])
  })

  it("works without a leading hash", () => {
    const v = hexToVec3("aabbcc")
    expect(v[0]).toBeCloseTo(0xaa / 255)
    expect(v[1]).toBeCloseTo(0xbb / 255)
    expect(v[2]).toBeCloseTo(0xcc / 255)
  })

  it("returns a three-channel tuple in 0..1", () => {
    const v = hexToVec3("#123456")
    expect(Array.isArray(v)).toBe(true)
    expect(v).toHaveLength(3)
    for (const c of v) {
      expect(c).toBeGreaterThanOrEqual(0)
      expect(c).toBeLessThanOrEqual(1)
    }
  })

  it("is deterministic", () => {
    expect(hexToVec3("#abcdef")[0]).toBe(hexToVec3("#abcdef")[0])
  })

  it("gray palette colors are neutral (r=g=b)", () => {
    for (const hex of ["#d4d4d4", "#9e9e9e", "#616161"]) {
      const v = hexToVec3(hex)
      expect(v[0]).toBeCloseTo(v[1])
      expect(v[1]).toBeCloseTo(v[2])
    }
  })

  it("gray palette progresses from light to dark", () => {
    const light = hexToVec3("#d4d4d4")
    const mid   = hexToVec3("#9e9e9e")
    const dark  = hexToVec3("#616161")
    expect(light[0]).toBeGreaterThan(mid[0])
    expect(mid[0]).toBeGreaterThan(dark[0])
  })
})

// ─── ColorBends component ─────────────────────────────────────────────────────

describe("ColorBends", () => {
  it("renders a div container", () => {
    const { container } = render(<ColorBends />)
    expect(container.querySelector("div")).not.toBeNull()
  })

  it("renders exactly one div", () => {
    const { container } = render(<ColorBends />)
    expect(container.querySelectorAll("div")).toHaveLength(1)
  })

  it("creates exactly one WebGL context on mount", () => {
    render(<ColorBends />)
    expect(GLMock.contexts).toHaveLength(1)
  })

  it("compiles and links the shader program on mount", () => {
    render(<ColorBends />)
    const gl = GLMock.contexts[0]
    expect(gl.compileShader).toHaveBeenCalledTimes(2)   // vertex + fragment
    expect(gl.linkProgram).toHaveBeenCalledTimes(1)
    expect(gl.drawArrays).toHaveBeenCalled()
  })

  it("renders nothing and throws nothing when WebGL is unavailable", () => {
    // Blocklisted GPU, ancient driver, or a browser with WebGL disabled: the
    // component must leave the container empty so the static CSS gradient shows
    // through, rather than appending a permanently blank canvas.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
    const { container } = render(<ColorBends />)
    expect(container.querySelector("canvas")).toBeNull()
  })

  it("appends the canvas to the container div", () => {
    const { container } = render(<ColorBends />)
    const canvas = container.querySelector("canvas")
    expect(canvas).not.toBeNull()
  })

  it("starts requestAnimationFrame (normal motion)", () => {
    render(<ColorBends />)
    expect(requestAnimationFrame).toHaveBeenCalled()
  })

  it("does not start RAF when prefers-reduced-motion is active", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true, configurable: true,
      value: vi.fn((q: string) => ({
        matches: q.includes("reduce"), media: q,
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
      })),
    })
    const raf = vi.fn(() => 0)
    vi.stubGlobal("requestAnimationFrame", raf)
    render(<ColorBends />)
    expect(raf).not.toHaveBeenCalled()
  })

  it("stops the loop when reduced motion is switched on mid-session", () => {
    // The preference is a system setting, not a page load: reading it once at
    // mount left the loop running for anyone who turned it on without reloading.
    let onChange: ((e: { matches: boolean }) => void) | null = null
    Object.defineProperty(window, "matchMedia", {
      writable: true, configurable: true,
      value: vi.fn((q: string) => ({
        matches: false, media: q,
        addEventListener: vi.fn((_: string, cb: (e: { matches: boolean }) => void) => { onChange = cb }),
        removeEventListener: vi.fn(),
      })),
    })
    const cancel = vi.fn()
    vi.stubGlobal("cancelAnimationFrame", cancel)
    render(<ColorBends />)

    expect(onChange).toBeTypeOf("function")
    onChange!({ matches: true })
    expect(cancel).toHaveBeenCalled()
  })

  it("restarts the loop when reduced motion is switched back off", () => {
    let onChange: ((e: { matches: boolean }) => void) | null = null
    Object.defineProperty(window, "matchMedia", {
      writable: true, configurable: true,
      value: vi.fn((q: string) => ({
        matches: false, media: q,
        addEventListener: vi.fn((_: string, cb: (e: { matches: boolean }) => void) => { onChange = cb }),
        removeEventListener: vi.fn(),
      })),
    })
    render(<ColorBends />)

    onChange!({ matches: true })
    const raf = vi.fn(() => 7)
    vi.stubGlobal("requestAnimationFrame", raf)
    onChange!({ matches: false })
    expect(raf).toHaveBeenCalled()
  })

  it("calls cancelAnimationFrame on unmount", () => {
    const cancel = vi.fn()
    vi.stubGlobal("cancelAnimationFrame", cancel)
    const { unmount } = render(<ColorBends />)
    unmount()
    expect(cancel).toHaveBeenCalled()
  })

  it("deletes the program and the buffer when unmounted", () => {
    const { unmount } = render(<ColorBends />)
    const gl = GLMock.contexts[0]
    unmount()
    expect(gl.deleteProgram).toHaveBeenCalled()
    expect(gl.deleteBuffer).toHaveBeenCalled()
  })

  it("releases the GPU context when unmounted", () => {
    // A page is granted only a handful of live WebGL contexts; waiting for GC to
    // reclaim this one means a remount can fail to get a context at all.
    const { unmount } = render(<ColorBends />)
    unmount()
    expect(GLMock.loseContext).toHaveBeenCalled()
  })

  it("stops drawing when the GPU takes the context away", () => {
    const cancel = vi.fn()
    vi.stubGlobal("cancelAnimationFrame", cancel)
    const { container } = render(<ColorBends />)
    const canvas = container.querySelector("canvas")!
    const event = new Event("webglcontextlost", { cancelable: true })
    act(() => { canvas.dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)   // lets the browser restore it
    expect(cancel).toHaveBeenCalled()
  })

  it("registers ResizeObserver on mount and disconnects on unmount", () => {
    const observeSpy    = vi.fn()
    const disconnectSpy = vi.fn()
    class RO { observe = observeSpy; disconnect = disconnectSpy }
    vi.stubGlobal("ResizeObserver", RO)
    const { unmount } = render(<ColorBends />)
    expect(observeSpy).toHaveBeenCalled()
    unmount()
    expect(disconnectSpy).toHaveBeenCalled()
  })

  it("registers pointermove on window and removes it on unmount", () => {
    const addSpy    = vi.spyOn(window, "addEventListener")
    const removeSpy = vi.spyOn(window, "removeEventListener")
    const { unmount } = render(<ColorBends />)
    expect(addSpy.mock.calls.some(([e]) => e === "pointermove")).toBe(true)
    unmount()
    expect(removeSpy.mock.calls.some(([e]) => e === "pointermove")).toBe(true)
  })

  it("registers visibilitychange on document and removes it on unmount", () => {
    const addSpy    = vi.spyOn(document, "addEventListener")
    const removeSpy = vi.spyOn(document, "removeEventListener")
    const { unmount } = render(<ColorBends />)
    expect(addSpy.mock.calls.some(([e]) => e === "visibilitychange")).toBe(true)
    unmount()
    expect(removeSpy.mock.calls.some(([e]) => e === "visibilitychange")).toBe(true)
  })

  it("falls back to the static gradient when the shader fails to compile", () => {
    // A driver that rejects the shader must not leave a blank canvas over the page.
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => {
      const gl = GLMock.make()
      gl.getShaderParameter = vi.fn(() => false)
      return gl
    }) as unknown as HTMLCanvasElement["getContext"])
    const { container } = render(<ColorBends />)
    expect(container.querySelector("canvas")).toBeNull()
    expect(errorSpy).toHaveBeenCalled()
  })

  it("falls back to the static gradient when the program fails to link", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => {
      const gl = GLMock.make()
      gl.getProgramParameter = vi.fn(() => false)
      return gl
    }) as unknown as HTMLCanvasElement["getContext"])
    const { container } = render(<ColorBends />)
    expect(container.querySelector("canvas")).toBeNull()
    expect(errorSpy).toHaveBeenCalled()
  })

  it("uploads the palette as a flat vec3 array bounded by uColorCount", () => {
    render(<ColorBends colors={["#ff0000", "#00ff00"]} />)
    const gl = GLMock.contexts[0]
    const call = gl.uniform3fv.mock.calls.at(-1)!
    const flat = call[1] as Float32Array
    expect(flat).toHaveLength(24)                       // MAX_COLORS * 3
    expect(Array.from(flat.slice(0, 6))).toEqual([1, 0, 0, 0, 1, 0])
    expect(Array.from(flat.slice(6))).toEqual(Array(18).fill(0))  // unused slots zeroed
    expect(gl.uniform1i).toHaveBeenCalledWith(expect.objectContaining({ name: "uColorCount" }), 2)
  })

  it("never uploads more than MAX_COLORS entries", () => {
    const ten = ["#111111", "#222222", "#333333", "#444444", "#555555",
                 "#666666", "#777777", "#888888", "#999999", "#aaaaaa"]
    render(<ColorBends colors={ten} />)
    const gl = GLMock.contexts[0]
    expect(gl.uniform1i).toHaveBeenCalledWith(expect.objectContaining({ name: "uColorCount" }), 8)
  })

  it("parks the loop when the tab is hidden and restarts it when shown", () => {
    const cancel = vi.fn()
    vi.stubGlobal("cancelAnimationFrame", cancel)
    render(<ColorBends />)

    Object.defineProperty(document, "visibilityState", { value: "hidden", writable: true, configurable: true })
    document.dispatchEvent(new Event("visibilitychange"))
    expect(cancel).toHaveBeenCalled()

    const raf = vi.fn(() => 5)
    vi.stubGlobal("requestAnimationFrame", raf)
    Object.defineProperty(document, "visibilityState", { value: "visible", writable: true, configurable: true })
    document.dispatchEvent(new Event("visibilitychange"))
    expect(raf).toHaveBeenCalled()
  })

  it("accepts the full gray config without crashing", () => {
    expect(() => render(
      <ColorBends
        colors={["#d4d4d4", "#9e9e9e", "#616161"]}
        rotation={-65}
        speed={0.36}
        scale={1.4}
        frequency={1}
        warpStrength={1}
        mouseInfluence={0.8}
        noise={0}
        parallax={0.65}
        iterations={2}
        intensity={1.2}
        bandWidth={6}
        transparent
      />
    )).not.toThrow()
  })

  it("applies extra className to the container div", () => {
    const { container } = render(<ColorBends className="test-class" />)
    expect(container.querySelector("div")?.className).toContain("test-class")
  })

  it("does not throw when unmounted before RAF fires", () => {
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 99))
    const { unmount } = render(<ColorBends />)
    expect(() => unmount()).not.toThrow()
  })
})

describe("WebGL recovery", () => {
  function trackFrames() {
    let id = 0
    const pending = new Map<number, FrameRequestCallback>()
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      pending.set(++id, cb)
      return id
    })
    vi.stubGlobal("cancelAnimationFrame", (key: number) => pending.delete(key))
    return pending
  }

  it("reduces only the backing texture after sustained slow frames, ignoring pauses and isolated stalls", () => {
    const frames = trackFrames()
    vi.stubGlobal("devicePixelRatio", 2)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1600)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(1000)
    const { container, unmount } = render(<ColorBends noise={0} />)
    const canvas = container.querySelector("canvas")!
    const gl = GLMock.contexts[0]
    const tick = (time: number) => {
      expect(frames.size).toBe(1)
      const [id, callback] = [...frames.entries()][0]
      frames.delete(id)
      gl.drawArrays.mockClear()
      callback(time)
      expect(gl.drawArrays).toHaveBeenCalledTimes(1)
    }
    for (const ms of [10, 26, 420, 436, 500, 570, 650]) tick(ms)
    expect(canvas.width).toBe(3200)
    visibility("hidden")
    expect(frames.size).toBe(0)
    visibility("visible")
    tick(5000)
    expect(canvas.width).toBe(3200)
    for (const ms of [5070, 5140, 5210, 5280]) tick(ms)
    expect([canvas.width, canvas.height]).toEqual([1600, 1000])
    expect(canvas.style.width).toBe("100%")
    expect(canvas.style.height).toBe("100%")
    for (let ms = 5315; ms <= 5630; ms += 35) tick(ms)
    expect(canvas.width).toBe(1600)
    for (let ms = 5680; ms <= 5880; ms += 50) tick(ms)
    expect(canvas.width).toBe(800)
    tick(6280)
    expect(canvas.width).toBe(800)
    tick(6680)
    expect([canvas.width, canvas.height]).toEqual([400, 250])
    tick(7080)
    tick(7480)
    expect([canvas.width, canvas.height]).toEqual([400, 250])
    expect(gl.viewport).toHaveBeenLastCalledWith(0, 0, 400, 250)
    expect(gl.uniform2f).toHaveBeenCalledWith({ name: "uCanvas" }, 1600, 1000)
    act(() => { canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true })) })
    act(() => { canvas.dispatchEvent(new Event("webglcontextrestored")) })
    expect([canvas.width, canvas.height]).toEqual([3200, 2000])
    unmount()
    expect(frames.size).toBe(0)
  })

  it("keeps pixel-based noise at native resolution on a slow renderer", () => {
    const frames = trackFrames()
    vi.stubGlobal("devicePixelRatio", 2)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800)
    const { container, unmount } = render(<ColorBends noise={0.05} />)
    for (let ms = 100; ms <= 1000; ms += 100) {
      const [id, callback] = [...frames.entries()][0]
      frames.delete(id)
      callback(ms)
    }
    expect(container.querySelector("canvas")!.width).toBe(2400)
    unmount()
    expect(frames.size).toBe(0)
  })

  function visibility(state: DocumentVisibilityState) {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true })
    document.dispatchEvent(new Event("visibilitychange"))
  }

  function motionControl() {
    const query = Object.assign(new EventTarget(), { matches: false })
    vi.stubGlobal("matchMedia", () => query)
    return (matches: boolean) => {
      query.matches = matches
      query.dispatchEvent(Object.assign(new Event("change"), { matches }))
    }
  }

  const gradient = (container: HTMLElement) =>
    container.querySelector<HTMLElement>('div[aria-hidden="true"][style*="gradient"]')?.style.background

  async function loadLayer() {
    let idle!: () => void
    vi.stubGlobal("requestIdleCallback", (fn: () => void) => { idle = fn; return 1 })
    const view = render(<ColorBendsLayer />)
    const initial = gradient(view.container)
    expect(initial).toContain("radial-gradient")
    await act(async () => { idle() })
    // Wait for the lazy child, or the Suspense fallback alone would pass this test.
    await waitFor(() => expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalled())
    return { ...view, initial }
  }

  it.each(["unavailable", "throw", "compile", "fragment", "program", "link", "buffer"])("keeps the original gradient after idle on %s failure", async (failure) => {
    const frames = trackFrames()
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => {
      if (failure === "unavailable") return null
      if (failure === "throw") throw new Error("Context unavailable")
      const gl = GLMock.make()
      if (failure === "compile") gl.getShaderParameter = vi.fn(() => false)
      if (failure === "fragment") gl.createShader = vi.fn().mockReturnValueOnce({}).mockReturnValueOnce(null)
      if (failure === "program") gl.createProgram = vi.fn(() => null)
      if (failure === "link") gl.getProgramParameter = vi.fn(() => false)
      if (failure === "buffer") gl.createBuffer = vi.fn(() => null)
      return gl as unknown as WebGLRenderingContext
    })
    const { container, initial } = await loadLayer()
    expect(gradient(container)).toBe(initial)
    expect(container.querySelector("canvas")).toBeNull()
    expect(frames.size).toBe(0)
    if (failure === "fragment") expect(GLMock.contexts[0].deleteShader).toHaveBeenCalledTimes(1)
    if (failure === "program") expect(GLMock.contexts[0].deleteShader).toHaveBeenCalledTimes(2)
  })

  it("shows CSS only while lost, then draws with a rebuilt program and palette on the same canvas", async () => {
    const frames = trackFrames()
    const { container, initial, unmount } = await loadLayer()
    const canvas = container.querySelector("canvas")!
    const gl = GLMock.contexts[0]
    const palette = gl.uniform3fv.mock.calls.at(-1)![1]
    expect(gradient(container)).toBeUndefined()
    expect(frames.size).toBe(1)
    act(() => { canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true })) })
    expect(gradient(container)).toBe(initial)
    expect(frames.size).toBe(0)
    gl.drawArrays.mockClear()
    act(() => { canvas.dispatchEvent(new Event("webglcontextrestored")) })
    expect(container.querySelector("canvas")).toBe(canvas)
    expect(gl.linkProgram).toHaveBeenCalledTimes(2)
    expect(gl.createBuffer).toHaveBeenCalledTimes(2)
    expect(gl.uniform3fv).toHaveBeenCalledTimes(2)
    expect(gl.uniform3fv.mock.calls.at(-1)![1]).toEqual(palette)
    expect(gl.drawArrays).toHaveBeenCalled()
    expect(gradient(container)).toBeUndefined()
    expect(frames.size).toBe(1)
    const [id, nextFrame] = [...frames.entries()][0]
    frames.delete(id)
    gl.drawArrays.mockClear()
    nextFrame(32)
    expect(gl.drawArrays).toHaveBeenCalledTimes(1)
    expect(frames.size).toBe(1)
    unmount()
    expect(frames.size).toBe(0)
  })

  it("blocks visibility, motion, resize and palette draws until restoration, then honours reduced motion", () => {
    const frames = trackFrames()
    const reduce = motionControl()
    let resize!: () => void
    vi.stubGlobal("ResizeObserver", class extends ObserverStub {
      constructor(callback: () => void) { super(); resize = callback }
    })
    const { container, rerender, unmount } = render(<ColorBends colors={["#fff"]} transparent={false} />)
    const canvas = container.querySelector("canvas")!
    const gl = GLMock.contexts[0]
    const staleFrame = [...frames.values()][0]
    act(() => { canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true })) })
    gl.drawArrays.mockClear()
    gl.uniform3fv.mockClear()
    gl.clearColor.mockClear()
    gl.uniform1i.mockClear()
    visibility("hidden")
    visibility("visible")
    expect(frames.size).toBe(0)
    reduce(true)
    reduce(false)
    expect(frames.size).toBe(0)
    reduce(true)
    resize()
    staleFrame(16)
    rerender(<ColorBends colors={["#f00"]} transparent={false} />)
    expect(gl.drawArrays).not.toHaveBeenCalled()
    expect(gl.uniform3fv).not.toHaveBeenCalled()
    act(() => { canvas.dispatchEvent(new Event("webglcontextrestored")) })
    expect(gl.drawArrays).toHaveBeenCalled()
    expect(gl.clearColor).toHaveBeenLastCalledWith(0, 0, 0, 1)
    expect(gl.uniform1i).toHaveBeenCalledWith(expect.objectContaining({ name: "uTransparent" }), 0)
    expect(gl.uniform3fv.mock.calls.at(-1)![1].slice(0, 3)).toEqual(new Float32Array([1, 0, 0]))
    gl.drawArrays.mockClear()
    rerender(<ColorBends colors={["#00f"]} transparent={false} />)
    expect(gl.uniform3fv.mock.calls.at(-1)![1].slice(0, 3)).toEqual(new Float32Array([0, 0, 1]))
    expect(gl.drawArrays).toHaveBeenCalledTimes(1)
    expect(GLMock.contexts).toHaveLength(1)
    expect(frames.size).toBe(0)
    reduce(false)
    expect(frames.size).toBe(1)
    unmount()
    expect(frames.size).toBe(0)
  })

  it("rebuilds while hidden without starting a second loop or reviving an unmounted canvas", () => {
    const frames = trackFrames()
    const colors = ["#abc"]
    const { container, rerender, unmount } = render(<ColorBends colors={colors} />)
    const canvas = container.querySelector("canvas")!
    const gl = GLMock.contexts[0]
    visibility("hidden")
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }))
      canvas.dispatchEvent(new Event("webglcontextrestored"))
    })
    expect(gl.linkProgram).toHaveBeenCalledTimes(2)
    expect(frames.size).toBe(0)
    visibility("visible")
    visibility("visible")
    expect(frames.size).toBe(1)

    // A settings change creates a new context even if the palette reference is stable.
    rerender(<ColorBends colors={colors} speed={0.4} />)
    const next = GLMock.contexts[1]
    expect(next.uniform3fv.mock.calls.at(-1)![1]).toEqual(gl.uniform3fv.mock.calls.at(-1)![1])
    expect(frames.size).toBe(1)
    const replacement = container.querySelector("canvas")!
    act(() => { replacement.dispatchEvent(new Event("webglcontextlost", { cancelable: true })) })
    unmount()
    replacement.dispatchEvent(new Event("webglcontextrestored"))
    expect(next.linkProgram).toHaveBeenCalledTimes(1)
    expect(frames.size).toBe(0)
  })

  it.each(["link", "exception"])("keeps the fallback if recovery fails (%s) and ignores events after unmount", async (failure) => {
    const frames = trackFrames()
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { container, initial, unmount } = await loadLayer()
    const canvas = container.querySelector("canvas")!
    const gl = GLMock.contexts[0]
    if (failure === "link") gl.getProgramParameter.mockReturnValue(false)
    else gl.createBuffer.mockImplementationOnce(() => { throw new Error("Buffer unavailable") })
    gl.drawArrays.mockClear()
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }))
      canvas.dispatchEvent(new Event("webglcontextrestored"))
    })
    expect(gl.linkProgram).toHaveBeenCalledTimes(2)
    expect(gradient(container)).toBe(initial)
    expect(container.querySelector("canvas")).toBeNull()
    expect(GLMock.loseContext).toHaveBeenCalledTimes(1)
    visibility("visible")
    expect(gl.drawArrays).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
    unmount()
    gl.getProgramParameter.mockReturnValue(true)
    canvas.dispatchEvent(new Event("webglcontextrestored"))
    expect(gl.linkProgram).toHaveBeenCalledTimes(2)
    expect(GLMock.loseContext).toHaveBeenCalledTimes(1)
    expect(frames.size).toBe(0)
  })

  it("waits for a usable context if another loss happens during recovery", async () => {
    const frames = trackFrames()
    const { container, initial } = await loadLayer()
    const canvas = container.querySelector("canvas")!
    const gl = GLMock.contexts[0]
    gl.isContextLost.mockReturnValueOnce(true)
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }))
      canvas.dispatchEvent(new Event("webglcontextrestored"))
    })
    visibility("visible")
    expect(frames.size).toBe(0)
    expect(gradient(container)).toBe(initial)
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }))
      canvas.dispatchEvent(new Event("webglcontextrestored"))
    })
    expect(gradient(container)).toBeUndefined()
    expect(frames.size).toBe(1)
  })
})

// ─── ColorBendsLayer ──────────────────────────────────────────────────────────

describe("ColorBendsLayer", () => {
  afterEach(() => {
    nav.pathname = "/"
  })

  it("goes live on the landing page only after load and an idle moment", async () => {
    vi.useFakeTimers()
    try {
      render(<ColorBendsLayer />)
      // Mounted, loaded (jsdom is "complete"), but not yet idle: still the static gradient,
      // so the shader's first long task cannot land on top of hydration.
      expect(GLMock.contexts).toHaveLength(0)
      await act(async () => { await vi.advanceTimersByTimeAsync(700) })
    } finally {
      vi.useRealTimers()
    }
    await waitFor(() => expect(GLMock.contexts.length).toBeGreaterThan(0))
  })

  it("stays static on every other route, even on a capable desktop", async () => {
    nav.pathname = "/tasks"
    const { container } = render(<ColorBendsLayer />)
    await new Promise((r) => setTimeout(r, 900))
    expect(GLMock.contexts).toHaveLength(0)
    expect(container.querySelector('div[aria-hidden="true"]')?.getAttribute("style") ?? "").toContain("gradient")
  })

  it("renders without crashing", () => {
    expect(() => render(<ColorBendsLayer />)).not.toThrow()
  })

  it("replaces the gradient with the lazy canvas after idle on desktop", async () => {
    let runIdle!: () => void
    vi.stubGlobal("requestIdleCallback", (fn: () => void) => { runIdle = fn; return 1 })
    const { container } = render(<ColorBendsLayer />)
    expect(container.querySelector("canvas")).toBeNull()
    await act(async () => { runIdle() })
    await waitFor(() => expect(container.querySelector("canvas")).not.toBeNull())
    expect(GLMock.contexts).toHaveLength(1)
    expect(container.querySelector('[style*="gradient"]')).toBeNull()
  })

  it("wrapper has fixed inset-0 -z-10 classes", async () => {
    const { container } = render(<ColorBendsLayer />)
    await waitFor(() => {
      expect(container.querySelector(".fixed.inset-0.-z-10")).not.toBeNull()
    })
  })

  it("wrapper has pointer-events-none (background does not block clicks)", async () => {
    const { container } = render(<ColorBendsLayer />)
    await waitFor(() => {
      expect(container.querySelector(".pointer-events-none")).not.toBeNull()
    })
  })

  it("unmounts cleanly without throwing", async () => {
    const { unmount } = render(<ColorBendsLayer />)
    expect(() => unmount()).not.toThrow()
  })

  // T4.10 — `iterations` is no longer hard-coded; it adapts to navigator.hardwareConcurrency.
  // The layer still renders cleanly across the three core-count buckets.
  it.each([
    ["low-end mobile", 2],
    ["typical laptop", 4],
    ["desktop / workstation", 16],
  ])("renders without throwing on %s (%i cores)", async (_label, cores) => {
    Object.defineProperty(navigator, "hardwareConcurrency", {
      configurable: true,
      get: () => cores,
    })

    const { container } = render(<ColorBendsLayer />)
    await waitFor(() => expect(container.querySelector("div")).not.toBeNull())
  })

  const expectStaticGradient = async () => {
    const idle = vi.fn((fn: () => void) => { fn(); return 1 })
    vi.stubGlobal("requestIdleCallback", idle)
    const { container } = render(<ColorBendsLayer />)
    await act(async () => { window.dispatchEvent(new Event("load")) })
    // A desktop starts on the same gradient. Even scheduling the upgrade here is a regression.
    expect(idle).not.toHaveBeenCalled()
    expect(container.querySelector("canvas")).toBeNull()
    expect(GLMock.contexts).toHaveLength(0)
    const bg = container.querySelector('div[aria-hidden="true"]')
    expect(bg).not.toBeNull()
    expect(bg?.getAttribute("style") ?? "").toContain("gradient")
  }

  it("renders the static gradient (no WebGL) on a low-core device", async () => {
    Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, get: () => 2 })
    await expectStaticGradient()
  })

  it("renders the static gradient on a coarse-pointer (touch) device", async () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true, configurable: true,
      value: vi.fn((q: string) => ({
        matches: q.includes("coarse"), media: q,
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
      })),
    })
    await expectStaticGradient()
  })

  it("renders the static gradient on a small viewport", async () => {
    vi.stubGlobal("innerWidth", 375)
    await expectStaticGradient()
  })

  it("renders the static gradient when Save-Data is enabled", async () => {
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } })
    await expectStaticGradient()
  })

  it("renders the static gradient on a low-memory device", async () => {
    Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 2 })
    await expectStaticGradient()
  })
})
