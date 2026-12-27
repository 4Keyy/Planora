import { fireEvent, isInaccessible, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SHARED_TASK } from "@/app/_landing/fixtures"
import { ViewerSide } from "@/app/_landing/viewer-side"
import { sentenceFor } from "@/lib/landing-viewer"

// Keep the actual TodoCard. Completed cards ignore todo.hidden and render the title.
function board() {
  render(<ViewerSide />)
  const owner = within(screen.getByRole("region", { name: "Victoria's list" }))
  const viewer = within(screen.getByRole("region", { name: "Your list" }))
  return {
    owner, viewer,
    hide: () => fireEvent.click(viewer.getByRole("button", { name: "Hide it from your list" })),
    finish: () => fireEvent.click(owner.getByRole("button", { name: "Let Victoria finish it" })),
    reopen: () => fireEvent.click(owner.getByRole("button", { name: "Let Victoria reopen it" })),
    tick: () => fireEvent.click(viewer.getByRole("button", { name: "Tick it off for yourself" })),
    untick: () => fireEvent.click(viewer.getByRole("button", { name: "Reopen it for yourself" })),
  }
}

function expectExcluded(list: ReturnType<typeof within>) {
  expect(list.queryByText(SHARED_TASK.title)).not.toBeInTheDocument()
  expect(list.queryByRole("button", { name: "Mark as incomplete" })).not.toBeInTheDocument()
  expect(list.getByText(/hidden.*completed list/i)).toBeInTheDocument()
}

describe("shared tasks hidden from the completed archive", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it("keeps the accessible category personal when returning to the same shared card", async () => {
    const { owner, viewer } = board()
    const yourList = screen.getByRole("region", { name: "Your list" })
    const accessible = (list: typeof viewer, name: string) =>
      list.queryAllByText(name).filter(node => !isInaccessible(node))

    function check(viewerCollapsed: boolean) {
      expect(accessible(owner, "Home")).toHaveLength(1)
      expect(yourList).not.toHaveTextContent(/Home/i)
      expect(viewer.queryByLabelText(/Home/i)).toBeNull()
      for (const control of viewer.getAllByRole("button")) {
        expect(control).not.toHaveAccessibleName(/Home/i)
        expect(control).not.toHaveAccessibleDescription(/Home/i)
      }
      expect(accessible(viewer, "No category")).toHaveLength(viewerCollapsed ? 1 : 0)
    }

    async function toggle(list: typeof viewer, collapse: boolean) {
      const from = collapse ? "Collapse task card" : "Expand task card"
      const to = collapse ? "Expand task card" : "Collapse task card"
      fireEvent.click(list.getByRole("button", { name: from }))
      // Even the outgoing shape must not carry the owner's category.
      expect(yourList).not.toHaveTextContent(/Home/i)
      await waitFor(() => expect(list.queryByRole("button", { name: from })).toBeNull())
      expect(list.getByRole("button", { name: to })).toHaveAttribute("aria-expanded", String(!collapse))
    }

    check(false)
    await waitFor(() => expect(viewer.getByRole("heading", { name: SHARED_TASK.title })).toBeVisible())
    await toggle(viewer, true)
    check(true)
    await toggle(owner, true)
    check(true)
    await toggle(owner, false)
    check(true)
    await toggle(viewer, false)
    check(false)
    await waitFor(() => expect(viewer.getByRole("heading", { name: SHARED_TASK.title })).toBeVisible())
    await toggle(viewer, true)
    check(true)
  })

  it("keeps Home on Victoria's side across both hidden completions, reveal and reset", () => {
    const { owner, viewer, hide, tick, untick, finish, reopen } = board()
    const expectPersonalCategories = () => {
      expect(owner.getByText("Home")).toBeInTheDocument()
      expect(viewer.queryAllByText("Home")).toHaveLength(0)
    }

    expectPersonalCategories()
    hide()
    expect(document.querySelector('p[aria-live="polite"]')?.textContent).toBe(sentenceFor("viewer-hidden"))
    tick()
    expectExcluded(viewer)
    expectPersonalCategories()
    untick()
    expect(viewer.getByRole("button", { name: "Expand task card" })).toBeInTheDocument()
    finish()
    expectExcluded(viewer)
    expect(owner.getByText(SHARED_TASK.title)).toBeInTheDocument()
    reopen()
    expectPersonalCategories()
    fireEvent.click(viewer.getByRole("button", { name: "Show it again" }))
    expectPersonalCategories()
    fireEvent.click(screen.getByRole("button", { name: "Start over" }))
    expectPersonalCategories()
  })

  it("keeps a viewer's hidden copy out of the archive until reopened and explicitly revealed", () => {
    const { owner, viewer, hide, finish, reopen } = board()
    hide()
    finish()
    expectExcluded(viewer)
    expect(viewer.getByText("Done for everyone")).toBeInTheDocument()
    expect(viewer.getByRole("button", { name: "Tick it off for yourself" })).toBeDisabled()
    expect(owner.getByText(SHARED_TASK.title)).toBeInTheDocument()
    reopen()
    expect(viewer.getByText("Hidden")).toBeInTheDocument()
    expect(viewer.getByRole("button", { name: "Expand task card" })).toBeInTheDocument()
    fireEvent.click(viewer.getByRole("button", { name: "Show it again" }))
    expect(viewer.getByText(SHARED_TASK.title)).toBeInTheDocument()
    expect(viewer.queryByText("Home")).not.toBeInTheDocument()
  })

  it("retains a private tick and the mask through owner completion and reopening", () => {
    const { owner, viewer, hide, tick, finish, reopen, untick } = board()
    hide()
    tick()
    expectExcluded(viewer)
    expect(owner.getByText("Open")).toBeInTheDocument()
    finish()
    expect(viewer.getByRole("button", { name: "Reopen it for yourself" })).toBeDisabled()
    reopen()
    expect(viewer.getByText("Done for you")).toBeInTheDocument()
    expectExcluded(viewer)
    untick()
    expect(viewer.getByText("Hidden")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Start over" }))
    expect(viewer.getByText(SHARED_TASK.title)).toBeInTheDocument()
  })

  it("also excludes the owner's hidden shared task without hiding the viewer's copy", async () => {
    const { owner, viewer, finish, reopen } = board()
    fireEvent.click(owner.getByRole("button", { name: "Collapse task card" }))
    await owner.findByRole("button", { name: "Expand task card" })
    expect(owner.queryAllByLabelText(`Delete task: ${SHARED_TASK.title}`)).toHaveLength(0)
    finish()
    expectExcluded(owner)
    expect(viewer.getByText(SHARED_TASK.title)).toBeInTheDocument()
    reopen()
    expect(owner.getByRole("button", { name: "Expand task card" })).toBeInTheDocument()
    expect(viewer.getByText("Open")).toBeInTheDocument()
  })

  it("still renders a visible completion and allows a personal reopen", () => {
    const { viewer, tick, untick } = board()
    tick()
    expect(viewer.getByText(SHARED_TASK.title)).toBeInTheDocument()
    expect(viewer.getByRole("button", { name: "Mark as incomplete" })).toBeInTheDocument()
    untick()
    expect(viewer.getByText("Open")).toBeInTheDocument()
  })
})
