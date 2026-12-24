import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAutosave, type UseAutosaveOptions } from "@/hooks/use-autosave"

/**
 * Drive the hook with mutable options so a single render can change `value`
 * (mirroring how a form's state feeds the hook) and assert the resulting saves.
 */
function setup<T>(initial: UseAutosaveOptions<T>) {
  const onSave = vi.fn(initial.onSave)
  const { result, rerender, unmount } = renderHook(
    (props: UseAutosaveOptions<T>) => useAutosave(props),
    { initialProps: { ...initial, onSave } as UseAutosaveOptions<T> },
  )
  return {
    result,
    onSave,
    unmount,
    update: (next: Partial<UseAutosaveOptions<T>>) =>
      rerender({ ...initial, onSave, ...next } as UseAutosaveOptions<T>),
  }
}

describe("useAutosave", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it("does not save the initial value (the baseline is the opening state)", async () => {
    const { onSave } = setup({ value: "hello", onSave: vi.fn().mockResolvedValue(undefined), delay: 300 })
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(onSave).not.toHaveBeenCalled()
  })

  it("debounces a burst of changes into a single save of the latest value", async () => {
    const { onSave, update } = setup<string>({ value: "a", onSave: vi.fn().mockResolvedValue(undefined), delay: 300 })

    update({ value: "ab" })
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    update({ value: "abc" })
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    update({ value: "abcd" })
    expect(onSave).not.toHaveBeenCalled() // still within the debounce window

    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith("abcd")
  })

  it("reports status transitions idle → saving → saved", async () => {
    let resolve!: () => void
    const onSave = vi.fn().mockImplementation(() => new Promise<void>((r) => { resolve = () => r() }))
    const { result, update } = setup<string>({ value: "a", onSave, delay: 100 })

    expect(result.current.status).toBe("idle")
    update({ value: "b" })
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    expect(result.current.status).toBe("saving")

    await act(async () => { resolve() })
    expect(result.current.status).toBe("saved")
  })

  it("never re-saves a value that reverts back to the baseline", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { update } = setup<string>({ value: "a", onSave, delay: 100 })

    update({ value: "b" })
    update({ value: "a" }) // reverted before the debounce fired
    await act(async () => { await vi.advanceTimersByTimeAsync(200) })
    expect(onSave).not.toHaveBeenCalled()
  })

  it("skips saving when validate() rejects the value", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { update } = setup<string>({
      value: "ok",
      onSave,
      delay: 100,
      validate: (v) => v.trim().length > 0,
    })

    update({ value: "   " }) // fails validation
    await act(async () => { await vi.advanceTimersByTimeAsync(200) })
    expect(onSave).not.toHaveBeenCalled()
  })

  it("does nothing while disabled, then resumes once enabled", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { update } = setup<string>({ value: "a", onSave, delay: 100, enabled: false })

    update({ value: "b", enabled: false })
    await act(async () => { await vi.advanceTimersByTimeAsync(200) })
    expect(onSave).not.toHaveBeenCalled()

    update({ value: "c", enabled: true })
    await act(async () => { await vi.advanceTimersByTimeAsync(200) })
    expect(onSave).toHaveBeenCalledWith("c")
  })

  it("surfaces an error status when the save rejects", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("boom"))
    const { result, update } = setup<string>({ value: "a", onSave, delay: 100 })

    update({ value: "b" })
    await act(async () => { await vi.advanceTimersByTimeAsync(150) })
    expect(result.current.status).toBe("error")
  })

  it("flush() persists a pending change immediately, cancelling the debounce", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { result, update } = setup<string>({ value: "a", onSave, delay: 1000 })

    update({ value: "b" })
    await act(async () => { await result.current.flush() })
    expect(onSave).toHaveBeenCalledWith("b")
  })

  it("flush() is a no-op when nothing changed", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { result } = setup<string>({ value: "a", onSave, delay: 100 })

    await act(async () => { await result.current.flush() })
    expect(onSave).not.toHaveBeenCalled()
  })

  it("reset() re-anchors the baseline so the new value is not seen as dirty", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { result, update } = setup<string>({ value: "a", onSave, delay: 100 })

    // Re-anchor to "b", then feed "b" as the value — must NOT trigger a save.
    act(() => { result.current.reset("b") })
    update({ value: "b" })
    await act(async () => { await vi.advanceTimersByTimeAsync(200) })
    expect(onSave).not.toHaveBeenCalled()
  })

  it("re-persists a change that arrives while a save is in flight (single-flight)", async () => {
    const resolvers: Array<() => void> = []
    const onSave = vi.fn().mockImplementation(
      () => new Promise<void>((r) => resolvers.push(() => r())),
    )
    const { update } = setup<string>({ value: "a", onSave, delay: 100 })

    update({ value: "b" })
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenLastCalledWith("b")

    // Change again mid-flight, then let the first save settle.
    update({ value: "c" })
    await act(async () => { resolvers[0]() })

    // The newer value is persisted right after the in-flight save settles — no overlap.
    expect(onSave).toHaveBeenCalledTimes(2)
    expect(onSave).toHaveBeenLastCalledWith("c")
    await act(async () => { resolvers[1]?.() })
  })

  it("flushes a pending change on unmount so nothing is lost", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { update, unmount } = setup<string>({ value: "a", onSave, delay: 1000 })

    update({ value: "b" })
    await act(async () => { unmount() })
    expect(onSave).toHaveBeenCalledWith("b")
  })

  it.each(["resolve", "reject"] as const)("drains the closing draft after a delayed %s without using the next editor", async (outcome) => {
    const first = Promise.withResolvers<void>()
    const persist = vi.fn<(value: string) => Promise<void>>().mockReturnValueOnce(first.promise).mockResolvedValue(undefined)
    const { result, update } = setup({ value: "A", onSave: persist })
    update({ value: "A1" })
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    update({ value: "A2" })
    const closed = result.current.flush()
    update({ value: "A2", enabled: false })
    const next = vi.fn().mockResolvedValue(undefined)
    act(() => result.current.reset("B"))
    update({ value: "B", onSave: next })
    expect(persist).toHaveBeenCalledTimes(1)
    await act(async () => {
      if (outcome === "reject") first.reject(new Error("offline"))
      else first.resolve()
      await closed
    })
    expect(persist.mock.calls).toEqual([["A1"], ["A2"]])
    expect(next).not.toHaveBeenCalled()
    expect(result.current.status).toBe("idle")
  })

  it("does not revive the initial value on a fresh opening while a save is finishing", async () => {
    const pending = Promise.withResolvers<void>()
    const { result, onSave, update } = setup({ value: "A", onSave: () => pending.promise })
    update({ value: "A1" })
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    act(() => result.current.reset("A"))
    update({ value: "A" })
    await act(async () => { pending.resolve() })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe("idle")
  })

  it("does not send a reverted edit while the new editor waits behind a closing write", async () => {
    const first = Promise.withResolvers<void>()
    const { result, update } = setup({ value: "A", onSave: () => first.promise })
    update({ value: "A1" })
    let closing: Promise<void>
    act(() => { closing = result.current.flush() })
    act(() => result.current.reset("B"))
    const next = vi.fn().mockResolvedValue(undefined)
    update({ value: "B1", onSave: next })
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    expect(next).not.toHaveBeenCalled()
    update({ value: "B", onSave: next })
    await act(async () => { first.resolve(); await closing })
    expect(next).not.toHaveBeenCalled()
    expect(result.current.status).toBe("idle")
  })

  it("withdraws saved during debounce and on invalid edits, including a late completion", async () => {
    const pending = Promise.withResolvers<void>()
    const save = vi.fn().mockResolvedValueOnce(undefined).mockReturnValueOnce(pending.promise)
    const { result, update } = setup<string>({ value: "A", onSave: save, validate: v => Boolean(v.trim()) })
    update({ value: "B" })
    await act(async () => { await result.current.flush() })
    expect(result.current.status).toBe("saved")
    update({ value: "C" })
    expect(result.current.status).not.toBe("saved")
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    update({ value: " " })
    await act(async () => { pending.resolve() })
    await act(async () => { await vi.advanceTimersByTimeAsync(700) })
    expect(result.current.status).toBe("idle")
    expect(save).toHaveBeenCalledTimes(2)
  })

  // Closing or reloading the tab never unmounts the editor, and the debounce never fires: the
  // pending edit has to leave while the page is going (FE-19).
  it("sends a pending change as the page is hidden, without waiting for the debounce", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { update } = setup<string>({ value: "a", onSave, delay: 1000 })

    update({ value: "b" })
    await act(async () => { window.dispatchEvent(new Event("pagehide")) })

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith("b")
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(onSave).toHaveBeenCalledTimes(1) // the debounce was disarmed, not doubled
  })

  it("sends a pending change when the tab goes to the background", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { update } = setup<string>({ value: "a", onSave, delay: 1000 })
    const visibility = vi.spyOn(document, "visibilityState", "get")

    update({ value: "b" })
    visibility.mockReturnValue("visible")
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
    expect(onSave).not.toHaveBeenCalled() // coming back is not leaving

    visibility.mockReturnValue("hidden")
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
    expect(onSave).toHaveBeenCalledWith("b")
    visibility.mockRestore()
  })

  it("sends nothing on leaving when everything is saved", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    setup<string>({ value: "a", onSave, delay: 1000 })

    await act(async () => { window.dispatchEvent(new Event("pagehide")) })
    expect(onSave).not.toHaveBeenCalled()
  })
})
