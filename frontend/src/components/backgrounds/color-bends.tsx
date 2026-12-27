"use client"

import { useEffect, useRef, useState } from "react"

/**
 * Animated ribbon background, drawn with raw WebGL.
 *
 * This used to be a three.js scene. three.js is a scene graph — cameras, meshes,
 * materials, a render loop that traverses all of it — and none of that was in use
 * here: the whole effect is ONE fragment shader over ONE screen-filling quad, with
 * no depth, no lighting, no second object to sort against. The library cost 506 kB
 * of JavaScript to supply a vertex buffer and a uniform setter, and it was the
 * single largest dependency in the bundle.
 *
 * The shader below is byte-for-byte the shader that ran before; only the ~90 lines
 * of plumbing changed. Two preamble differences are all that raw GL requires:
 * three.js injected `precision highp float` into every fragment shader and declared
 * the `position` and `uv` attributes, so both are written out explicitly here.
 *
 * Deliberately WebGL 1, not 2: the shader is GLSL ES 1.00 (`varying`, `gl_FragColor`)
 * and gains nothing from GLSL 3.00, while WebGL 1 is supported by a wider set of
 * older GPUs and drivers. A context that fails to create returns null and the layer
 * above falls back to the static CSS gradient — the same path a lost context takes.
 */

const MAX_COLORS = 8

const FRAG = /* glsl */ `
precision highp float;
#define MAX_COLORS ${MAX_COLORS}
uniform vec2  uCanvas;
uniform float uTime;
uniform float uSpeed;
uniform vec2  uRot;
uniform int   uColorCount;
uniform vec3  uColors[MAX_COLORS];
uniform int   uTransparent;
uniform float uScale;
uniform float uFrequency;
uniform float uWarpStrength;
uniform vec2  uPointer;
uniform float uMouseInfluence;
uniform float uParallax;
uniform float uNoise;
uniform int   uIterations;
uniform float uIntensity;
uniform float uBandWidth;
varying vec2 vUv;

void main() {
  float t = uTime * uSpeed;
  vec2 p  = vUv * 2.0 - 1.0;
  p += uPointer * uParallax * 0.1;
  vec2 rp = vec2(p.x * uRot.x - p.y * uRot.y, p.x * uRot.y + p.y * uRot.x);
  vec2 q  = vec2(rp.x * (uCanvas.x / uCanvas.y), rp.y);
  q /= max(uScale, 0.0001);
  q /= 0.5 + 0.2 * dot(q, q);
  q += 0.2 * cos(t) - 7.56;
  q += (uPointer - rp) * uMouseInfluence * 0.2;

  for (int j = 0; j < 5; j++) {
    if (j >= uIterations - 1) break;
    vec2 rr = sin(1.5 * (q.yx * uFrequency) + 2.0 * cos(q * uFrequency));
    q += (rr - q) * 0.15;
  }

  vec3  col   = vec3(0.0);
  float a     = 1.0;

  if (uColorCount > 0) {
    vec2  s      = q;
    vec3  sumCol = vec3(0.0);
    float cover  = 0.0;
    for (int i = 0; i < MAX_COLORS; ++i) {
      if (i >= uColorCount) break;
      s -= 0.01;
      vec2  r      = sin(1.5 * (s.yx * uFrequency) + 2.0 * cos(s * uFrequency));
      float m0     = length(r + sin(5.0 * r.y * uFrequency - 3.0 * t + float(i)) / 4.0);
      float kBelow = clamp(uWarpStrength, 0.0, 1.0);
      float kMix   = pow(kBelow, 0.3);
      float gain   = 1.0 + max(uWarpStrength - 1.0, 0.0);
      vec2  disp   = (r - s) * kBelow;
      vec2  warped = s + disp * gain;
      float m1     = length(warped + sin(5.0 * warped.y * uFrequency - 3.0 * t + float(i)) / 4.0);
      float m      = mix(m0, m1, kMix);
      float w      = 1.0 - exp(-uBandWidth / exp(uBandWidth * m));
      sumCol += uColors[i] * w;
      cover   = max(cover, w);
    }
    col = clamp(sumCol, 0.0, 1.0);
    a   = uTransparent > 0 ? cover : 1.0;
  } else {
    vec2 s = q;
    for (int k = 0; k < 3; ++k) {
      s -= 0.01;
      vec2  r      = sin(1.5 * (s.yx * uFrequency) + 2.0 * cos(s * uFrequency));
      float m0     = length(r + sin(5.0 * r.y * uFrequency - 3.0 * t + float(k)) / 4.0);
      float kBelow = clamp(uWarpStrength, 0.0, 1.0);
      float kMix   = pow(kBelow, 0.3);
      float gain   = 1.0 + max(uWarpStrength - 1.0, 0.0);
      vec2  disp   = (r - s) * kBelow;
      vec2  warped = s + disp * gain;
      float m1     = length(warped + sin(5.0 * warped.y * uFrequency - 3.0 * t + float(k)) / 4.0);
      float m      = mix(m0, m1, kMix);
      col[k]       = 1.0 - exp(-uBandWidth / exp(uBandWidth * m));
    }
    a = uTransparent > 0 ? max(max(col.r, col.g), col.b) : 1.0;
  }

  col *= uIntensity;

  if (uNoise > 0.0001) {
    float n = fract(sin(dot(gl_FragCoord.xy + vec2(uTime), vec2(12.9898, 78.233))) * 43758.5453123);
    col += (n - 0.5) * uNoise;
    col  = clamp(col, 0.0, 1.0);
  }

  vec3 rgb = (uTransparent > 0) ? col * a : col;
  gl_FragColor = vec4(rgb, a);
}
`

