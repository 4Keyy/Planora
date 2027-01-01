import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import LoginPage from "@/app/auth/login/page"
import RegisterPage from "@/app/auth/register/page"
import ForgotPasswordPage from "@/app/auth/forgot-password/page"
import ResetLinkSentPage from "@/app/auth/forgot-password/sent/page"
import ResetPasswordPage from "@/app/auth/reset-password/page"
import VerifyEmailPage from "@/app/auth/verify-email/page"
import { api } from "@/lib/api"
import { refreshAccessToken } from "@/lib/auth-public"
import { RESET_EMAIL_KEY, RESET_SENT_AT_KEY } from "@/lib/auth-flow"
import { useAuthStore } from "@/store/auth"

/**
 * The six auth screens, by behaviour: what each one sends, and where each refusal lands.
 */

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  params: new URLSearchParams(),
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  useSearchParams: () => nav.params,
  usePathname: () => "/auth/login",
}))

vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}))

vi.mock("@/lib/api", () => ({
  api: { post: vi.fn(), get: vi.fn() },
  parseApiResponse: (data: unknown) => data,
}))

vi.mock("@/lib/auth-public", () => ({
  refreshAccessToken: vi.fn().mockRejectedValue(new Error("signed out")),
}))

const post = vi.mocked(api.post)
const get = vi.mocked(api.get)

const LOGIN_OK = {
  data: {
    userId: "u1",
    email: "alex@example.com",
    firstName: "Alex",
    lastName: "Morgan",
    accessToken: "token",
    expiresAt: "2099-01-01T00:00:00Z",
  },
}
const twoFactor = (message = "Two-factor authentication code is required") => ({
  response: { status: 401, data: { error: message } },
})

beforeEach(() => {
  post.mockReset()
  get.mockReset()
  nav.push.mockReset()
  nav.replace.mockReset()
  nav.params = new URLSearchParams()
  sessionStorage.clear()
  useAuthStore.setState({ hasHydrated: true, hasRestoredSession: true, isAuthenticated: false })
})

async function fillSignIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Email"), "alex@example.com")
  await user.type(screen.getByLabelText("Password"), "Correct1!horse")
}

