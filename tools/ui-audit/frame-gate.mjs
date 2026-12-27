export function installFrameGate() {
  // Simulate a throttled tab. Keep browser timers, input and the exit fallback
  // running while holding only the animation callbacks, including Motion's.
  const nativeFrame = window.requestAnimationFrame.bind(window)
  const nativeCancel = window.cancelAnimationFrame.bind(window)
  const held = new Map()
  window.requestAnimationFrame = callback => {
    const id = nativeFrame(time => {
      if (window.holdFrames) held.set(id, callback)
      else callback(time)
    })
    return id
  }
  window.cancelAnimationFrame = id => {
    held.delete(id)
    nativeCancel(id)
  }
  window.resumeFrames = () => {
    window.holdFrames = false
    for (const callback of held.values()) nativeFrame(callback)
    held.clear()
  }
}
