import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ReferenceChip } from "@/components/errors/error-scene"
import { SegmentError } from "@/components/ui/segment-error"
import { MotionPreferencesProvider } from "@/components/motion-preferences-provider"
import { reportClientError } from "@/lib/client-errors"

vi.mock("@/lib/client-errors", () => ({ reportClientError: vi.fn() }))

// next/link renders a plain anchor in jsdom; mock keeps the test free of the
// App Router runtime while preserving href/children for assertions.
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

describe("SegmentError", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("renders the friendly message scoped to the segment label", () => {
    render(<SegmentError error={new Error("boom")} reset={vi.fn()} segmentLabel="tasks" />)

    expect(screen.getByText(/Something went wrong while loading tasks\./i)).toBeInTheDocument()
    // SECURITY: the raw error.message must never reach the user (PII / stack-trace leak).
    expect(screen.queryByText(/boom/)).not.toBeInTheDocument()
  })

  it("reports the error through console.error for the global reporter", () => {
    const error = new Error("internal detail")
    render(<SegmentError error={error} reset={vi.fn()} segmentLabel="profile" />)

    // Logged as a description (name, message, stack), never as the raw object: an Axios error
    // reaching a boundary would carry its bearer token in `config`.
    expect(console.error).toHaveBeenCalledWith(
      "[profile] segment-level error",
      expect.objectContaining({ name: "Error", message: "internal detail", stack: expect.any(String) }),
    )
  })

  it("reports the crash to the service logs with the digest it shows", () => {
    const error = Object.assign(new Error("internal detail"), { digest: "1742815393" })
    render(<SegmentError error={error} reset={vi.fn()} segmentLabel="tasks" />)

    expect(reportClientError).toHaveBeenCalledWith(error, "segment", "1742815393")
  })

  it("shows the digest reference id only when present", () => {
    const { rerender } = render(
      <SegmentError
        error={Object.assign(new Error("x"), { digest: "abc123" })}
        reset={vi.fn()}
        segmentLabel="tasks"
      />,
    )
    expect(screen.getByText("abc123")).toBeInTheDocument()

    rerender(<SegmentError error={new Error("x")} reset={vi.fn()} segmentLabel="tasks" />)
    expect(screen.queryByText(/Reference id/i)).not.toBeInTheDocument()
  })

  it("invokes reset when Retry is ticked, once its check has drawn", async () => {
    const reset = vi.fn()
    render(<SegmentError error={new Error("x")} reset={reset} segmentLabel="tasks" />)

    fireEvent.click(screen.getByRole("button", { name: /retry/i }))
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
  })

  it("says so when the connection is gone, and retries by itself when it comes back", async () => {
    const reset = vi.fn()
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    render(<SegmentError error={new Error("x")} reset={reset} segmentLabel="tasks" />)
    expect(screen.getByRole("heading", { name: "You're offline." })).toBeInTheDocument()

    onLine.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event("online"))
    })
    expect(screen.getByRole("heading", { name: "Back online." })).toBeInTheDocument()
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
  })

  it("cancels a reconnect on the next outage and rearms once for the next recovery", () => {
    vi.useFakeTimers()
    const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    const reset = vi.fn()
    const change = (online: boolean) => {
      network.mockReturnValue(online)
      act(() => { window.dispatchEvent(new Event(online ? "online" : "offline")) })
    }
    render(<SegmentError error={new Error("x")} reset={reset} segmentLabel="tasks" />)
    change(true)
    act(() => vi.advanceTimersByTime(600))
    change(false)
    act(() => vi.advanceTimersByTime(700))
    expect(reset).not.toHaveBeenCalled()
    change(true)
    act(() => vi.advanceTimersByTime(650))
    expect(reset).toHaveBeenCalledOnce()
    expect(screen.queryByText("Back online.")).toBeNull()
    change(true)
    act(() => vi.advanceTimersByTime(700))
    expect(reset).toHaveBeenCalledOnce()
  })

  it("keeps the original deadline and uses the latest reset handler", () => {
    vi.useFakeTimers()
    const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    const old = vi.fn()
    const next = vi.fn()
    const error = new Error("x")
    const { rerender } = render(<SegmentError error={error} reset={old} segmentLabel="tasks" />)
    network.mockReturnValue(true)
    act(() => { window.dispatchEvent(new Event("online")) })
    act(() => vi.advanceTimersByTime(600))
    rerender(<SegmentError error={error} reset={next} segmentLabel="tasks" />)
    act(() => vi.advanceTimersByTime(50))
    expect(old).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledOnce()
  })

  it("lets a manual retry replace the pending automatic retry and cancels on unmount", () => {
    vi.useFakeTimers()
    const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    const reset = vi.fn()
    const { unmount } = render(<SegmentError error={new Error("x")} reset={reset} segmentLabel="tasks" />)
    network.mockReturnValue(true)
    act(() => { window.dispatchEvent(new Event("online")) })
    act(() => vi.advanceTimersByTime(500))
    fireEvent.click(screen.getByRole("button", { name: /retry/i }))
    act(() => vi.advanceTimersByTime(1100))
    expect(reset).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: /retry/i }))
    unmount()
    act(() => vi.advanceTimersByTime(700))
    expect(reset).toHaveBeenCalledOnce()
  })

  it("keeps the reference selectable and announces when copying is unavailable", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard")
    try {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined })
      const { rerender } = render(<ReferenceChip id="R123" />)
      fireEvent.click(screen.getByRole("button", { name: "Copy" }))
      expect(await screen.findByRole("status")).toHaveTextContent("Select the reference and copy it manually")
      expect(screen.getByText("R123")).toBeVisible()
      rerender(<ReferenceChip id="R456" />)
      expect(screen.queryByText(/copy it manually/)).toBeNull()
      const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined)
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
      fireEvent.click(screen.getByRole("button", { name: "Copy" }))
      expect(await screen.findByText(/copy it manually/)).toBeVisible()
      fireEvent.click(screen.getByRole("button", { name: "Copy" }))
      expect(await screen.findByText("Copied")).toBeVisible()
      expect(writeText).toHaveBeenCalledWith("R456")
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original)
      else Reflect.deleteProperty(navigator, "clipboard")
    }
  })

  it("offers an escape hatch back to the dashboard", () => {
    render(<SegmentError error={new Error("x")} reset={vi.fn()} segmentLabel="tasks" />)

    expect(screen.getByRole("link", { name: /back to dashboard/i })).toHaveAttribute(
      "href",
      "/dashboard",
    )
  })
})

describe("MotionPreferencesProvider", () => {
  it("renders its children inside the motion config boundary", () => {
    render(
      <MotionPreferencesProvider>
        <span>animated child</span>
      </MotionPreferencesProvider>,
    )

    expect(screen.getByText("animated child")).toBeInTheDocument()
  })
})