describe("sign in", () => {
  it("renders the form without waiting for the session restore", () => {
    useAuthStore.setState({ hasHydrated: false, hasRestoredSession: false })
    render(<LoginPage />)
    expect(screen.getByRole("heading", { level: 1, name: "Welcome back" })).toBeInTheDocument()
  })

  it("sends a signed-in visitor to the dashboard", () => {
    useAuthStore.setState({ isAuthenticated: true })
    render(<LoginPage />)
    expect(nav.replace).toHaveBeenCalledWith("/dashboard")
  })

  it("signs in and keeps the session for 30 days when asked", async () => {
    const user = userEvent.setup()
    post.mockResolvedValueOnce(LOGIN_OK)
    render(<LoginPage />)
    await fillSignIn(user)
    await user.click(screen.getByLabelText("Keep me signed in for 30 days"))
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/dashboard"))
    expect(nav.push).toHaveBeenCalledOnce()
    expect(nav.replace).not.toHaveBeenCalled()
    expect(post).toHaveBeenCalledWith("/auth/api/v1/auth/login", {
      email: "alex@example.com",
      password: "Correct1!horse",
      rememberMe: true,
      twoFactorCode: undefined,
    })
  })

  it("asks for a password without judging its shape", async () => {
    const user = userEvent.setup()
    render(<LoginPage />)
    await user.type(screen.getByLabelText("Email"), "alex@example.com")
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    expect(await screen.findByText("Enter your password")).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it("puts a refused sign-in in one announced banner", async () => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce({ response: { status: 401, data: { error: "Invalid email or password" } } })
    render(<LoginPage />)
    await fillSignIn(user)
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("That email and password don't match")
  })

  it("offers the fix for a mistyped email domain", async () => {
    const user = userEvent.setup()
    render(<LoginPage />)
    await user.type(screen.getByLabelText("Email"), "alex@gmial.com")
    await user.tab()
    await user.click(await screen.findByRole("button", { name: "alex@gmail.com" }))
    expect(screen.getByLabelText("Email")).toHaveValue("alex@gmail.com")
  })

  it("removes a correction as soon as the address changes", () => {
    render(<LoginPage />)
    const email = screen.getByLabelText("Email")
    fireEvent.change(email, { target: { value: "alex@gmial.com" } })
    fireEvent.blur(email)
    expect(screen.getByRole("button", { name: "alex@gmail.com" })).toBeVisible()
    fireEvent.change(email, { target: { value: "other@example.com" } })
    expect(screen.queryByRole("button", { name: "alex@gmail.com" })).toBeNull()
  })

  it("moves to six code cells when the server asks, and submits on the sixth digit", async () => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce(twoFactor()).mockResolvedValueOnce(LOGIN_OK)
    render(<LoginPage />)
    await fillSignIn(user)
    await user.click(screen.getByRole("button", { name: "Sign in" }))

    expect(await screen.findByRole("heading", { name: "Two-step sign-in" })).toBeInTheDocument()
    const code = screen.getByLabelText("6-digit code")
    fireEvent.change(code, { target: { value: "123 456" } })

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/dashboard"))
    expect(nav.push).toHaveBeenCalledOnce()
    expect(nav.replace).not.toHaveBeenCalled()
    expect(post).toHaveBeenLastCalledWith(
      "/auth/api/v1/auth/login",
      expect.objectContaining({ email: "alex@example.com", twoFactorCode: "123456" }),
    )
  })

  it("puts a wrong code under the cells and empties them", async () => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce(twoFactor()).mockRejectedValueOnce(twoFactor("Invalid two-factor authentication code"))
    render(<LoginPage />)
    await fillSignIn(user)
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "000000" } })

    expect(await screen.findByRole("alert")).toHaveTextContent("That code didn't match")
    expect(screen.getByLabelText("6-digit code")).toHaveValue("")
  })

  it("coalesces sixth-digit and form submits and preserves a newer code after rejection", async () => {
    const pending = Promise.withResolvers<never>()
    post.mockRejectedValueOnce(twoFactor()).mockReturnValue(pending.promise)
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } })
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Correct1!horse" } })
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
    const code = await screen.findByLabelText("6-digit code")
    await act(async () => {
      fireEvent.change(code, { target: { value: "123456" } })
      fireEvent.submit(code.closest("form")!)
    })
    expect(post).toHaveBeenCalledTimes(2)
    fireEvent.change(code, { target: { value: "987" } })
    await act(async () => pending.reject(twoFactor("Invalid two-factor authentication code")))
    expect(code).toHaveValue("987")
    expect(screen.queryByText(/That code didn't match/)).toBeNull()
    expect(screen.getByRole("button", { name: "Verify and sign in" })).toBeEnabled()
  })

  it("focuses the code field for a partial submission", async () => {
    post.mockRejectedValueOnce(twoFactor())
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.com" } })
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Correct1!horse" } })
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
    const code = await screen.findByLabelText("6-digit code")
    fireEvent.change(code, { target: { value: "123" } })
    const submit = screen.getByRole("button", { name: "Verify and sign in" })
    act(() => submit.focus())
    expect(submit).toHaveFocus()
    fireEvent.click(submit)
    const alert = await screen.findByText("Enter all 6 digits.")
    expect(code).toHaveFocus()
    // The error can mount on the first frame of the code step's entrance.
    await waitFor(() => expect(alert).toBeVisible())
    expect(post).toHaveBeenCalledOnce()
  })

  it("takes a recovery code instead, and goes back to the password", async () => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce(twoFactor()).mockResolvedValueOnce(LOGIN_OK)
    render(<LoginPage />)
    await fillSignIn(user)
    await user.click(screen.getByRole("button", { name: "Sign in" }))

    await user.click(await screen.findByRole("button", { name: "Use a recovery code instead" }))
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }))
    expect(await screen.findByText("Enter one of your recovery codes.")).toBeInTheDocument()

    await user.type(screen.getByLabelText("Recovery code"), "ABCD-EFGH")
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }))
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith(
        "/auth/api/v1/auth/login",
        expect.objectContaining({ twoFactorCode: "ABCD-EFGH" }),
      ),
    )
  })

  it("returns to the password stage with Back", async () => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce(twoFactor())
    render(<LoginPage />)
    await fillSignIn(user)
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    await user.click(await screen.findByRole("button", { name: "Back" }))
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText("Email")).toHaveValue("alex@example.com"))
  })
})

