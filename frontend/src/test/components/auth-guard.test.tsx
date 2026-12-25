import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AuthGuard } from "@/components/auth-guard"
import { advanceSessionEpoch } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"

const routerMocks = vi.hoisted(() => ({
  replace: vi.fn(),
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: routerMocks.replace,
  }),
}))

const setAuthGuardState = (state: {
  hasHydrated: boolean
  hasRestoredSession: boolean
  isAuthenticated: boolean
}) => {
  useAuthStore.setState({
    hasHydrated: state.hasHydrated,
    hasRestoredSession: state.hasRestoredSession,
    restoreRetryAt: undefined,
    isAuthenticated: state.isAuthenticated,
  })
}

describe("AuthGuard", () => {
  beforeEach(() => {
    routerMocks.replace.mockClear()
    useAuthStore.setState({ user: undefined, accessToken: undefined })
    setAuthGuardState({
      hasHydrated: false,
      hasRestoredSession: false,
      isAuthenticated: false,
    })
  })

  it.each(["another user", "same user signing in again"])("clears private form state for %s", (scenario) => {
    const user = { userId: "a", firstName: "A", lastName: "", email: "a@example.invalid" }
    setAuthGuardState({ hasHydrated: true, hasRestoredSession: true, isAuthenticated: true })
    useAuthStore.setState({ user, accessToken: "first" })
    render(<AuthGuard><input aria-label="Private draft" /></AuthGuard>)
    const field = () => screen.getByRole("textbox", { name: "Private draft" })
    fireEvent.change(field(), { target: { value: "Only for A" } })
    act(() => useAuthStore.setState({ user: { ...user }, accessToken: "rotated" }))
    expect(field()).toHaveValue("Only for A")

    act(() => {
      advanceSessionEpoch()
      const userId = scenario === "another user" ? "b" : "a"
      useAuthStore.setState({ user: { ...user, userId }, accessToken: "new-session" })
    })
    expect(field()).toHaveValue("")
    expect(routerMocks.replace).not.toHaveBeenCalled()
  })

  it("renders nothing while auth state is hydrating", () => {
    render(
      <AuthGuard>
        <div>Private page</div>
      </AuthGuard>,
    )

    expect(screen.queryByText("Private page")).not.toBeInTheDocument()
    expect(routerMocks.replace).not.toHaveBeenCalled()
  })

  it("redirects unauthenticated users after restoration completes", async () => {
    setAuthGuardState({
      hasHydrated: true,
      hasRestoredSession: true,
      isAuthenticated: false,
    })

    render(
      <AuthGuard>
        <div>Private page</div>
      </AuthGuard>,
    )

    expect(screen.queryByText("Private page")).not.toBeInTheDocument()
    await waitFor(() => expect(routerMocks.replace).toHaveBeenCalledWith("/auth/login"))
  })

  it("blocks protected data and offers a retry after the refresh cooldown", async () => {
    vi.useFakeTimers()
    const retry = vi.spyOn(useAuthStore.getState(), "restoreSession").mockResolvedValue(undefined)
    try {
      useAuthStore.setState({ hasHydrated: true, hasRestoredSession: true, restoreRetryAt: Date.now() + 5000 })
      render(<AuthGuard><div>Private page</div></AuthGuard>)
      expect(screen.queryByText("Private page")).toBeNull()
      expect(routerMocks.replace).not.toHaveBeenCalled()
      await act(() => vi.advanceTimersByTimeAsync(4999))
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
      await act(() => vi.advanceTimersByTimeAsync(1))
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })))
      expect(retry).toHaveBeenCalledOnce()
      expect(routerMocks.replace).not.toHaveBeenCalled()
    } finally {
      retry.mockRestore()
      vi.useRealTimers()
    }
  })

  it("renders children for authenticated users", () => {
    setAuthGuardState({
      hasHydrated: true,
      hasRestoredSession: true,
      isAuthenticated: true,
    })

    render(
      <AuthGuard>
        <div>Private page</div>
      </AuthGuard>,
    )

    expect(screen.getByText("Private page")).toBeInTheDocument()
    expect(routerMocks.replace).not.toHaveBeenCalled()
  })
})
