import { describe, expect, it, vi } from "vitest"
import { dropMorph, foldFromOrigin, dropIntoView, morphAt, morphFrom } from "@/hooks/use-origin-morph"
import { EASE_STANDARD } from "@/lib/animations"

const button = { left: 80, top: 24, width: 44, height: 44 }
const rect = { left: 180, top: 110, width: 768, height: 520 }
const morph = morphFrom(button, rect, 22, 16)

function trackedElement() {
  const node = document.createElement("div")
  const animation = {
    startTime: null as number | null,
    effect: { getComputedTiming: () => ({ progress: 0.25 }) },
    onfinish: null as (() => void) | null,
    cancel: vi.fn(),
    finish: vi.fn(),
    commitStyles: vi.fn(),
  }
  const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => animation)
  Object.defineProperty(node, "animate", { value: animate, configurable: true })
  return { node, animate, animation }
}

describe("shared origin entrance", () => {
  it("keeps growth on the live spring and reverses a keyboard drop at its visible pose", () => {
    const surface = trackedElement()
    expect(dropIntoView(surface.node, morph, 0, vi.fn())).toBeUndefined()
    expect(surface.animate).not.toHaveBeenCalled()
    const drop = dropMorph(16, -12, 0.96)
    const cancel = dropIntoView(surface.node, drop, 0.2, vi.fn())!
    const poses = surface.animate.mock.calls[0][0]
    expect(poses).toHaveLength(2)
    expect(poses[0].opacity).toBe(0.2)
    expect(poses[1].transform).toBe("translate(0px, 0px) scale(1, 1)")
    expect(cancel()).toBeCloseTo(0.4)
    expect(surface.animation.cancel).toHaveBeenCalledOnce()
    expect(surface.animation.onfinish).toBeNull()
  })
})

describe("shared origin exit", () => {
  it("anchors both layers to the exit time even when the last frame is stale", () => {
    const doc = document.implementation.createHTMLDocument()
    Object.defineProperty(doc, "timeline", { value: { currentTime: 38.5 } })
    const surface = trackedElement()
    const content = trackedElement()
    surface.node.append(content.node)
    doc.body.append(surface.node)
    const now = vi.spyOn(performance, "now").mockReturnValue(123.5)
    try {
      const cancel = foldFromOrigin(surface.node, morph, 1, 220, vi.fn())
      cancel?.()
      expect(surface.animation.startTime).toBe(123.5)
      expect(content.animation.startTime).toBe(123.5)
    } finally {
      now.mockRestore()
    }
  })

  it.each([true, false])("finishes a stalled timeline unless the fold was reversed (reversed %s)", reversed => {
    vi.useFakeTimers()
    try {
      const surface = trackedElement()
      const content = trackedElement()
      const done = vi.fn()
      surface.node.append(content.node)
      const cancel = foldFromOrigin(surface.node, morph, 1, 220, done)
      vi.advanceTimersByTime(219)
      expect(surface.animation.finish).not.toHaveBeenCalled()
      expect(done).not.toHaveBeenCalled()
      if (reversed) cancel?.()
      vi.advanceTimersByTime(1)
      expect(surface.animation.finish).toHaveBeenCalledTimes(reversed ? 0 : 1)
      expect(content.animation.finish).toHaveBeenCalledTimes(reversed ? 0 : 1)
      surface.animation.onfinish?.()
      expect(done).toHaveBeenCalledTimes(reversed ? 0 : 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("uses the current opening pose and reverses from the eased fraction already travelled", () => {
    const surface = trackedElement()
    const content = trackedElement()
    surface.node.append(content.node)
    const finish = vi.fn()
    const cancel = foldFromOrigin(surface.node, morph, 0.8, 220, finish)
    const [frames, options] = surface.animate.mock.calls[0]
    const [inside, innerOptions] = content.animate.mock.calls[0]
    expect(options).toEqual({ duration: 220, easing: `cubic-bezier(${EASE_STANDARD})`, fill: "both" })
    expect(innerOptions).toEqual(options)
    expect(inside).toHaveLength(frames.length)
    for (const [i, frame] of frames.entries()) {
      const pose = morphAt(0.8 * (frames.length - i - 1) / (frames.length - 1), morph)
      expect(frame).toEqual({
        transform: `translate(${pose.x}px, ${pose.y}px) scale(${pose.sx}, ${pose.sy})`,
        borderRadius: pose.radius,
        opacity: pose.opacity,
      })
      expect(inside[i]).toEqual({
        transform: `scale(${pose.contentScaleX}, ${pose.contentScaleY})`,
        opacity: pose.contentOpacity,
      })
    }
    expect(cancel?.()).toBeCloseTo(0.6)
    expect(surface.animation.onfinish).toBeNull()
    expect(surface.animation.cancel).toHaveBeenCalledOnce()
    expect(content.animation.cancel).toHaveBeenCalledOnce()
    expect(finish).not.toHaveBeenCalled()
  })

  it("fades in place under reduced motion and holds the endpoint through detach", () => {
    const surface = trackedElement()
    const content = trackedElement()
    const finish = vi.fn()
    surface.node.append(content.node)
    document.body.append(surface.node)
    try {
      foldFromOrigin(surface.node, dropMorph(16, 0, 1), 0.5, 160, finish)
      const [frames] = surface.animate.mock.calls[0]
      expect(frames.map(f => f.opacity)).toEqual([0.5, 0])
      expect(frames[0].transform).toEqual(frames[1].transform)
      expect(content.animate).not.toHaveBeenCalled()
      surface.animation.onfinish?.()
      expect(surface.animation.commitStyles).toHaveBeenCalledOnce()
      expect(finish).toHaveBeenCalledOnce()
    } finally {
      surface.node.remove()
    }
  })

  it("uses the existing motion path without a native animation API", () => {
    const panel = document.createElement("div")
    panel.append(document.createElement("div"))
    Object.defineProperty(panel, "animate", { value: undefined })
    expect(foldFromOrigin(panel, morph, 1, 220, vi.fn())).toBeUndefined()
  })
})