describe("create account", () => {
  it("only replaces the route once when the session is restored", () => {
    const { rerender } = render(<RegisterPage />)
    act(() => useAuthStore.setState({ isAuthenticated: true }))
    rerender(<RegisterPage />)
    expect(nav.replace).toHaveBeenCalledExactlyOnceWith("/dashboard")
    expect(nav.push).not.toHaveBeenCalled()
  })

  async function fill(user: ReturnType<typeof userEvent.setup>, confirm = "Correct1!horse") {
    await user.type(screen.getByLabelText("First name"), "Alex")
    await user.type(screen.getByLabelText("Last name"), "Morgan")
    await user.type(screen.getByLabelText("Email"), "alex@example.com")
    await user.type(screen.getByLabelText("Password"), "Correct1!horse")
    if (confirm) await user.type(screen.getByLabelText("Confirm password"), confirm)
  }

  it("ticks the rules and confirms the match while typing, then posts the server-required confirmation", async () => {
    const user = userEvent.setup()
    post.mockResolvedValueOnce(LOGIN_OK)
    render(<RegisterPage />)
    await fill(user)
    expect(screen.getAllByText(/— done/)).toHaveLength(5)
    expect(screen.getByText("Passwords match")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Create account" }))
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/dashboard"))
    expect(nav.push).toHaveBeenCalledOnce()
    expect(nav.replace).not.toHaveBeenCalled()
    expect(post).toHaveBeenCalledWith("/auth/api/v1/auth/register", {
      firstName: "Alex",
      lastName: "Morgan",
      email: "alex@example.com",
      password: "Correct1!horse",
      confirmPassword: "Correct1!horse",
    })
    expect(sessionStorage.getItem("planora-first-run")).toBe("1")
  })

  it("says the two passwords differ on submit", async () => {
    const user = userEvent.setup()
    render(<RegisterPage />)
    await fill(user, "Correct1!horsf")
    await user.click(screen.getByRole("button", { name: "Create account" }))
    expect(await screen.findByText("The two passwords don't match.")).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it("asks for the confirmation before comparing it", async () => {
    const user = userEvent.setup()
    render(<RegisterPage />)
    await fill(user, "")
    await user.click(screen.getByRole("button", { name: "Create account" }))
    expect(await screen.findByText("Repeat your password")).toBeInTheDocument()
    expect(screen.queryByText("The two passwords don't match.")).not.toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it("puts a taken address on the email field", async () => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce({ response: { status: 409 } })
    render(<RegisterPage />)
    await fill(user)
    await user.click(screen.getByRole("button", { name: "Create account" }))
    expect(await screen.findByText(/already exists/)).toBeInTheDocument()
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByLabelText("Email")).toHaveFocus()
  })

  it("does not apply an old registration refusal to the corrected address", async () => {
    const pending = Promise.withResolvers<never>()
    post.mockReturnValue(pending.promise)
    render(<RegisterPage />)
    await fill(userEvent.setup())
    const email = screen.getByLabelText("Email")
    await act(async () => {
      fireEvent.submit(email.closest("form")!)
      fireEvent.submit(email.closest("form")!)
    })
    expect(post).toHaveBeenCalledOnce()
    fireEvent.change(email, { target: { value: "second@example.com" } })
    await act(async () => pending.reject({ response: { status: 409 } }))
    expect(email).not.toHaveAttribute("aria-invalid")
    expect(email).toHaveValue("second@example.com")
  })

  it.each([
    ["First name", "Alex1", "Use letters, spaces, hyphens or apostrophes"],
    ["Last name", "Morgan@", "Use letters, spaces, hyphens or apostrophes"],
    ["First name", "A".repeat(101), "At most 100 characters"],
    ["Last name", "M".repeat(101), "At most 100 characters"],
    ["First name", " A ", "At least 2 characters"],
  ])("validates %s before sending: %s", async (label, value, message) => {
    render(<RegisterPage />)
    for (const [field, content] of Object.entries({
      "First name": "Alex", "Last name": "Morgan", Email: "alex@example.com",
      Password: "Correct1!horse", "Confirm password": "Correct1!horse",
    })) fireEvent.change(screen.getByLabelText(field), { target: { value: content } })
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
    fireEvent.submit(screen.getByRole("button", { name: "Create account" }).closest("form")!)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true")
    expect(post).not.toHaveBeenCalled()
  })

  it.each([
    ["  Анна-Мария  ", " O'Connor ", "Анна-Мария", "O'Connor"],
    [`  ${"Ё".repeat(100)}  `, "M".repeat(100), "Ё".repeat(100), "M".repeat(100)],
  ])("trims and accepts server-valid names at the 100-character boundary", async (firstName, lastName, first, last) => {
    post.mockResolvedValueOnce(LOGIN_OK)
    render(<RegisterPage />)
    for (const [field, value] of Object.entries({
      "First name": firstName, "Last name": lastName, Email: "alex@example.com",
      Password: "Correct1!horse", "Confirm password": "Correct1!horse",
    })) fireEvent.change(screen.getByLabelText(field), { target: { value } })
    fireEvent.submit(screen.getByRole("button", { name: "Create account" }).closest("form")!)
    await waitFor(() => expect(post).toHaveBeenCalledWith("/auth/api/v1/auth/register", expect.objectContaining({ firstName: first, lastName: last })))
  })
})

describe("email length", () => {
  const longestEmail = `${"a".repeat(63)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}`

  it.each([
    ["register", RegisterPage, "Create account"],
    ["login", LoginPage, "Sign in"],
    ["password recovery", ForgotPasswordPage, "Send the link"],
  ])("refuses more than 255 characters in %s before a round trip", async (_name, Page, button) => {
    render(<Page />)
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: `a${longestEmail}` } })
    fireEvent.submit(screen.getByRole("button", { name: button }).closest("form")!)
    expect(await screen.findByText("At most 255 characters")).toBeInTheDocument()
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true")
    expect(post).not.toHaveBeenCalled()
  })

  it.each([
    ["register", RegisterPage, "Create account"],
    ["login", LoginPage, "Sign in"],
    ["password recovery", ForgotPasswordPage, "Send the link"],
  ])("names a malformed address in %s before a round trip", async (_name, Page, button) => {
    render(<Page />)
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example" } })
    fireEvent.submit(screen.getByRole("button", { name: button }).closest("form")!)
    expect(await screen.findByText("Enter a valid email address")).toBeInTheDocument()
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true")
    expect(post).not.toHaveBeenCalled()
  })

  it("accepts a trimmed 255-character address in password recovery", async () => {
    post.mockResolvedValueOnce({ data: {} })
    render(<ForgotPasswordPage />)
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: `  ${longestEmail}  ` } })
    fireEvent.submit(screen.getByRole("button", { name: "Send the link" }).closest("form")!)
    await waitFor(() => expect(post).toHaveBeenCalledWith("/auth/api/v1/auth/request-password-reset", { email: longestEmail }))
  })
})