const VERT = /* glsl */ `
attribute vec2 position;
attribute vec2 uv;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position, 0.0, 1.0);
}
`

// ─── Props ────────────────────────────────────────────────────────────────────

export interface ColorBendsProps {
  colors?:         string[]
  rotation?:       number
  autoRotate?:     number
  speed?:          number
  transparent?:    boolean
  scale?:          number
  frequency?:      number
  warpStrength?:   number
  mouseInfluence?: number
  parallax?:       number
  noise?:          number
  iterations?:     number
  intensity?:      number
  bandWidth?:      number
  /**
   * Degrees the bands turn per viewport height scrolled. 0 (the default) leaves scroll
   * out of it. Read through a ref inside the frame loop and eased like the pointer, so a
   * scroll never re-renders React and never touches the context-creating effect.
   */
  scrollTurn?:     number
  className?:      string
  /** Visible until the first frame and while the context is lost. */
  fallbackBackground?: string
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** An RGB triple in 0..1, the form the `uColors` uniform array wants. */
export type Rgb = [number, number, number]

/**
 * `#abc` or `#aabbcc` (with or without the hash) to a 0..1 RGB triple.
 *
 * Anything else returns mid-grey rather than NaN. This is not defensiveness for its own
 * sake: the layer above shipped `var(--pl-line-strong)` here for a while, which parsed
 * to `[NaN, NaN, NaN]`, uploaded cleanly through `uniform3fv`, and produced a broken
 * background with no error anywhere. A uniform cannot resolve a CSS custom property —
 * WebGL never sees the cascade — so the failure has to be visible at the boundary.
 */
export function hexToVec3(hex: string): Rgb {
  const h = hex.replace("#", "").trim()
  if (!/^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(h)) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(`ColorBends: "${hex}" is not a hex colour. A uniform cannot resolve a CSS variable.`)
    }
    return [0.5, 0.5, 0.5]
  }
  const full = h.length === 3
    ? [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]
    : [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
  return [full[0] / 255, full[1] / 255, full[2] / 255]
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const sh = gl.createShader(type)
  if (!sh) return null
  gl.shaderSource(sh, source)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    // A compile failure is a developer error, not a user-facing one: report it and
    // let the caller fall back to the static gradient rather than a blank canvas.
    console.error("ColorBends shader failed to compile:", gl.getShaderInfoLog(sh))
    gl.deleteShader(sh)
    return null
  }
  return sh
}

function link(gl: WebGLRenderingContext, vert: string, frag: string): WebGLProgram | null {
  const vs = compile(gl, gl.VERTEX_SHADER, vert)
  if (!vs) return null
  const fs = compile(gl, gl.FRAGMENT_SHADER, frag)
  if (!fs) {
    gl.deleteShader(vs)
    return null
  }
  const prog = gl.createProgram()
  if (!prog) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    return null
  }
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  // The shaders belong to the program once linked; dropping our handles here means
  // a later dispose only has to delete the program.
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error("ColorBends program failed to link:", gl.getProgramInfoLog(prog))
    gl.deleteProgram(prog)
    return null
  }
  return prog
}

