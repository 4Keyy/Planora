import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChangePasswordForm } from "@/components/profile/change-password-form"
import { ChangeEmailForm } from "@/components/profile/change-email-form"
import { api } from "@/lib/api"

vi.mock("@/lib/api", () => ({ api: { post: vi.fn() } }))
const post = vi.mocked(api.post)

const refusal = (code: string) => ({ response: { status: 400, data: { code } } })

beforeEach(() => post.mockReset())

describe("ChangePasswordForm", () => {
  async function fill(user: ReturnType<typeof userEvent.setup>, next = "Correct1!horse", confirm = next) {
    await user.type(screen.getByLabelText("Current password"), "Old1!password")
    await user.type(screen.getByLabelText("New password"), next)
    await user.type(screen.getByLabelText("Confirm new password"), confirm)
    await user.click(screen.getByRole("button", { name: "Change password" }))
  }

  it("labels every field and changes the password", async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    post.mockResolvedValueOnce({ data: {} })
    render(<ChangePasswordForm onChanged={onChanged} />)
    await fill(user)
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(post).toHaveBeenCalledWith("/auth/api/v1/users/me/change-password", {
      currentPassword: "Old1!password",
      newPassword: "Correct1!horse",
      confirmNewPassword: "Correct1!horse",
    })
    expect(screen.getByLabelText("Current password")).toHaveValue("")
  })

  it("reports a saved password even if the notification fails", async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    post.mockResolvedValueOnce({ data: { notificationFailed: true } })
    render(<ChangePasswordForm onChanged={onChanged} />)
    await fill(user)
    await waitFor(() => expect(onChanged).toHaveBeenCalledExactlyOnceWith(true))
    expect(screen.getByLabelText("Current password")).toHaveValue("")
    expect(post).toHaveBeenCalledOnce()
  })

  it("checks the new password the way the server will before sending it", async () => {
    const user = userEvent.setup()
    render(<ChangePasswordForm onChanged={vi.fn()} />)
    await fill(user, "Abcd1234!")
    expect(await screen.findByText(/Too easy to guess/)).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it("says when the two new passwords differ", async () => {
    const user = userEvent.setup()
    render(<ChangePasswordForm onChanged={vi.fn()} />)
    await fill(user, "Correct1!horse", "Correct1!horsf")
    expect(await screen.findByText("The two passwords don't match.")).toBeInTheDocument()
    expect(screen.getByLabelText("Confirm new password")).toHaveFocus()
    expect(post).not.toHaveBeenCalled()
  })

  it.each([
    ["INVALID_PASSWORD", "Current password", /isn't your current password/],
    ["COMPROMISED_PASSWORD", "New password", /appeared in a data breach/],
    ["PASSWORD_REUSED", "New password", /used this password before/],
  ])("puts %s on the field it is about", async (code, label, message) => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce(refusal(code))
    render(<ChangePasswordForm onChanged={vi.fn()} />)
    await fill(user)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true")
  })

  it.each([
    ["INVALID_PASSWORD", "Current password"],
    ["COMPROMISED_PASSWORD", "New password"],
  ])("keeps edits after a late %s without marking the updated field invalid", async (code, label) => {
    const pending = Promise.withResolvers<{ data: object }>()
    post.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ data: {} })
    const changed = vi.fn()
    render(<ChangePasswordForm onChanged={changed} />)
    const current = screen.getByLabelText("Current password")
    const next = screen.getByLabelText("New password")
    const confirm = screen.getByLabelText("Confirm new password")
    const submit = screen.getByRole("button", { name: "Change password" })
    fireEvent.change(current, { target: { value: "Old1!password" } })
    fireEvent.change(next, { target: { value: "Correct1!horse" } })
    fireEvent.change(confirm, { target: { value: "Correct1!horse" } })
    fireEvent.click(submit)
    expect(submit).toBeDisabled()
    const edited = screen.getByLabelText(label)
    edited.focus()
    fireEvent.change(edited, { target: { value: "Updated1!horse" } })
    if (edited === next) fireEvent.change(confirm, { target: { value: "Updated1!horse" } })
    fireEvent.submit(submit.closest("form")!)
    expect(post).toHaveBeenCalledOnce()
    await act(async () => pending.reject(refusal(code)))
    expect(edited).toHaveFocus()
    expect(edited).toHaveValue("Updated1!horse")
    expect(edited).not.toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent("Your password was not changed")
    expect(changed).not.toHaveBeenCalled()
    fireEvent.click(submit)
    await waitFor(() => expect(changed).toHaveBeenCalledOnce())
    expect(post).toHaveBeenCalledTimes(2)
    expect(current).toHaveValue("")
    expect(next).toHaveValue("")
    expect(confirm).toHaveValue("")
  })

  it("puts a network failure in the banner", async () => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce({ request: {}, code: "ERR_NETWORK" })
    render(<ChangePasswordForm onChanged={vi.fn()} />)
    await fill(user)
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach Planora")
  })
})