describe("password recovery", () => {
  it("leaves a corrected email editable when a previous request completes", async () => {
    const pending = Promise.withResolvers<{ data: object }>()
    post.mockReturnValueOnce(pending.promise)
    render(<ForgotPasswordPage />)
    const email = screen.getByLabelText("Email")
    fireEvent.change(email, { target: { value: "alex@example.com" } })
    fireEvent.submit(email.closest("form")!)
    await waitFor(() => expect(post).toHaveBeenCalledOnce())
    fireEvent.change(email, { target: { value: "other@example.com" } })
    await act(async () => pending.resolve({ data: {} }))
    expect(nav.push).not.toHaveBeenCalled()
    expect(screen.getByRole("status")).toHaveTextContent(/previous address/)
    expect(email).toHaveValue("other@example.com")
    expect(screen.getByRole("button", { name: "Send the link" })).toBeEnabled()
  })

  it("submits a recovery request only once and ignores its result after leaving", async () => {
    const pending = Promise.withResolvers<{ data: object }>()
    post.mockReturnValue(pending.promise)
    const { unmount } = render(<ForgotPasswordPage />)
    const email = screen.getByLabelText("Email")
    fireEvent.change(email, { target: { value: "alex@example.com" } })
    await act(async () => {
      fireEvent.submit(email.closest("form")!)
      fireEvent.submit(email.closest("form")!)
    })
    expect(post).toHaveBeenCalledOnce()
    unmount()
    await act(async () => pending.resolve({ data: {} }))
    expect(nav.push).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(RESET_EMAIL_KEY)).toBeNull()
  })

  it("sends the link and moves to the inbox step, carrying the address", async () => {
    const user = userEvent.setup()
    post.mockResolvedValueOnce({ data: {} })
    render(<ForgotPasswordPage />)
    await user.type(screen.getByLabelText("Email"), "alex@example.com")
    await user.click(screen.getByRole("button", { name: "Send the link" }))
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/auth/forgot-password/sent"))
    expect(sessionStorage.getItem(RESET_EMAIL_KEY)).toBe("alex@example.com")
    expect(Number(sessionStorage.getItem(RESET_SENT_AT_KEY))).toBeGreaterThan(0)
  })

  it("comes back with the address filled in", async () => {
    sessionStorage.setItem(RESET_EMAIL_KEY, "alex@example.com")
    render(<ForgotPasswordPage />)
    await waitFor(() => expect(screen.getByLabelText("Email")).toHaveValue("alex@example.com"))
  })

  it("explains a rate limit in the banner", async () => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce({ response: { status: 429 } })
    render(<ForgotPasswordPage />)
    await user.type(screen.getByLabelText("Email"), "alex@example.com")
    await user.click(screen.getByRole("button", { name: "Send the link" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests")
  })

  it("names the address masked and holds the resend for a minute", async () => {
    sessionStorage.setItem(RESET_EMAIL_KEY, "alex.morgan@gmail.com")
    sessionStorage.setItem(RESET_SENT_AT_KEY, String(Date.now()))
    render(<ResetLinkSentPage />)
    expect(await screen.findByText("a•••n@gmail.com")).toBeInTheDocument()
    const resend = await screen.findByRole("button", { name: /Send again in/ })
    expect(resend).toBeDisabled()
  })

  it("sends it again once the cooldown is over", async () => {
    const user = userEvent.setup()
    post.mockResolvedValueOnce({ data: {} })
    sessionStorage.setItem(RESET_EMAIL_KEY, "alex@example.com")
    sessionStorage.setItem(RESET_SENT_AT_KEY, String(Date.now() - 120_000))
    render(<ResetLinkSentPage />)
    await user.click(await screen.findByRole("button", { name: "Send it again" }))
    expect(await screen.findByRole("status")).toHaveTextContent("Sent again")
    expect(post).toHaveBeenCalledWith("/auth/api/v1/auth/request-password-reset", { email: "alex@example.com" })
  })

  it("keeps a different inbox's cooldown intact after leaving during resend", async () => {
    const pending = Promise.withResolvers<{ data: object }>()
    post.mockReturnValueOnce(pending.promise)
    sessionStorage.setItem(RESET_EMAIL_KEY, "alex@example.com")
    const view = render(<ResetLinkSentPage />)
    fireEvent.click(await screen.findByRole("button", { name: "Send it again" }))
    expect(post).toHaveBeenCalledOnce()
    view.unmount()
    sessionStorage.setItem(RESET_EMAIL_KEY, "other@example.com")
    sessionStorage.setItem(RESET_SENT_AT_KEY, "1234")
    await act(async () => pending.resolve({ data: {} }))
    expect(sessionStorage.getItem(RESET_SENT_AT_KEY)).toBe("1234")
  })

  it("does without the address after a direct visit", async () => {
    render(<ResetLinkSentPage />)
    expect(await screen.findByText(/If that address has an account/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Send/ })).toBeNull()
    expect(screen.getByRole("link", { name: "Enter your email" })).toHaveAttribute("href", "/auth/forgot-password")
  })
})

