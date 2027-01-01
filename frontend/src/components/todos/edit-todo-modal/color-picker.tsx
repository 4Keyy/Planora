"use client"
/**
 * @colour-data — hue-wheel geometry.
 *
 * The gradient stops below are the six primaries of the HSL colour wheel. They
 * describe the picker's coordinate space; they are not a palette and substituting
 * tokens for them would make the wheel stop being a wheel.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { CATEGORY_COLOR_SWATCHES } from "./utils"

// ── Color math ───────────────────────────────────────────────────────────────

function hsvToHex(h: number, s: number, v: number): string {
  const hh = h / 360
  const i  = Math.floor(hh * 6)
  const f  = hh * 6 - i
  const p  = v * (1 - s)
  const q  = v * (1 - f * s)
  const t  = v * (1 - (1 - f) * s)
  let r: number, g: number, b: number
  switch (i % 6) {
    case 0: r = v; g = t; b = p; break
    case 1: r = q; g = v; b = p; break
    case 2: r = p; g = v; b = t; break
    case 3: r = p; g = q; b = v; break
    case 4: r = t; g = p; b = v; break
    default: r = v; g = p; b = q
  }
  const hex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0")
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

function hexToHsv(hex: string): [number, number, number] {
  const clean = hex.replace("#", "")
  if (clean.length !== 6) return [210, 0.8, 0.9]
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255
  const max  = Math.max(r, g, b)
  const min  = Math.min(r, g, b)
  const diff = max - min
  let h = 0
  if (diff > 0) {
    if (max === r)      h = ((g - b) / diff + 6) % 6
    else if (max === g) h = (b - r) / diff + 2
    else                h = (r - g) / diff + 4
    h *= 60
  }
  return [h, max === 0 ? 0 : diff / max, max]
}

function isValidHex(hex: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(hex)
}

// ── Component ────────────────────────────────────────────────────────────────

interface ColorPickerProps {
  value: string        // hex like "#0ea5e9"
  onChange: (hex: string) => void
}

export function ColorPicker({ value, onChange }: ColorPickerProps) {
  const [hue, setHue]           = useState(210)
  const [sat, setSat]           = useState(0.8)
  const [bri, setBri]           = useState(0.9)
  const [hexInput, setHexInput] = useState(value)

  const canvasRef = useRef<HTMLDivElement>(null)
  const dragging  = useRef(false)

  // Sync incoming value → internal HSV (only on external change)
  useEffect(() => {
    if (!isValidHex(value)) return
    const [h, s, v] = hexToHsv(value)
    setHue(Math.round(h))
    setSat(s)
    setBri(v)
    setHexInput(value)
  }, [value])

  const emitColor = useCallback((h: number, s: number, v: number) => {
    const hex = hsvToHex(h, s, v)
    setHexInput(hex)
    onChange(hex)
  }, [onChange])

  // 2-D canvas pointer handling
  const updateFromCanvas = useCallback((e: PointerEvent | React.PointerEvent) => {
    const el = canvasRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left)  / rect.width))
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top)   / rect.height))
    const newSat = x
    const newBri = 1 - y
    setSat(newSat)
    setBri(newBri)
    emitColor(hue, newSat, newBri)
  }, [hue, emitColor])

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = true
    ;(e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId)
    updateFromCanvas(e)
  }
  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    updateFromCanvas(e)
  }
  const handleCanvasPointerUp = () => { dragging.current = false }

  // Hue slider
  const handleHueChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const h = Number(e.target.value)
    setHue(h)
    emitColor(h, sat, bri)
  }

  // Autofill can replace the full string without dispatching a paste event.
  // Check the replacement here. A native maxlength can truncate a selected
  // value to a single hash as the opening panel scrolls the field into view.
  const handleHexInput = (input: string) => {
    if (input.length > 7) return
    const digits = input.replace(/^#/, "")
    if (digits.length > 6) return
    const raw = "#" + digits
    setHexInput(raw)
    if (isValidHex(raw)) {
      const [h, s, v] = hexToHsv(raw)
      setHue(Math.round(h))
      setSat(s)
      setBri(v)
      onChange(raw)
    }
  }

  const previewHex  = hsvToHex(hue, sat, bri)
  const pureHueHex  = hsvToHex(hue, 1, 1)
  const selectorX   = sat * 100
  const selectorY   = (1 - bri) * 100

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>

      {/* ── 2-D Saturation / Brightness canvas ── */}
      <div
        ref={canvasRef}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerLeave={handleCanvasPointerUp}
        style={{
          position: "relative",
          height: 148,
          borderRadius: 10,
          overflow: "hidden",
          cursor: "crosshair",
          userSelect: "none",
          touchAction: "none",
        }}
      >
        {/* Layer 1: white → hue color */}
        <div style={{
          position: "absolute", inset: 0,
          // Colour-space geometry, not theme: the saturation axis runs from pure
          // white to the pure hue and the value axis to pure black, by definition.
          background: `linear-gradient(to right, #ffffff, ${pureHueHex})`,
        }} />
        {/* Layer 2: transparent → black */}
        <div style={{
          position: "absolute", inset: 0,
          background: "linear-gradient(to bottom, transparent, #000000)",
        }} />
        {/* Selector circle */}
        <div
          style={{
            position: "absolute",
            left: `${selectorX}%`,
            top:  `${selectorY}%`,
            transform: "translate(-50%, -50%)",
            width: 16,
            height: 16,
            borderRadius: "50%",
            border: "2px solid var(--pl-paper)",
            boxShadow: "0 0 0 1px rgba(0,0,0,0.3), 0 2px 6px rgba(0,0,0,0.25)",
            pointerEvents: "none",
            background: previewHex,
          }}
        />
      </div>

      {/* ── Hue slider ── */}
      <div className="relative my-0 h-11 rounded-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">
        {/* Rainbow strip */}
        <div style={{
          position: "absolute", inset: "15px 0", borderRadius: 7,
          background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)",
        }} />
        {/* Thumb */}
        <div style={{
          position: "absolute",
          left: `${(hue / 360) * 100}%`,
          top: "50%",
          transform: "translate(-50%, -50%)",
          width: 20,
          height: 20,
          borderRadius: "50%",
          background: pureHueHex,
          border: "2px solid var(--pl-paper)",
          boxShadow: "0 0 0 1px rgba(0,0,0,0.15), 0 2px 6px rgba(0,0,0,0.2)",
          pointerEvents: "none",
          zIndex: 1,
        }} />
        {/* Invisible range input for interaction */}
        <input
          type="range"
          aria-label="Hue"
          aria-valuetext={`${hue}°`}
          min="0"
          max="360"
          value={hue}
          onChange={handleHueChange}
          style={{
            position: "absolute", inset: 0,
            width: "100%", height: "100%",
            opacity: 0, cursor: "pointer", margin: 0,
          }}
        />
      </div>

      {/* ── Preview + hex input row ── */}
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {/* Color preview chip */}
        <div style={{
          width: 32, height: 32,
          borderRadius: 8,
          background: previewHex,
          border: "1px solid rgba(0,0,0,0.1)",
          flexShrink: 0,
          boxShadow: "0 2px 6px rgba(0,0,0,0.12)",
        }} />
        {/* Hex input. The grey box IS the field: its edge turns ink with a halo while the
            input inside has focus (globals.css `.field-shell`), and the input draws nothing. */}
        <div className="field-shell flex min-w-0 flex-1 items-center rounded-sm border border-line bg-paper px-2.5">
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--pl-ink-muted)", marginRight: 2 }}>#</span>
          <input
            value={hexInput.replace("#", "")}
            onChange={(e) => handleHexInput(e.target.value)}
            onPaste={event => {
              const text = event.clipboardData.getData("text/plain").trim()
              if (!isValidHex(text)) return
              // Replace a previous selection even if the cursor is at its end.
              event.preventDefault()
              handleHexInput(text)
            }}
            spellCheck={false}
            aria-label="Hex colour"
            className="field-naked h-11 min-w-0 text-body sm:text-body-sm"
            style={{
              flex: 1, border: "none", background: "transparent",
              fontWeight: 700, color: "var(--pl-ink)", fontFamily: "monospace", letterSpacing: "0.04em",
              padding: "8px 0",
            }}
          />
        </div>
      </div>

      {/* ── Preset swatches ── */}
      <div>
        <div style={{
          fontSize: 12, fontWeight: 700, letterSpacing: "0.05em",
          textTransform: "uppercase", color: "var(--pl-ink-muted)", marginBottom: 7,
        }}>
          Presets
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(44px,1fr))] justify-items-center gap-y-1">
          {CATEGORY_COLOR_SWATCHES.map((c) => {
            const isActive = value.toLowerCase() === c.toLowerCase()
            return (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                aria-pressed={isActive}
                onClick={() => onChange(c)}
                className="group/preset grid h-11 w-11 place-items-center rounded-full border-2 border-transparent transition-colors duration-fast hover:bg-paper aria-pressed:border-ink"
              >
                <span aria-hidden className="h-7 w-7 rounded-full shadow-sm transition-transform duration-fast ease-emphasized motion-safe:group-hover/preset:scale-110 motion-safe:group-active/preset:scale-95"
                  style={{ backgroundColor: c }} />
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