/** Every uniform the fragment shader declares, resolved once at link time. */
type Uniforms = Record<string, WebGLUniformLocation | null>

const UNIFORM_NAMES = [
  "uCanvas", "uTime", "uSpeed", "uRot", "uColorCount", "uColors", "uTransparent",
  "uScale", "uFrequency", "uWarpStrength", "uPointer", "uMouseInfluence",
  "uParallax", "uNoise", "uIterations", "uIntensity", "uBandWidth",
] as const

/** All handles, locations and vertex state are invalidated together on context loss. */
function createResources(gl: WebGLRenderingContext) {
  const prog = link(gl, VERT, FRAG)
  if (!prog) return null
  const u: Uniforms = {}
  for (const name of UNIFORM_NAMES) u[name] = gl.getUniformLocation(prog, name)

  // One screen-filling quad as a triangle strip: four vertices, no index buffer.
  // `uv` runs 0..1 so the fragment shader's `vUv` matches what three.js produced
  // for a PlaneGeometry.
  const quad = new Float32Array([
    -1, -1, 0, 0,
     1, -1, 1, 0,
    -1,  1, 0, 1,
     1,  1, 1, 1,
  ])
  const buffer = gl.createBuffer()
  if (!buffer) {
    gl.deleteProgram(prog)
    return null
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW)

  const aPosition = gl.getAttribLocation(prog, "position")
  const aUv       = gl.getAttribLocation(prog, "uv")
  gl.useProgram(prog)
  gl.enableVertexAttribArray(aPosition)
  gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 16, 0)
  gl.enableVertexAttribArray(aUv)
  gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8)

  gl.disable(gl.DEPTH_TEST)
  gl.disable(gl.BLEND)
  return { prog, buffer, u }
}

// ─── Component ────────────────────────────────────────────────────────────────

