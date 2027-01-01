import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import Connect from "@/app/connect/page"

const { post } = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock("@/lib/api", () => ({ api: { post }, parseApiResponse: (x: unknown) => x }))
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }))

afterEach(() => {
  cleanup()
  history.replaceState(null, "", "/connect")
  post.mockReset()
})

describe("friend code", () => {
  it("cancels a pending preview and returns focus without generating or sending", async () => {
    const pending = Promise.withResolvers<{ data: { displayName: string; proof: string } }>()
    history.replaceState(null, "", "/connect#" + "x".repeat(43))
    post.mockReturnValueOnce(pending.promise)
    render(<Connect />)
    fireEvent.click(await screen.findByRole("button", { name: "Cancel scan" }))
    expect(await screen.findByRole("button", { name: "Show my QR code" })).toHaveFocus()
    expect(post.mock.calls[0][2].signal.aborted).toBe(true)
    await act(async () => pending.resolve({ data: { displayName: "Ada Field", proof: "pass" } }))
    expect(screen.queryByText("Ada Field")).toBeNull()
    expect(location.hash).toBe("")
    expect(post).toHaveBeenCalledOnce()
  })

  it("keeps the send locked once the user confirms", async () => {
    const pending = Promise.withResolvers<{ data: null }>()
    history.replaceState(null, "", "/connect#" + "x".repeat(43))
    post.mockResolvedValueOnce({ data: { displayName: "Ada Field", proof: "pass" } })
      .mockReturnValueOnce(pending.promise)
    render(<Connect />)
    const send = await screen.findByRole("button", { name: "Send friend request" })
    fireEvent.click(send)
    fireEvent.click(send)
    expect(screen.getByRole("button", { name: "Cancel scan" })).toBeDisabled()
    await act(async () => pending.resolve({ data: null }))
    expect(await screen.findByText("Request sent")).toBeVisible()
    expect(post).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole("button", { name: "Close result" }))
    expect(screen.getByRole("button", { name: "Show my QR code" })).toHaveFocus()
  })

  it("handles a scan in a tab already showing the code page", async () => {
    history.replaceState(null, "", "/connect")
    render(<Connect />)
    await screen.findByText("My friend code")
    post.mockResolvedValueOnce({ data: { displayName: "Ada Field", proof: "pass" } })
    history.replaceState(null, "", "/connect#" + "a".repeat(43))
    fireEvent(window, new Event("hashchange"))
    expect(await screen.findByText("Ada Field")).toBeInTheDocument()
    expect(location.hash).toBe("")
    expect(post).toHaveBeenCalledTimes(1)
  })

  it("strips the fragment before preview and waits for confirmation before submitting", async () => {
    const code = "x".repeat(43)
    history.replaceState(null, "", "/connect#" + code)
    post.mockImplementationOnce(async () => {
      expect(location.hash).toBe("")
      return { data: { displayName: "Ada Field", proof: "pass" } }
    }).mockResolvedValueOnce({ data: null })
    render(<Connect />)
    expect(await screen.findByText("Ada Field")).toBeInTheDocument()
    expect(post).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Send friend request" }))
    expect(await screen.findByText("Request sent")).toBeInTheDocument()
    expect(post).toHaveBeenLastCalledWith("/friendships/codes/send", { code, proof: "pass" }, expect.anything())
    expect(document.body.innerHTML).not.toContain(code)
  })

  it("does not submit malformed fragments or carry them in links", async () => {
    history.replaceState(null, "", "/connect#not-a-code")
    render(<Connect />)
    expect(await screen.findByText("Code unavailable")).toBeInTheDocument()
    expect(location.hash).toBe("")
    expect(post).not.toHaveBeenCalled()
  })

  it("retires the old image when a replacement response is lost", async () => {
    post.mockResolvedValueOnce({ data: {
      version: "f3a570c4-3598-4865-9f4e-75704d9d4db1", image: "data:image/png;base64,AAAA",
      expiresAtUtc: new Date(Date.now() + 300000).toISOString(),
    } }).mockRejectedValueOnce(new Error("network"))
    render(<Connect />)
    fireEvent.click(await screen.findByRole("button", { name: "Show my QR code" }))
    fireEvent.click(await screen.findByRole("button", { name: "Replace code" }))
    expect(await screen.findByText(/confirm the replacement/)).toBeVisible()
    expect(screen.queryByRole("img", { name: "One-time friend request code" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Revoke code" })).toBeNull()
    expect(screen.getByRole("button", { name: "Show my QR code" })).toBeEnabled()
  })

  it("keeps an uncertain revocation hidden and retries the same version", async () => {
    history.replaceState(null, "", "/connect")
    const version = "f3a570c4-3598-4865-9f4e-75704d9d4db1"
    post.mockResolvedValueOnce({ data: {
      version, image: "data:image/png;base64,AAAA", expiresAtUtc: new Date(Date.now() + 300000).toISOString(),
    } }).mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({ data: null })
    render(<Connect />)
    fireEvent.click(await screen.findByRole("button", { name: "Show my QR code" }))
    fireEvent.click(await screen.findByRole("button", { name: "Revoke code" }))
    expect(await screen.findByText(/confirm revocation/)).toBeVisible()
    expect(screen.queryByRole("img", { name: "One-time friend request code" })).toBeNull()
    expect(screen.queryByText(/Expires at/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retry revocation" }))
    expect(await screen.findByText("This code is no longer active.")).toBeVisible()
    expect(post).toHaveBeenLastCalledWith("/friendships/codes/revoke", { version }, expect.anything())
  })

  it("drops an expired QR immediately on return, even if the timer was suspended", async () => {
    history.replaceState(null, "", "/connect")
    const expires = Date.now() + 300000
    post.mockResolvedValueOnce({ data: {
      version: "f3a570c4-3598-4865-9f4e-75704d9d4db1", image: "data:image/png;base64,AAAA",
      expiresAtUtc: new Date(expires).toISOString(),
    } })
    render(<Connect />)
    fireEvent.click(await screen.findByRole("button", { name: "Show my QR code" }))
    await screen.findByRole("img", { name: "One-time friend request code" })
    const clock = vi.spyOn(Date, "now").mockReturnValue(expires + 1)
    try {
      fireEvent(window, new Event("pageshow"))
      expect(screen.queryByRole("img", { name: "One-time friend request code" })).toBeNull()
      expect(screen.getByText("Code expired")).toBeVisible()
      expect(post).toHaveBeenCalledOnce()
    } finally { clock.mockRestore() }
  })

  it("does not generate a code on navigation and revokes just the visible version", async () => {
    post.mockResolvedValueOnce({ data: {
      version: "f3a570c4-3598-4865-9f4e-75704d9d4db1", image: "data:image/png;base64,AAAA",
      expiresAtUtc: new Date(Date.now() + 300000).toISOString(),
    } }).mockResolvedValueOnce({ data: null })
    render(<Connect />)
    const issue = await screen.findByRole("button", { name: "Show my QR code" })
    expect(post).not.toHaveBeenCalled()
    fireEvent.click(issue)
    fireEvent.click(await screen.findByRole("button", { name: "Revoke code" }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect(post).toHaveBeenLastCalledWith("/friendships/codes/revoke",
      { version: "f3a570c4-3598-4865-9f4e-75704d9d4db1" }, expect.anything())
    expect(await screen.findByText("This code is no longer active.")).toBeInTheDocument()
  })
})