describe("ChangeEmailForm", () => {
  const props = { currentEmail: "alex@example.com", verified: true, onResend: vi.fn(), resending: false }

  it("keeps the saved email and allows a separate resend after a mail failure", async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    const resend = vi.fn()
    post.mockResolvedValueOnce({ data: { notificationFailed: true } })
    const view = render(<ChangeEmailForm {...props} onChanged={onChanged} />)
    await user.type(screen.getByLabelText("New email"), "alex@new.example")
    await user.type(screen.getByLabelText("Password"), "Old1!password")
    await user.click(screen.getByRole("button", { name: "Change email" }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledExactlyOnceWith("alex@new.example", true))
    view.rerender(<ChangeEmailForm {...props} currentEmail="alex@new.example" verified={false} onResend={resend} onChanged={onChanged} />)
    await user.click(screen.getByRole("button", { name: "Send link again" }))
    expect(resend).toHaveBeenCalledOnce()
    expect(post).toHaveBeenCalledOnce()
  })

  it("changes the email and hands the new address back", async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    post.mockResolvedValueOnce({ data: {} })
    render(<ChangeEmailForm {...props} onChanged={onChanged} />)
    await user.type(screen.getByLabelText("New email"), "alex@new.example")
    await user.type(screen.getByLabelText("Password"), "Old1!password")
    await user.click(screen.getByRole("button", { name: "Change email" }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("alex@new.example", false))
    expect(post).toHaveBeenCalledWith("/auth/api/v1/users/me/change-email", {
      newEmail: "alex@new.example",
      password: "Old1!password",
    })
  })

  it.each(["success", "EMAIL_EXISTS"])("keeps a newer address after a late %s and submits it separately", async (result) => {
    const pending = Promise.withResolvers<{ data: object }>()
    post.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ data: {} })
    const onChanged = vi.fn()
    render(<ChangeEmailForm {...props} onChanged={onChanged} />)
    const email = screen.getByLabelText("New email")
    const password = screen.getByLabelText("Password")
    const submit = screen.getByRole("button", { name: "Change email" })
    fireEvent.change(email, { target: { value: "first@example.com" } })
    fireEvent.change(password, { target: { value: "first password" } })
    fireEvent.click(submit)
    expect(submit).toBeDisabled()
    expect(email).toBeEnabled()
    expect(post).toHaveBeenCalledExactlyOnceWith("/auth/api/v1/users/me/change-email", {
      newEmail: "first@example.com", password: "first password",
    })
    fireEvent.change(email, { target: { value: "second@example.com" } })
    expect(post).toHaveBeenCalledOnce()
    await act(async () => {
      if (result === "success") pending.resolve({ data: {} })
      else pending.reject(refusal("EMAIL_EXISTS"))
    })
    expect(submit).toBeEnabled()
    expect(email).toHaveValue("second@example.com")
    expect(password).toHaveValue(result === "success" ? "" : "first password")
    expect(email).not.toHaveAttribute("aria-invalid", "true")
    expect(screen.queryByText("Another account already uses this address.")).toBeNull()
    if (result === "EMAIL_EXISTS") expect(screen.getByRole("alert")).toHaveTextContent("Your email was not changed")
    if (result === "success") expect(onChanged).toHaveBeenCalledExactlyOnceWith("first@example.com", false)
    else expect(onChanged).not.toHaveBeenCalled()

    fireEvent.change(password, { target: { value: "second password" } })
    fireEvent.click(submit)
    await waitFor(() => expect(onChanged).toHaveBeenLastCalledWith("second@example.com", false))
    expect(post).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenLastCalledWith("/auth/api/v1/users/me/change-email", {
      newEmail: "second@example.com", password: "second password",
    })
    expect(email).toHaveValue("")
    expect(password).toHaveValue("")
  })

  it.each(["success", "INVALID_PASSWORD"])("preserves a corrected domain and a new password after %s", async (result) => {
    const pending = Promise.withResolvers<{ data: object }>()
    post.mockReturnValueOnce(pending.promise)
    const onChanged = vi.fn()
    render(<ChangeEmailForm {...props} onChanged={onChanged} />)
    const email = screen.getByLabelText("New email")
    const password = screen.getByLabelText("Password")
    fireEvent.change(email, { target: { value: "alex@gmial.com" } })
    fireEvent.blur(email)
    fireEvent.change(password, { target: { value: "first password" } })
    fireEvent.click(screen.getByRole("button", { name: "Change email" }))
    fireEvent.click(screen.getByRole("button", { name: "alex@gmail.com" }))
    fireEvent.change(password, { target: { value: "second password" } })
    fireEvent.submit(email.closest("form")!)
    expect(post).toHaveBeenCalledOnce()
    await act(async () => {
      if (result === "success") pending.resolve({ data: {} })
      else pending.reject(refusal(result))
    })
    expect(post).toHaveBeenCalledOnce()
    expect(email).toHaveValue("alex@gmail.com")
    expect(password).toHaveValue("second password")
    expect(password).not.toHaveAttribute("aria-invalid", "true")
    if (result === "success") expect(onChanged).toHaveBeenCalledExactlyOnceWith("alex@gmial.com", false)
    else expect(onChanged).not.toHaveBeenCalled()
  })

  it("refuses the current address and a missing password without a round trip", async () => {
    const user = userEvent.setup()
    render(<ChangeEmailForm {...props} onChanged={vi.fn()} />)
    await user.type(screen.getByLabelText("New email"), "ALEX@example.com")
    await user.click(screen.getByRole("button", { name: "Change email" }))
    expect(await screen.findByText("That is already your email")).toBeInTheDocument()
    expect(screen.getByLabelText("New email")).toHaveFocus()
    expect(screen.getByText("Enter your password to confirm")).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it("rejects an address longer than 255 characters before sending", async () => {
    render(<ChangeEmailForm {...props} onChanged={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("New email"), { target: { value: `${"a".repeat(244)}@example.com` } })
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Old1!password" } })
    fireEvent.submit(screen.getByRole("button", { name: "Change email" }).closest("form")!)
    expect(await screen.findByText("At most 255 characters")).toBeInTheDocument()
    expect(screen.getByLabelText("New email")).toHaveAttribute("aria-invalid", "true")
    expect(post).not.toHaveBeenCalled()
  })

  it("trims and accepts an address of exactly 255 characters", async () => {
    const email = `${"a".repeat(243)}@example.com`
    post.mockResolvedValueOnce({ data: {} })
    render(<ChangeEmailForm {...props} onChanged={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("New email"), { target: { value: ` ${email} ` } })
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Old1!password" } })
    fireEvent.submit(screen.getByRole("button", { name: "Change email" }).closest("form")!)
    await waitFor(() => expect(post).toHaveBeenCalledWith("/auth/api/v1/users/me/change-email", { newEmail: email, password: "Old1!password" }))
  })

  it("puts a taken address on the address field", async () => {
    const user = userEvent.setup()
    post.mockRejectedValueOnce({ response: { status: 400, data: { error: { code: "EMAIL_EXISTS" } } } })
    render(<ChangeEmailForm {...props} onChanged={vi.fn()} />)
    await user.type(screen.getByLabelText("New email"), "taken@example.com")
    await user.type(screen.getByLabelText("Password"), "Old1!password")
    await user.click(screen.getByRole("button", { name: "Change email" }))
    expect(await screen.findByText("Another account already uses this address.")).toBeInTheDocument()
  })

  it("offers to send the verification link again only while unverified", async () => {
    const user = userEvent.setup()
    const onResend = vi.fn()
    const { rerender } = render(<ChangeEmailForm {...props} onChanged={vi.fn()} />)
    expect(screen.queryByRole("button", { name: "Send link again" })).toBeNull()
    rerender(<ChangeEmailForm {...props} verified={false} onResend={onResend} onChanged={vi.fn()} />)
    await user.click(screen.getByRole("button", { name: "Send link again" }))
    expect(onResend).toHaveBeenCalledOnce()
  })
})