export function ColorBends({
  colors,
  rotation      = 90,
  autoRotate    = 0,
  speed         = 0.2,
  transparent   = true,
  scale         = 1,
  frequency     = 1,
  warpStrength  = 1,
  mouseInfluence = 1,
  parallax      = 0.5,
  noise         = 0.15,
  iterations    = 1,
  intensity     = 1.5,
  bandWidth     = 6,
  scrollTurn    = 0,
  className     = "",
  fallbackBackground,
}: ColorBendsProps) {
  const containerRef  = useRef<HTMLDivElement>(null)
  const rotationRef   = useRef(rotation)
  const autoRotateRef = useRef(autoRotate)
  const scrollTurnRef = useRef(scrollTurn)
  // The eased scroll contribution, in degrees.
  const scrollDegRef  = useRef(0)
  // Pointer in clip space: where it is, and where the render loop has eased to.
  const ptrTargetRef  = useRef<[number, number]>([0, 0])
  const ptrCurrentRef = useRef<[number, number]>([0, 0])
  const colorsRef = useRef(colors)
  const syncRef = useRef<(() => void) | null>(null)
  const [ready, setReady] = useState(false)

  // A restored program must see changes made while it had no valid uniforms.
  useEffect(() => {
    rotationRef.current = rotation
    autoRotateRef.current = autoRotate
    scrollTurnRef.current = scrollTurn
    colorsRef.current = colors
    syncRef.current?.()
  }, [rotation, autoRotate, colors, scrollTurn])

  // ── Main effect: context, program, render loop ─────────────────────────────
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    // The shader owns its own reduced-motion handling: neither the CSS rule in
    // globals.css nor framer-motion's MotionConfig can reach a requestAnimationFrame
    // loop. Below it renders one static frame and never starts the loop.
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
    let reduceMotion = motionQuery.matches

    const canvas = document.createElement("canvas")
    Object.assign(canvas.style, { width: "100%", height: "100%", display: "block" })

    setReady(false)
    let gl: WebGLRenderingContext | null
    try {
      gl = canvas.getContext("webgl", {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        // The shader emits premultiplied RGB (`col * a`), which is what the compositor
        // is told to expect here. Mismatching the two is the classic cause of a halo
        // around a transparent WebGL layer.
        premultipliedAlpha: true,
        powerPreference: "high-performance",
        preserveDrawingBuffer: false,
      })
    } catch {
      return
    }
    if (!gl) return

    let resources: ReturnType<typeof createResources> = null

    const uploadPalette = (u: Uniforms) => {
      const vecs = (colorsRef.current ?? []).filter(Boolean).slice(0, MAX_COLORS).map(hexToVec3)
      // uColors is a vec3 array: one flat Float32Array of MAX_COLORS * 3, unused
      // slots zeroed. uColorCount is what actually bounds the shader's loop.
      const flat = new Float32Array(MAX_COLORS * 3)
      vecs.forEach((v, i) => { flat[i * 3] = v[0]; flat[i * 3 + 1] = v[1]; flat[i * 3 + 2] = v[2] })
      gl.uniform3fv(u.uColors!, flat)
      gl.uniform1i(u.uColorCount!, vecs.length)
    }

    const configure = (u: Uniforms) => {
      gl.clearColor(0, 0, 0, transparent ? 0 : 1)

      // Static uniforms — the ones that only change when this effect re-runs.
      gl.uniform1f(u.uSpeed!, speed)
      gl.uniform1f(u.uScale!, scale)
      gl.uniform1f(u.uFrequency!, frequency)
      gl.uniform1f(u.uWarpStrength!, warpStrength)
      gl.uniform1f(u.uMouseInfluence!, mouseInfluence)
      gl.uniform1f(u.uParallax!, parallax)
      gl.uniform1f(u.uNoise!, noise)
      gl.uniform1i(u.uIterations!, iterations)
      gl.uniform1f(u.uIntensity!, intensity)
      gl.uniform1f(u.uBandWidth!, bandWidth)
      gl.uniform1i(u.uTransparent!, transparent ? 1 : 0)
      uploadPalette(u)
    }

    const start = performance.now()
    let last = start
    let frame: number | null = null

    const draw = () => {
      if (!resources) return
      const { u } = resources
      const now = performance.now()
      const dt = Math.min((now - last) / 1000, 0.1)
      last = now
      const elapsed = reduceMotion ? 0 : (now - start) / 1000

      gl.uniform1f(u.uTime!, elapsed)

      // Scroll turns the bands a few degrees per screen, eased so a flick reads as a
      // drift. `scrollY` and `innerHeight` are cheap reads: no layout is forced.
      const turn = scrollTurnRef.current
      const scrollTarget = turn ? (window.scrollY / Math.max(1, window.innerHeight)) * turn : 0
      scrollDegRef.current += (scrollTarget - scrollDegRef.current) * Math.min(1, dt * 4)

      const deg = (rotationRef.current % 360) + autoRotateRef.current * elapsed + scrollDegRef.current
      const rad = (deg * Math.PI) / 180
      gl.uniform2f(u.uRot!, Math.cos(rad), Math.sin(rad))

      // Smooth pointer easing, frame-rate independent.
      const cur = ptrCurrentRef.current
      const tgt = ptrTargetRef.current
      const k = Math.min(1, dt * 8)
      cur[0] += (tgt[0] - cur[0]) * k
      cur[1] += (tgt[1] - cur[1]) * k
      gl.uniform2f(u.uPointer!, cur[0], cur[1])

      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }

    syncRef.current = () => {
      if (!resources) return
      gl.useProgram(resources.prog)
      uploadPalette(resources.u)
      draw()
    }

    // Smooth bands use normalized UVs. On a slow renderer we can sample fewer
    // pixels without changing their shape, the CSS canvas size or the UI above it.
    // Noise, in contrast, is defined in physical pixels and stays at native scale.
    const minimumScale = 0.25
    let pixelBudget = Infinity
    let dpr = 1
    let previousFrame: number | null = null
    let slowTime = 0
    const resize = () => {
      if (!resources) return
      const { u } = resources
      const w = container.clientWidth  || 1
      const h = container.clientHeight || 1
      const scaleLimit = Math.max(minimumScale, Math.sqrt(pixelBudget / (w * h)))
      dpr = Math.min(window.devicePixelRatio || 1, 2, scaleLimit)
      const pw = Math.max(1, Math.round(w * dpr))
      const ph = Math.max(1, Math.round(h * dpr))
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw
        canvas.height = ph
      }
      gl.viewport(0, 0, pw, ph)
      gl.uniform2f(u.uCanvas!, w, h)
      if (frame === null) draw()
    }

    // Visibility and motion may change in either order during a loss. Only a
    // complete program can resume, and there is at most one outstanding frame.
    const schedule = () => {
      if (resources && frame === null && !reduceMotion && document.visibilityState !== "hidden") {
        frame = requestAnimationFrame(loop)
      }
    }
    const loop = (time: number) => {
      if (frame === null) return
      // Ignore isolated stalls and the first frame after a pause. Keep the
      // budget for this context so a successful downshift cannot oscillate.
      // Allow a steady 30 Hz. Below 25 Hz, react after ~240 ms of slow
      // frames, counting at most half that window for any one long task.
      const interval = previousFrame === null ? 0 : time - previousFrame
      slowTime = interval > 40 ? slowTime + Math.min(interval, 120) : 0
      previousFrame = time
      if (noise === 0 && dpr > minimumScale && slowTime >= 240) {
        pixelBudget = canvas.width * canvas.height / 4
        slowTime = 0
        resize()
      }
      frame = null
      draw()
      schedule()
    }
    const stop = () => {
      previousFrame = null
      slowTime = 0
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null
    }

    const onVis = () => {
      if (document.visibilityState === "hidden") stop()
      else {
        last = performance.now()
        schedule()
      }
    }
    const onMotionPreferenceChange = (e: MediaQueryListEvent) => {
      reduceMotion = e.matches
      if (reduceMotion) {
        stop()
        draw()
      } else {
        last = performance.now()
        schedule()
      }
    }

    const park = () => {
      stop()
      // The canvas must remain mounted to receive webglcontextrestored.
      resources = null
      canvas.style.display = "none"
      setReady(false)
    }
    const onContextLost = (e: Event) => {
      e.preventDefault()
      park()
    }

    const ro = new ResizeObserver(resize)
    let disposed = false
    const dispose = () => {
      if (disposed) return
      disposed = true
      stop()
      syncRef.current = null
      ro.disconnect()
      document.removeEventListener("visibilitychange", onVis)
      motionQuery.removeEventListener("change", onMotionPreferenceChange)
      canvas.removeEventListener("webglcontextlost", onContextLost)
      canvas.removeEventListener("webglcontextrestored", initialize)
      if (resources) {
        gl.deleteBuffer(resources.buffer)
        gl.deleteProgram(resources.prog)
        resources = null
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext()
      canvas.remove()
    }

    // Both the initial mount and restoration need a full set of resources.
    // The local React boundary cannot catch errors inside a browser event.
    const initialize = () => {
      if (disposed || resources) return
      try {
        resources = createResources(gl)
        if (!resources) {
          if (gl.isContextLost()) park()
          else dispose()
          return
        }
        configure(resources.u)
        pixelBudget = Infinity
        last = performance.now()
        resize()
        // A second loss can precede delivery of the contextlost event.
        if (gl.isContextLost()) return park()
        canvas.style.display = "block"
        setReady(true)
        schedule()
      } catch {
        console.error("ColorBends could not initialise WebGL")
        dispose()
      }
    }

    canvas.addEventListener("webglcontextlost", onContextLost)
    canvas.addEventListener("webglcontextrestored", initialize)
    document.addEventListener("visibilitychange", onVis)
    motionQuery.addEventListener("change", onMotionPreferenceChange)
    ro.observe(container)
    container.appendChild(canvas)
    initialize()
    return dispose
  }, [bandWidth, frequency, intensity, iterations, mouseInfluence, noise, parallax, scale, speed, transparent, warpStrength])

  // ── Global pointer tracking (works even with pointer-events-none) ──────────
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const onMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect()
      ptrTargetRef.current = [
        ((e.clientX - rect.left)  / (rect.width  || 1)) * 2 - 1,
       -(((e.clientY - rect.top) / (rect.height || 1)) * 2 - 1),
      ]
    }
    window.addEventListener("pointermove", onMove, { passive: true })
    return () => window.removeEventListener("pointermove", onMove)
  }, [])

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      style={ready ? undefined : { background: fallbackBackground }}
      className={`w-full h-full overflow-hidden${className ? ` ${className}` : ""}`}
    />
  )
}
