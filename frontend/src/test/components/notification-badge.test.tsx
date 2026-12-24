import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useReducedMotion } from "framer-motion"
import { cleanup, render, screen } from "@testing-library/react"
import { NotificationBadge } from "@/components/notifications/notification-badge"

// Motion caches the first media query. Control the hook for each render instead.
vi.mock("framer-motion", async (importOriginal) => ({
  ...await importOriginal<typeof import("framer-motion")>(),
  useReducedMotion: vi.fn(),
}))

describe("NotificationBadge", () => {
  beforeEach(() => {
    vi.mocked(useReducedMotion).mockReturnValue(false)
  })

  afterEach(() => {
    // Unmount before putting globals back: React 19 defers passive effects, and Testing Library's
    // own cleanup runs after this nested hook, so a last effect would otherwise meet the real
    // (missing) global. See docs/testing.md, "Vitest 5 and jest-dom 7 conventions".
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("labels a known type", () => {
    render(<NotificationBadge type="comment.added" />)
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "New message")
  })

  it("renders the people+check composite for participants-done", () => {
    const { container } = render(<NotificationBadge type="task.participants_done" />)
    // The Users glyph plus the Check disc → at least two svgs.
    expect(container.querySelectorAll("svg").length).toBeGreaterThanOrEqual(2)
  })

  it("shows a count bubble when showCount and count > 1", () => {
    // The count appears twice by design: once for assistive technology in the
    // roller's sr-only value, once as the visible digit column. Asserting both
    // separately is the point — a badge that reads "5" to a sighted user and
    // nothing to a screen reader is the failure this guards.
    render(<NotificationBadge type="comment.added" count={5} showCount />)
    expect(screen.getAllByText("5").length).toBeGreaterThan(0)
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", expect.stringContaining("5 unread"))
  })

  it("caps the count at 99+", () => {
    render(<NotificationBadge type="comment.added" count={150} showCount />)
    expect(screen.getByText("99+")).toBeInTheDocument()
  })

  it("omits the bubble for a single unread", () => {
    render(<NotificationBadge type="comment.added" count={1} showCount />)
    expect(screen.queryByText("1")).not.toBeInTheDocument()
  })

  it("uses the plain label when showCount but count is zero", () => {
    render(<NotificationBadge type="comment.added" count={0} showCount />)
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "New message")
  })

  it("falls back to a generic label for an unknown type", () => {
    render(<NotificationBadge type="nope.nope" />)
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "Notification")
  })

  const pulseRings = () => screen.getByRole("status").querySelectorAll(":scope > .absolute.inset-0.rounded-full")

  it("renders with the pulse disabled", () => {
    const { rerender } = render(<NotificationBadge type="task.review" />)
    expect(pulseRings()).toHaveLength(1)
    rerender(<NotificationBadge type="task.review" pulse={false} />)
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "Ready for review")
    expect(pulseRings()).toHaveLength(0)
  })

  it.each([false, true])("keeps the count with reduced motion=%s", (reduce) => {
    vi.mocked(useReducedMotion).mockReturnValue(reduce)
    render(<NotificationBadge type="comment.added" count={3} showCount />)
    expect(screen.getAllByText("3").length).toBeGreaterThan(0)
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "3 unread · New message")
    expect(pulseRings()).toHaveLength(reduce ? 0 : 1)
  })

  describe("pill variant", () => {
    it("shows the human label as visible text", () => {
      render(<NotificationBadge type="task.review" variant="pill" count={1} showCount />)
      expect(screen.getByText("Ready for review")).toBeInTheDocument()
      expect(screen.getByRole("status")).toHaveAttribute("aria-label", "Ready for review")
    })

    it("renders the count plate and a count-aware aria-label when count > 1", () => {
      render(<NotificationBadge type="comment.added" variant="pill" count={4} showCount />)
      expect(screen.getByText("New message")).toBeInTheDocument()
      expect(screen.getByText("4")).toBeInTheDocument()
      expect(screen.getByRole("status")).toHaveAttribute("aria-label", "4 unread · New message")
    })

    it("caps the pill count at 99+", () => {
      render(<NotificationBadge type="task.completed" variant="pill" count={150} showCount />)
      expect(screen.getByText("99+")).toBeInTheDocument()
    })

    it("renders a motif glyph beside the kind icon for a people/branch event", () => {
      // task.completed → people motif: kind icon (Check) + motif disc (Users) = ≥2 svgs.
      const { container } = render(<NotificationBadge type="subtask.added" variant="pill" count={1} showCount />)
      expect(container.querySelectorAll("svg").length).toBeGreaterThanOrEqual(2)
    })
  })
})