describe("choosing a new password", () => {
  async function fillReset(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText("New password"), "Correct1!horse")
    await user.type(screen.getByLabelText("Confirm new password"), "Correct1!horse")
    await user.click(screen.getByRole("button", { name: "Save new password" }))
  }

  it("asks for the link when there is no token", () => {
    render(<ResetPasswordPage />)
    expect(screen.getByRole("heading", { level: 1, name: "Open the link from your email" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Send a new link" })).toHaveAttribute("href", "/auth/forgot-password")
  })

  it("separates form values and late results when another reset link opens in the same page", async () => {
    const pending = Promise.withResolvers<{ data: object }>()
    nav.params = new URLSearchParams("token=first")
    post.mockReturnValueOnce(pending.promise)
    const { rerender } = render(<ResetPasswordPage />)
    await fillReset(userEvent.setup())
    expect(post).toHaveBeenCalledOnce()
    nav.params = new URLSearchParams("resetToken=next")
    rerender(<ResetPasswordPage />)
    expect(screen.getByLabelText("New password")).toHaveValue("")
    sessionStorage.setItem(RESET_EMAIL_KEY, "new@example.com")
    await act(async () => pending.resolve({ data: {} }))
    expect(screen.getByLabelText("New password")).toHaveValue("")
    expect(screen.getByRole("button", { name: "Save new password" })).toBeEnabled()
    expect(sessionStorage.getItem(RESET_EMAIL_KEY)).toBe("new@example.com")
  })

  it("saves with the token from the link and ends on Password changed", async () => {
    const user = userEvent.setup()
    nav.params = new URLSearchParams("token=abc")
    sessionStorage.setItem(RESET_EMAIL_KEY, "alex@example.com")
    post.mockResolvedValueOnce({ data: {} })
    render(<ResetPasswordPage />)
    await fillReset(user)
    expect(await screen.findByRole("heading", { name: "Password changed" })).toBeInTheDocument()
    expect(post).toHaveBeenCalledWith("/auth/api/v1/auth/reset-password", {
      resetToken: "abc",
      newPassword: "Correct1!horse",
      confirmPassword: "Correct1!horse",
    })
    expect(sessionStorage.getItem(RESET_EMAIL_KEY)).toBeNull()
  })

  it("shows a committed reset without claiming that the notification was sent", async () => {
    const user = userEvent.setup()
    nav.params = new URLSearchParams("token=abc")
    post.mockResolvedValueOnce({ data: { notificationFailed: true } })
    render(<ResetPasswordPage />)
    await fillReset(user)
    expect(await screen.findByRole("heading", { name: "Password changed" })).toBeVisible()
    expect(screen.getByText(/couldn't send the confirmation email/i)).toBeVisible()
    expect(screen.getByRole("link", { name: "Sign in" })).toBeVisible()
    expect(post).toHaveBeenCalledOnce()
  })

  it("asks for the confirmation before comparing it", async () => {
    const user = userEvent.setup()
    nav.params = new URLSearchParams("token=abc")
    render(<ResetPasswordPage />)
    await user.type(screen.getByLabelText("New password"), "Correct1!horse")
    await user.click(screen.getByRole("button", { name: "Save new password" }))
    expect(await screen.findByText("Repeat your new password")).toBeInTheDocument()
    expect(screen.queryByText("The two passwords don't match.")).not.toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it("puts a breached password on the password field, not on the link", async () => {
    const user = userEvent.setup()
    nav.params = new URLSearchParams("token=abc")
    post.mockRejectedValueOnce({ response: { status: 400, data: { code: "COMPROMISED_PASSWORD" } } })
    render(<ResetPasswordPage />)
    await fillReset(user)
    expect(await screen.findByText(/appeared in a data breach/)).toBeInTheDocument()
    expect(screen.getByLabelText("New password")).toHaveAttribute("aria-invalid", "true")
  })

  it("replaces the form when the link is dead", async () => {
    const user = userEvent.setup()
    nav.params = new URLSearchParams("resetToken=abc")
    post.mockRejectedValueOnce({ response: { status: 400, data: { code: "INVALID_TOKEN" } } })
    render(<ResetPasswordPage />)
    await fillReset(user)
    expect(await screen.findByRole("heading", { name: "This link has expired or was already used" })).toBeInTheDocument()
  })
})

describe("verifying an email", () => {
  it("confirms the link without restoring a session that ended during refresh", async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof refreshAccessToken>>>()
    nav.params = new URLSearchParams("token=t1")
    get.mockResolvedValueOnce({ data: {} })
    vi.mocked(refreshAccessToken).mockClear().mockReturnValueOnce(pending.promise)
    render(<VerifyEmailPage />)
    await waitFor(() => expect(refreshAccessToken).toHaveBeenCalledOnce())
    act(() => useAuthStore.getState().clearAuth(true))
    pending.resolve({ accessToken: "old-token" })
    expect(await screen.findByRole("heading", { name: "Email verified" })).toBeInTheDocument()
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
  })

  it("checks the link once and confirms it", async () => {
    nav.params = new URLSearchParams("token=t1")
    get.mockResolvedValueOnce({ data: {} })
    render(<VerifyEmailPage />)
    expect(await screen.findByRole("heading", { name: "Email verified" })).toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login")
  })

  it("waits for session restore before offering a resend, then allows a retry after 429", async () => {
    nav.params = new URLSearchParams()
    useAuthStore.setState({ hasRestoredSession: false })
    post.mockRejectedValueOnce({ response: { status: 429 } }).mockResolvedValueOnce({ data: {} })
    render(<VerifyEmailPage />)
    expect(screen.queryByRole("link", { name: /sign in/i })).toBeNull()
    expect(screen.queryByRole("button", { name: "Send a new link" })).toBeNull()
    act(() => useAuthStore.setState({ hasRestoredSession: true, isAuthenticated: true }))
    const resend = await screen.findByRole("button", { name: "Send a new link" })
    fireEvent.click(resend)
    expect(await screen.findByRole("alert")).toHaveTextContent(/Too many requests/)
    expect(post).toHaveBeenCalledOnce()
    fireEvent.click(resend)
    expect(await screen.findByRole("heading", { name: "New link sent" })).toBeInTheDocument()
    expect(post).toHaveBeenCalledTimes(2)
  })

  it.each(["success", "failure"])("ignores a late resend %s after sign-out", async (outcome) => {
    nav.params = new URLSearchParams()
    useAuthStore.setState({ isAuthenticated: true })
    const pending = Promise.withResolvers<{ data: { alreadyVerified: boolean } }>()
    post.mockReturnValueOnce(pending.promise)
    render(<VerifyEmailPage />)
    fireEvent.click(await screen.findByRole("button", { name: "Send a new link" }))
    expect(post).toHaveBeenCalledOnce()
    act(() => useAuthStore.getState().clearAuth(true))
    await act(async () => {
      if (outcome === "success") pending.resolve({ data: { alreadyVerified: true } })
      else pending.reject({ response: { status: 409 } })
    })
    expect(await screen.findByRole("link", { name: /sign in/i })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Open the link from your email" })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("does not claim delivery when another tab replaced the link", async () => {
    useAuthStore.setState({ isAuthenticated: true })
    nav.params = new URLSearchParams()
    post.mockRejectedValueOnce({ response: { status: 409 } })
    render(<VerifyEmailPage />)
    fireEvent.click(await screen.findByRole("button", { name: "Send a new link" }))
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/latest link in your inbox/i)
    await waitFor(() => expect(alert).toBeVisible())
    expect(screen.queryByText("New link sent")).toBeNull()
  })

  it("recognizes an address already confirmed elsewhere without announcing a resend", async () => {
    const user = userEvent.setup()
    nav.params = new URLSearchParams("token=spent")
    useAuthStore.setState({ isAuthenticated: true })
    get.mockRejectedValueOnce({ response: { status: 400 } })
    post.mockResolvedValueOnce({ data: { alreadyVerified: true } })
    render(<VerifyEmailPage />)
    await user.click(await screen.findByRole("button", { name: "Send a new link" }))
    expect(await screen.findByRole("heading", { name: "Email verified" })).toBeVisible()
    expect(screen.queryByText("New link sent")).toBeNull()
    expect(post).toHaveBeenCalledOnce()
  })

  it("offers a new link to a signed-in visitor whose link failed", async () => {
    const user = userEvent.setup()
    nav.params = new URLSearchParams("token=t1")
    useAuthStore.setState({ isAuthenticated: true })
    get.mockRejectedValueOnce({ response: { status: 400 } })
    post.mockResolvedValueOnce({ data: {} })
    render(<VerifyEmailPage />)
    expect(await screen.findByRole("heading", { name: "This link didn't work" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Send a new link" }))
    expect(await screen.findByRole("heading", { name: "New link sent" })).toBeInTheDocument()
    expect(post).toHaveBeenCalledWith("/auth/api/v1/users/me/verify-email", {})
  })

  it.each([
    [500, "VERIFY_EMAIL_ERROR", /our side/i],
    [400, "VERIFY_EMAIL_ERROR", /our side/i],
    [502, "", /our side/i],
    [429, "", /too many requests/i],
  ] as const)("retries the same link after %i without issuing a new one", async (status, code, message) => {
    const user = userEvent.setup()
    nav.params = new URLSearchParams("verificationToken=retry-me")
    useAuthStore.setState({ isAuthenticated: true })
    get.mockRejectedValueOnce({ response: { status, data: { code } } }).mockResolvedValueOnce({ data: {} })
    render(<VerifyEmailPage />)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Send a new link" })).not.toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("heading", { name: "Email verified" })).toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(2)
    expect(get.mock.calls[1]).toEqual(get.mock.calls[0])
    expect(get.mock.calls[1][1]).toEqual({ params: { token: "retry-me" } })
    expect(post).not.toHaveBeenCalled()
  })

  it("keeps the most recent verification link visible when an older check finishes late", async () => {
    const pending = Promise.withResolvers<never>()
    get.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ data: {} })
    nav.params = new URLSearchParams("token=old")
    const view = render(<VerifyEmailPage />)
    nav.params = new URLSearchParams("token=new")
    view.rerender(<VerifyEmailPage />)
    expect(await screen.findByRole("heading", { name: "Email verified" })).toBeInTheDocument()
    await act(async () => pending.reject({ response: { status: 400 } }))
    expect(screen.getByRole("heading", { name: "Email verified" })).toBeInTheDocument()
    nav.params = new URLSearchParams()
    view.rerender(<VerifyEmailPage />)
    expect(screen.getByRole("heading", { name: "Open the link from your email" })).toBeInTheDocument()
  })

  it("lets a network failure be retried", async () => {
    const user = userEvent.setup()
    nav.params = new URLSearchParams("token=t1")
    get.mockRejectedValueOnce({ request: {}, code: "ERR_NETWORK" }).mockResolvedValueOnce({ data: {} })
    render(<VerifyEmailPage />)
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("heading", { name: "Email verified" })).toBeInTheDocument()
  })

  it("sends a signed-out visitor without a token to sign in", async () => {
    render(<VerifyEmailPage />)
    await act(async () => {})
    expect(screen.getByRole("heading", { name: "Open the link from your email" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login")
  })
})
