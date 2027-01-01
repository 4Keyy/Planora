import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ProfilePage from "@/app/(app)/profile/page"
import { api } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import { invalidateFriends } from "@/hooks/use-friends"
import type { FriendDto, FriendRequestDto, LoginHistoryPagedDto, SessionDto, UserDto } from "@/types/auth"

// The profile's account and friendship actions, through the real page: each one sends one request
// to the Auth API and says how it went. Without IntersectionObserver (jsdom) every section loads at
// once, which is the page's documented fallback.
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  parseApiResponse: (data: unknown) => data,
  getApiErrorMessage: (error: unknown) => (error instanceof Error ? error.message : "Request failed"),
}))
vi.mock("@/lib/auth-public", () => ({ refreshAccessToken: vi.fn().mockRejectedValue(new Error("signed out")) }))

const me: UserDto = {
  id: "user-1", email: "alex@example.com", firstName: "Alex", lastName: "Morgan",
  isEmailVerified: false, status: "Active", twoFactorEnabled: false, createdAt: "2026-01-01T00:00:00Z",
}
const sessions: SessionDto[] = [
  { id: "s-here", deviceName: "Laptop", browser: "Firefox", ipAddress: "10.0.0.1", location: "Moscow", isCurrent: true, createdAt: "2026-10-26T08:00:00Z", expiresAt: "2026-11-26T08:00:00Z" },
  { id: "s-phone", deviceName: "Mobile Browser", browser: "", ipAddress: "10.0.0.1", location: "", isCurrent: false, createdAt: "2026-10-20T08:00:00Z", expiresAt: "2026-11-20T08:00:00Z" },
]
const request: FriendRequestDto = {
  friendshipId: "fr-1", userId: "user-ada", email: "ada@example.com", firstName: "Ada", lastName: "Lovelace",
  requestedAt: "2026-10-25T08:00:00Z", status: "Pending",
}
const friend: FriendDto = {
  id: "user-grace", email: "grace@example.com", firstName: "Grace", lastName: "Hopper", profilePictureUrl: null, friendsSince: "2026-09-01T00:00:00Z",
}
const readIncoming = vi.fn<() => Promise<FriendRequestDto[]>>()
const meUrl = "/auth/api/v1/users/me"
const usersUrl = "/auth/api/v1/users"
const stats = { totalUsers: 21, activeUsers: 20, lockedUsers: 1, usersWithTwoFactor: 0,
  newUsersToday: 0, newUsersThisWeek: 1, newUsersThisMonth: 2, lastUpdated: me.createdAt }
const readStats = vi.fn<() => Promise<typeof stats>>()
type AdminQuery = { pageNumber: number; pageSize: number; searchTerm?: string }
function userPage({ pageNumber, pageSize, searchTerm }: AdminQuery) {
  const totalCount = searchTerm ? 1 : stats.totalUsers
  const start = (pageNumber - 1) * pageSize
  return {
    items: Array.from({ length: Math.min(pageSize, totalCount - start) }, (_, i) => ({
      ...me, id: String(start + i), firstName: searchTerm || `Person ${start + i + 1}`,
    })),
    totalCount, pageNumber, pageSize, totalPages: Math.ceil(totalCount / pageSize),
    hasPreviousPage: pageNumber > 1, hasNextPage: start + pageSize < totalCount,
  }
}
const readUsers = vi.fn<(query: AdminQuery) => Promise<ReturnType<typeof userPage>>>()
const adminPages = () => readUsers.mock.calls.map(([q]) => [q.pageNumber, q.searchTerm])
const historyUrl = "/auth/api/v1/users/me/login-history"
const historyPages = () => vi.mocked(api.get).mock.calls
  .filter(([url]) => url === historyUrl)
  .map(([, config]) => (config?.params as { pageNumber: number }).pageNumber)

let twoFactorEnabled = false
let profile: UserDto
let events: LoginHistoryPagedDto[]
let connections: FriendDto[]

beforeEach(() => {
  twoFactorEnabled = false
  profile = me
  events = []
  connections = [friend]
  readIncoming.mockReset().mockResolvedValue([request])
  readStats.mockReset().mockResolvedValue(stats)
  readUsers.mockReset().mockImplementation(async (query) => userPage(query))
  router.push.mockReset()
  router.replace.mockReset()
  useToastStore.getState().clear()
  useAuthStore.setState({
    isAuthenticated: true, hasHydrated: true, hasRestoredSession: true,
    roles: ["User"], isTokenValid: () => true,
    user: { userId: me.id, email: me.email, firstName: me.firstName, lastName: me.lastName },
  })
  vi.mocked(api.get).mockReset().mockImplementation(async (url, config) => {
    if (url === meUrl) return { data: { ...profile, twoFactorEnabled } }
    if (url === usersUrl) return { data: await readUsers(config?.params as AdminQuery) }
    if (url === usersUrl + "/statistics") return { data: await readStats() }
    if (url === "/auth/api/v1/users/me/security") return { data: { activeSessionsCount: 2, failedLoginAttempts: 0, twoFactorEnabled } }
    if (url === "/auth/api/v1/users/me/sessions") return { data: sessions }
    if (url === historyUrl || url === "/friendships") {
      const { pageNumber, pageSize } = config?.params as { pageNumber: number; pageSize: number }
      const rows = url === historyUrl ? events : connections
      const end = pageNumber * pageSize
      return { data: {
        items: rows.slice(end - pageSize, end), totalCount: rows.length, pageNumber, pageSize,
        totalPages: Math.ceil(rows.length / pageSize), hasPreviousPage: pageNumber > 1, hasNextPage: end < rows.length,
      } }
    }
    if (url === "/friendships/requests") {
      const { incoming } = config?.params as { incoming: boolean }
      return { data: incoming ? await readIncoming() : [] }
    }
    return { data: { items: [], totalCount: 0, pageNumber: 1, pageSize: 10 } }
  })
  vi.mocked(api.post).mockReset().mockResolvedValue({ data: {} })
  vi.mocked(api.delete).mockReset().mockResolvedValue({ data: {} })
  vi.mocked(api.put).mockReset().mockResolvedValue({ data: me })
})

afterEach(() => useToastStore.getState().clear())

const toastTitles = () => useToastStore.getState().toasts.map((t) => t.title)

async function renderProfile() {
  render(<ProfilePage />)
  await waitFor(() => expect(screen.getByLabelText("First name")).toHaveValue("Alex"))
}

// Keep the immediate privacy checks synchronous. Then settle all section
// reads before checking again, even if the new account has the same name.
async function settleProfileReads() {
  await act(async () => {
    await Promise.all(vi.mocked(api.get).mock.results.map(result => result.value))
  })
  expect(screen.getByLabelText("First name")).toHaveValue("Alex")
}

describe("Profile overview recovery", () => {
  it.each([true, false])("counts only verified email and enabled two-factor once both are known, verified: %s", async verified => {
    const read = vi.mocked(api.get).getMockImplementation()!
    const failures = new Set([meUrl, meUrl + "/security"])
    profile = { ...me, isEmailVerified: verified }
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (failures.delete(url)) throw new Error("offline")
      return read(url, config)
    })
    await act(async () => { render(<ProfilePage />) })
    const resend = () => screen.queryByRole("button", { name: "Send link again" })
    const health = () => within(screen.getByText("Account health").parentElement!)
    expect(health().queryByRole("meter")).toBeNull()
    expect(health().getByText("Email status unknown")).toBeInTheDocument()
    expect(screen.queryByText("Not verified yet")).toBeNull()
    expect(resend()).toBeNull()
    const refresh = (name: string) => {
      const section = within(screen.getByRole("region", { name }))
      fireEvent.click(section.getByRole("button", { name: "Refresh" }))
    }
    refresh("Profile")
    expect(await health().findByText(verified ? "Email verified" : "Email pending")).toBeInTheDocument()
    expect(health().queryByRole("meter")).toBeNull()
    if (verified) expect(resend()).toBeNull()
    else expect(resend()).toBeEnabled()
    refresh("Security")
    const meter = await health().findByRole("meter", { name: "Account checks completed" })
    expect(meter).toHaveAttribute("aria-valuenow", verified ? "1" : "0")
    expect(meter).toHaveAttribute("aria-valuemax", "2")
  })

  it("does not mark an unverified email complete when two-factor is on and no login failed", async () => {
    twoFactorEnabled = true
    await renderProfile()
    const meter = await screen.findByRole("meter", { name: "Account checks completed" })
    expect(meter).toHaveAttribute("aria-valuenow", "1")
    expect(meter).toHaveAttribute("aria-valuemax", "2")
    expect(screen.queryByText("/ 100")).toBeNull()
  })

  it("keeps the active name field during a refresh and lets Reset restore the latest name without a write", async () => {
    await renderProfile()
    const section = within(screen.getByRole("region", { name: "Profile" }))
    const input = section.getByLabelText("First name")
    const pending = Promise.withResolvers<{ data: UserDto }>()
    vi.mocked(api.get).mockReturnValueOnce(pending.promise)
    input.focus()
    fireEvent.change(input, { target: { value: "Eli" } })
    fireEvent.click(section.getByRole("button", { name: "Refresh" }))
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: "Eliza" } })
    await act(async () => pending.resolve({ data: { ...me, firstName: "Avery" } }))
    expect(input).toHaveFocus()
    expect(input).toHaveValue("Eliza")
    fireEvent.click(section.getByRole("button", { name: "Reset names" }))
    expect(input).toHaveValue("Avery")
    expect(input).toHaveFocus()
    expect(api.put).not.toHaveBeenCalled()
  })

  it("submits a name from the keyboard independently of photo and security controls", async () => {
    const visitor = userEvent.setup()
    await renderProfile()
    const input = screen.getByLabelText("First name")
    fireEvent.change(input, { target: { value: "Riley" } })
    input.focus()
    await visitor.keyboard("{Enter}")
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(api.put).toHaveBeenCalledWith(meUrl, expect.objectContaining({ firstName: "Riley" }))
    expect(api.post).not.toHaveBeenCalled()
    expect(api.delete).not.toHaveBeenCalled()
  })
})

describe("Admin page recovery", () => {
  beforeEach(() => { useAuthStore.setState({ roles: ["Admin"] }) })
  const admin = () => within(screen.getByRole("region", { name: "Admin" }))
  const click = (name: string) => fireEvent.click(admin().getByRole("button", { name }))
  const search = (value: string) => {
    const input = admin().getByLabelText("Search users by name or email")
    fireEvent.change(input, { target: { value } })
    return input
  }

  it("keeps the most recently selected user when an earlier detail request finishes last", async () => {
    await renderProfile()
    const buttons = await admin().findAllByRole("button", { name: "View" })
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.get).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ data: { ...me, id: "1", fullName: "Second account" } })
    fireEvent.click(buttons[0])
    fireEvent.click(buttons[1])
    await admin().findByText("Second account")
    await act(async () => pending.resolve({ data: { ...me, id: "0", fullName: "First account" } }))
    expect(admin().getByText("Second account")).toBeInTheDocument()
    expect(admin().queryByText("First account")).toBeNull()
  })

  it.each(["stats", "users"])("retries the same Next after a failed %s read", async (failure) => {
    await renderProfile()
    await admin().findByText("Page 1 of 3")
    if (failure === "stats") readStats.mockRejectedValueOnce(new Error("offline"))
    else readUsers.mockRejectedValueOnce(new Error("offline"))
    click("Next")
    await waitFor(() => expect(toastTitles()).toContain("Couldn't load admin data"))
    expect(admin().getByText("Page 1 of 3")).toBeInTheDocument()
    click("Next")
    expect(await admin().findByText("Page 2 of 3")).toBeInTheDocument()
    expect(adminPages().map(([page]) => page)).toEqual(failure === "stats" ? [1, 2] : [1, 2, 2])
    expect(admin().getByText("Person 11 Morgan")).toBeInTheDocument()
  })

  it.each(["stats", "users"])("distinguishes an initial %s error from a successful empty result", async (failure) => {
    if (failure === "stats") readStats.mockRejectedValueOnce(new Error("offline"))
    else readUsers.mockRejectedValueOnce(new Error("offline"))
    await renderProfile()
    await waitFor(() => expect(toastTitles()).toContain("Couldn't load admin data"))
    expect(admin().queryByText("No users found")).toBeNull()
    expect(admin().getByText("Couldn't load admin data")).toBeInTheDocument()
    expect(admin().getByText(failure === "users" ? "Total users" : "Statistics unavailable")).toBeInTheDocument()
    readUsers.mockResolvedValueOnce({ ...userPage({ pageNumber: 1, pageSize: 10 }), items: [], totalCount: 0, totalPages: 0, hasNextPage: false })
    click("Refresh")
    expect(await admin().findByText("No users found")).toBeInTheDocument()
    expect(admin().queryByText("Couldn't load admin data")).toBeNull()
    expect(adminPages().at(-1)).toEqual([1, undefined])
  })

  it("keeps the confirmed filters and page on failed Apply, Refresh and Previous", async () => {
    await renderProfile()
    await admin().findByText("Page 1 of 3")
    click("Next")
    await admin().findByText("Page 2 of 3")
    search("New")
    readUsers.mockRejectedValueOnce(new Error("offline"))
    click("Apply filters")
    await waitFor(() => expect(toastTitles()).toContain("Couldn't load admin data"))
    click("Refresh")
    await waitFor(() => expect(adminPages().slice(-2)).toEqual([[1, "New"], [2, undefined]]))
    await admin().findByText("Page 2 of 3")
    readUsers.mockRejectedValueOnce(new Error("offline"))
    click("Previous")
    await admin().findByText("Page 2 of 3")
    click("Previous")
    await admin().findByText("Page 1 of 3")
    expect(adminPages().slice(-2)).toEqual([[1, undefined], [1, undefined]])
  })

  it("ignores an obsolete statistics error while Apply is still loading", async () => {
    await renderProfile()
    await admin().findByText("Page 1 of 3")
    const old = Promise.withResolvers<typeof stats>()
    const current = Promise.withResolvers<typeof stats>()
    readStats.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    click("Next")
    search("New")
    click("Apply filters")
    await act(async () => old.reject(new Error("offline")))
    expect(admin().getByRole("button", { name: "Refresh" })).toBeDisabled()
    expect(toastTitles()).not.toContain("Couldn't load admin data")
    await act(async () => current.resolve(stats))
    expect(admin().getByText("New Morgan")).toBeInTheDocument()
    expect(adminPages()).toEqual([[1, undefined], [1, "New"]])
  })

  it("applies Enter during a page turn and ignores the earlier result", async () => {
    await renderProfile()
    await admin().findByText("Page 1 of 3")
    const old = Promise.withResolvers<ReturnType<typeof userPage>>()
    readUsers.mockReturnValueOnce(old.promise)
    click("Next")
    await waitFor(() => expect(readUsers).toHaveBeenCalledTimes(2))
    fireEvent.keyDown(search("New"), { key: "Enter" })
    await waitFor(() => expect(adminPages().at(-1)).toEqual([1, "New"]))
    await admin().findByText("New Morgan")
    await act(async () => old.resolve(userPage({ pageNumber: 2, pageSize: 10 })))
    expect(admin().getByText("Page 1 of 1")).toBeInTheDocument()
    expect(admin().queryByText("Person 11 Morgan")).toBeNull()
  })
})

describe("Profile draft and photo", () => {
  const original = "/avatars/11111111111111111111111111111111/aaaaaaaaaaaaaaaa/128.webp"
  const replacement = original.replace("aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb")
  const identity = () => within(screen.getByRole("region", { name: "Profile" }))
  const button = (name: string) => identity().getByRole("button", { name })
  const edit = (name: string) => fireEvent.change(screen.getByLabelText("First name"), { target: { value: name } })
  const drop = () => fireEvent.drop(screen.getByText("Click or drag a photo to upload"), {
    dataTransfer: { files: [new File(["photo"], "new.png", { type: "image/png" })] },
  })
  beforeEach(() => { profile = { ...me, profilePictureUrl: original } })

  it.each(["Riley", ""])("removes only the photo with draft %j and fresh server names", async (draft) => {
    await renderProfile()
    edit(draft)
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Taylor" } })
    profile = { ...profile, firstName: "Avery", lastName: "Reed" }
    vi.mocked(api.put).mockResolvedValueOnce({ data: { ...profile, profilePictureUrl: null } })
    fireEvent.click(button("Remove"))
    await waitFor(() => expect(toastTitles()).toContain("Avatar removed"))
    expect(api.put).toHaveBeenCalledExactlyOnceWith(meUrl, {
      firstName: "Avery", lastName: "Reed", profilePictureUrl: null,
      expectedProfile: { firstName: "Avery", lastName: "Reed", profilePictureUrl: original },
    })
    expect(screen.getByLabelText("First name")).toHaveValue(draft)
    expect(screen.getByLabelText("Last name")).toHaveValue("Taylor")
    expect(useAuthStore.getState().user).toMatchObject({ firstName: "Avery", lastName: "Reed" })
    expect(identity().queryByRole("button", { name: "Remove" })).toBeNull()
  })

  it("keeps edits through upload and saves the published URL without a follow-up form reset", async () => {
    const pending = Promise.withResolvers<{ data: UserDto }>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    await renderProfile()
    edit("Before")
    drop()
    edit("Riley")
    profile = { ...me, profilePictureUrl: replacement }
    await act(async () => pending.resolve({ data: profile }))
    expect(screen.getByLabelText("First name")).toHaveValue("Riley")
    expect(identity().getByRole("img", { name: "Profile" })).toHaveAttribute("src", expect.stringContaining(replacement))
    expect(vi.mocked(api.get).mock.calls.filter(([url]) => url === meUrl)).toHaveLength(1)
    vi.mocked(api.put).mockResolvedValueOnce({ data: { ...profile, firstName: "Riley" } })
    fireEvent.click(button("Save changes"))
    await waitFor(() => expect(api.put).toHaveBeenCalledExactlyOnceWith(meUrl, {
      firstName: "Riley", lastName: me.lastName, profilePictureUrl: replacement,
      expectedProfile: { firstName: "Alex", lastName: me.lastName, profilePictureUrl: replacement },
    }))
  })

  it.each(["upload", "remove", "save"])("serializes all profile actions during %s", async (action) => {
    const pending = Promise.withResolvers<{ data: UserDto }>()
    await renderProfile()
    if (action === "upload") {
      vi.mocked(api.post).mockReturnValueOnce(pending.promise)
      drop()
    } else {
      vi.mocked(api.put).mockReturnValueOnce(pending.promise)
      fireEvent.click(button(action === "save" ? "Save changes" : "Remove"))
      await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    }
    expect(button("Save changes")).toBeDisabled()
    expect(button("Remove")).toBeDisabled()
    expect(button("Refresh")).toBeDisabled()
    for (const picker of screen.getAllByLabelText("Upload profile photo")) expect(picker).toBeDisabled()
    drop()
    expect(api.post).toHaveBeenCalledTimes(action === "upload" ? 1 : 0)
    await act(async () => pending.reject(new Error("offline")))
    expect(button("Save changes")).toBeEnabled()
    expect(button("Remove")).toBeEnabled()
    expect(button("Refresh")).toBeEnabled()
  })

  it.each(["Remove", "Save changes"])("refreshes a conflict during %s without losing the draft or repeating the write", async action => {
    await renderProfile()
    edit("Riley")
    vi.mocked(api.put).mockImplementationOnce(async () => {
      profile = { ...profile, lastName: "Reed", profilePictureUrl: replacement }
      throw { response: { status: 409, data: { code: "PROFILE_CHANGED" } } }
    })
    fireEvent.click(button(action))
    await waitFor(() => expect(toastTitles()).toContain("Profile changed"))
    expect(api.put).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText("First name")).toHaveValue("Riley")
    await waitFor(() => expect(screen.getByLabelText("Last name")).toHaveValue("Reed"))
    expect(useAuthStore.getState().user?.profilePictureUrl).toBe(replacement)
    expect(toastTitles()).not.toContain("Avatar removed")
    expect(toastTitles()).not.toContain("Profile updated")
  })

  it("preserves a newer server photo and edits typed during a pending name save", async () => {
    await renderProfile()
    edit("Riley")
    profile = { ...profile, profilePictureUrl: replacement }
    const pending = Promise.withResolvers<{ data: UserDto }>()
    vi.mocked(api.put).mockReturnValueOnce(pending.promise)
    fireEvent.click(button("Save changes"))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    edit("In progress")
    await act(async () => pending.resolve({ data: { ...profile, firstName: "Riley" } }))
    expect(api.put).toHaveBeenCalledWith(meUrl, {
      firstName: "Riley", lastName: "Morgan", profilePictureUrl: replacement,
      expectedProfile: { firstName: "Alex", lastName: "Morgan", profilePictureUrl: replacement },
    })
    expect(screen.getByLabelText("First name")).toHaveValue("In progress")
    expect(useAuthStore.getState().user?.profilePictureUrl).toBe(replacement)
  })

  it("keeps the edited field when refreshing the other name and photo", async () => {
    await renderProfile()
    edit("Draft")
    const pending = Promise.withResolvers<{ data: UserDto }>()
    vi.mocked(api.get).mockReturnValueOnce(pending.promise)
    fireEvent.click(button("Refresh"))
    await act(async () => pending.resolve({ data: { ...profile, lastName: "Reed", profilePictureUrl: replacement } }))
    expect(screen.getByLabelText("First name")).toHaveValue("Draft")
    expect(screen.getByLabelText("Last name")).toHaveValue("Reed")
    expect(identity().getByRole("img", { name: "Profile" })).toHaveAttribute("src", expect.stringContaining(replacement))
  })

  it("stops a removal if the session changed during the profile read", async () => {
    await renderProfile()
    const pending = Promise.withResolvers<{ data: UserDto }>()
    vi.mocked(api.get).mockReturnValueOnce(pending.promise)
    fireEvent.click(button("Remove"))
    expect(button("Save changes")).toBeDisabled()
    act(() => useAuthStore.getState().setAuth({ userId: "next", accessToken: "new" }))
    await act(async () => pending.resolve({ data: profile }))
    expect(api.put).not.toHaveBeenCalled()
    expect(toastTitles()).not.toContain("Avatar removed")
  })

  it("does not remove an unseen replacement or write after a failed profile read", async () => {
    await renderProfile()
    edit("Draft")
    vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"))
    fireEvent.click(button("Remove"))
    await waitFor(() => expect(toastTitles()).toContain("Couldn't remove avatar"))
    expect(api.put).not.toHaveBeenCalled()
    profile = { ...profile, profilePictureUrl: replacement }
    fireEvent.click(button("Remove"))
    await waitFor(() => expect(identity().getByRole("img", { name: "Profile" })).toHaveAttribute("src", expect.stringContaining(replacement)))
    expect(api.put).not.toHaveBeenCalled()
    expect(screen.getByLabelText("First name")).toHaveValue("Draft")
  })
})

describe("Two-factor recovery", () => {
  const securityUrl = meUrl + "/security"
  const setup = { data: { secret: "TEST-SETUP-ONLY", qrCodeUrl: "data:image/png;base64,AA==" } }
  const codes = Array.from({ length: 10 }, (_, i) => `FAKE${i}-TEST${i}`)
  const confirmed = { data: { message: "Enabled", recoveryCodes: codes } }
  const failure = (code: string) => ({ response: { status: 400, data: { code } } })
  const field = "Six-digit verification code"
  const ack = "I saved my codes"
  const enable = "Enable two-factor"
  const security = () => within(screen.getByRole("region", { name: "Security" }))
  const button = (name: string) => security().getByRole("button", { name })
  const click = (name: string) => fireEvent.click(button(name))
  const enter = (value: string) => fireEvent.change(screen.getByLabelText(field), { target: { value } })
  const switchSession = (userId = "next") => act(() => useAuthStore.getState().setAuth({ userId, accessToken: "test" }))
  const reads = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === securityUrl).length
  async function begin() {
    vi.mocked(api.post).mockResolvedValueOnce(setup)
    await renderProfile()
    click(enable)
    await screen.findByLabelText(field)
    expect(toastTitles()).toContain("2FA setup generated")
    enter("123456")
  }

  it("returns to the setup button on Escape and Cancel without confirming or keeping the code", async () => {
    await begin()
    const input = screen.getByLabelText(field)
    input.focus()
    fireEvent.keyDown(input, { key: "Escape", isComposing: true })
    expect(input).toHaveValue("123456")
    fireEvent.keyDown(input, { key: "Escape" })
    expect(button(enable)).toHaveFocus()
    expect(screen.queryByText(setup.data.secret)).toBeNull()
    vi.mocked(api.post).mockResolvedValueOnce(setup)
    click(enable)
    expect(await screen.findByLabelText(field)).toHaveValue("")
    button("Cancel").focus()
    click("Cancel")
    expect(button(enable)).toHaveFocus()
    expect(api.post).toHaveBeenCalledTimes(2)
  })

  it("shows all ten codes once, keeps them through refresh and clears them on acknowledgement", async () => {
    await begin()
    twoFactorEnabled = true
    vi.mocked(api.post).mockResolvedValueOnce(confirmed)
    click(enable)
    await waitFor(() => expect(toastTitles()).toContain("2FA enabled"))
    expect(api.post).toHaveBeenLastCalledWith(meUrl + "/2fa/confirm", { code: "123456" })
    const list = security().getByRole("list", { name: "Recovery codes" })
    expect(within(list).getAllByRole("listitem").map((row) => row.textContent)).toEqual(codes)
    expect(screen.queryByText(setup.data.secret)).toBeNull()
    expect(screen.queryByLabelText(field)).toBeNull()
    expect(security().queryByRole("button", { name: "Disable" })).toBeNull()
    const stores = JSON.stringify([useAuthStore.getState(), useToastStore.getState(), localStorage, sessionStorage])
    expect(codes.some((item) => stores.includes(item))).toBe(false)
    click("Refresh")
    await waitFor(() => expect(button("Refresh")).toBeEnabled())
    expect(list).toBeInTheDocument()
    click(ack)
    expect(screen.queryByText(codes[0])).toBeNull()
    expect(button("Disable")).toBeInTheDocument()
    click("Refresh")
    await waitFor(() => expect(button("Refresh")).toBeEnabled())
    expect(screen.queryByText(codes[0])).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(2)
  })

  it("keeps codes when a stale security read completes after confirmation", async () => {
    await begin()
    const old = Promise.withResolvers<{ data: { twoFactorEnabled: boolean } }>()
    vi.mocked(api.get).mockReturnValueOnce(old.promise)
    click("Refresh")
    twoFactorEnabled = true
    vi.mocked(api.post).mockResolvedValueOnce(confirmed)
    click(enable)
    await waitFor(() => expect(reads()).toBe(3))
    await act(async () => old.resolve({ data: { twoFactorEnabled: false } }))
    expect(screen.getByText(codes[9])).toBeInTheDocument()
    click(ack)
    expect(button("Disable")).toBeInTheDocument()
  })

  it("shows codes and the confirmed status immediately while the security check is pending", async () => {
    await begin()
    const pending = Promise.withResolvers<{ data: { twoFactorEnabled: boolean } }>()
    vi.mocked(api.get).mockReturnValueOnce(pending.promise)
    vi.mocked(api.post).mockResolvedValueOnce(confirmed)
    click(enable)
    await screen.findByText(codes[0])
    expect(screen.getByRole("heading", { name: "Save your recovery codes" })).toHaveFocus()
    expect(screen.queryByText("2FA off")).toBeNull()
    click(ack)
    const controls = security().getByRole("group", { name: "Two-factor authentication" })
    expect(controls).toHaveFocus()
    await act(async () => pending.resolve({ data: { twoFactorEnabled: true } }))
    expect(controls).toHaveFocus()
    expect(screen.queryByText(codes[0])).toBeNull()
    expect(button("Disable")).toBeDisabled()
  })

  it("keeps keyboard focus on the acknowledgement during a background security refresh", async () => {
    await begin()
    const pending = Promise.withResolvers<{ data: { twoFactorEnabled: boolean } }>()
    vi.mocked(api.get).mockReturnValueOnce(pending.promise)
    vi.mocked(api.post).mockResolvedValueOnce(confirmed)
    click(enable)
    await screen.findByText(codes[0])
    const acknowledge = button(ack)
    acknowledge.focus()
    await act(async () => pending.resolve({ data: { twoFactorEnabled: true } }))
    expect(acknowledge).toHaveFocus()
    expect(screen.getByText(codes[9])).toBeVisible()
  })

  it("does not restore an obsolete setup or password after external status changes", async () => {
    await begin()
    twoFactorEnabled = true
    click("Refresh")
    const password = "Your password, to turn off two-factor"
    fireEvent.change(await screen.findByLabelText(password), { target: { value: "test-only" } })
    twoFactorEnabled = false
    click("Refresh")
    await waitFor(() => expect(button("Refresh")).toBeEnabled())
    expect(screen.queryByLabelText(field)).toBeNull()
    expect(screen.queryByText(setup.data.secret)).toBeNull()
    twoFactorEnabled = true
    click("Refresh")
    expect(await screen.findByLabelText(password)).toHaveValue("")
  })

  it("waits for a known status before offering setup and drops a late start on login", async () => {
    const get = vi.mocked(api.get).getMockImplementation()!
    let offline = true
    vi.mocked(api.get).mockImplementation((url, config) => {
      if (url === securityUrl && offline) return Promise.reject(new Error("offline"))
      return get(url, config)
    })
    await renderProfile()
    expect(security().queryByRole("button", { name: enable })).toBeNull()
    offline = false
    click("Check status")
    const pending = Promise.withResolvers<typeof setup>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    fireEvent.click(await security().findByRole("button", { name: enable }))
    switchSession()
    await act(async () => pending.resolve(setup))
    expect(screen.queryByText(setup.data.secret)).toBeNull()
    expect(toastTitles()).not.toContain("2FA setup generated")
  })

  it("clears the verification field on Cancel and lets a failed start be retried", async () => {
    await begin()
    click("Cancel")
    vi.mocked(api.post).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(setup)
    click(enable)
    await waitFor(() => expect(toastTitles()).toContain("Couldn't start 2FA"))
    click(enable)
    expect(await screen.findByLabelText(field)).toHaveValue("")
    expect(button(enable)).toBeDisabled()
  })

  it.each(["mismatch", "offline"])("retains the codes on a subsequent security %s and offers a status check", async (kind) => {
    await begin()
    if (kind === "offline") vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"))
    vi.mocked(api.post).mockResolvedValueOnce(confirmed)
    click(enable)
    await waitFor(() => expect(reads()).toBe(2))
    expect(screen.getByText(codes[0])).toBeInTheDocument()
    expect(screen.getByText("Check your two-factor status")).toBeInTheDocument()
    twoFactorEnabled = true
    click("Check status")
    await waitFor(() => expect(screen.queryByText("Check your two-factor status")).toBeNull())
    expect(screen.getByText(codes[9])).toBeInTheDocument()
    click(ack)
    expect(button("Disable")).toBeInTheDocument()
  })

  it.each(["next", me.id])("clears displayed codes on a fresh login for %s", async (id) => {
    await begin()
    twoFactorEnabled = true
    vi.mocked(api.post).mockResolvedValueOnce(confirmed)
    click(enable)
    await screen.findByText(codes[0])
    switchSession(id)
    expect(screen.queryByText(codes[0])).toBeNull()
    switchSession(me.id)
    expect(screen.queryByText(codes[0])).toBeNull()
    await settleProfileReads()
    expect(screen.queryByText(codes[0])).toBeNull()
  })

  it("ignores a late confirmation from the previous session", async () => {
    await begin()
    const pending = Promise.withResolvers<typeof confirmed>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    click(enable)
    switchSession()
    expect(screen.queryByText(setup.data.secret)).toBeNull()
    const before = reads()
    await act(async () => pending.resolve(confirmed))
    expect(reads()).toBe(before)
    expect(screen.queryByText(codes[0])).toBeNull()
    expect(toastTitles()).not.toContain("2FA enabled")
  })

  it.each([
    ["missing", undefined], ["short", codes.slice(1)], ["extra", [...codes, codes[0]]],
    ["invalid", [...codes.slice(1), "lower-case!"]], ["type", [...codes.slice(1), 123]],
    ["duplicate", [...codes.slice(1), codes[1]]],
  ])("rejects a code set (%s) without exposing partial data or claiming delivery", async (_, recoveryCodes) => {
    await begin()
    twoFactorEnabled = true
    vi.mocked(api.post).mockResolvedValueOnce({ data: { message: "Enabled", recoveryCodes } })
    click(enable)
    await waitFor(() => expect(reads()).toBe(2))
    expect(screen.getByText("Recovery codes unavailable")).toBeInTheDocument()
    expect(screen.queryByText(codes[1])).toBeNull()
    expect(screen.queryByLabelText(field)).toBeNull()
    expect(toastTitles()).not.toContain("2FA enabled")
    expect(button("Disable")).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledTimes(2)
  })

  it.each([
    ["2FA_SETUP_CHANGED", "Two-factor setup changed"],
    ["2FA_NOT_SETUP", "Two-factor setup expired"],
    ["2FA_ALREADY_ENABLED", "Two-factor is already enabled"],
  ])("discards obsolete setup on %s and refreshes the account", async (code, title) => {
    await begin()
    twoFactorEnabled = code === "2FA_ALREADY_ENABLED"
    vi.mocked(api.post).mockRejectedValueOnce(failure(code))
    click(enable)
    await waitFor(() => expect(toastTitles()).toContain(title))
    expect(reads()).toBe(2)
    expect(screen.queryByText(setup.data.secret)).toBeNull()
    expect(screen.queryByLabelText(field)).toBeNull()
    expect(button(twoFactorEnabled ? "Disable" : enable)).toBeInTheDocument()
  })

  it("only labels INVALID_2FA_CODE as invalid and permits a corrected code", async () => {
    await begin()
    enter("12345")
    expect(button(enable)).toBeDisabled()
    enter("000000")
    vi.mocked(api.post).mockRejectedValueOnce(failure("INVALID_2FA_CODE"))
    click(enable)
    await waitFor(() => expect(toastTitles()).toContain("Invalid 2FA code"))
    expect(screen.getByLabelText(field)).toHaveValue("")
    expect(screen.getByText(setup.data.secret)).toBeInTheDocument()
    twoFactorEnabled = true
    vi.mocked(api.post).mockResolvedValueOnce(confirmed)
    enter("123456")
    click(enable)
    await screen.findByText(codes[0])
  })

  it.each([true, false])("checks an ambiguous failure before retrying (enabled %s)", async (enabled) => {
    await begin()
    const pending = Promise.withResolvers<{ data: { twoFactorEnabled: boolean } }>()
    vi.mocked(api.get).mockReturnValueOnce(pending.promise)
    vi.mocked(api.post).mockRejectedValueOnce(enabled ? new Error("offline") : failure("CONFIRM_2FA_ERROR"))
    click(enable)
    await waitFor(() => expect(reads()).toBe(2))
    expect(toastTitles()).not.toContain("Invalid 2FA code")
    expect(security().queryByRole("button", { name: enable })).toBeNull()
    await act(async () => pending.resolve({ data: { twoFactorEnabled: enabled } }))
    if (enabled) {
      expect(screen.getByText("Recovery codes unavailable")).toBeInTheDocument()
      expect(screen.queryByLabelText(field)).toBeNull()
    } else {
      expect(screen.getByLabelText(field)).toHaveValue("")
      expect(screen.getByText(setup.data.secret)).toBeInTheDocument()
    }
    expect(api.post).toHaveBeenCalledTimes(2)
  })

  it("locks start and confirmation, including Cancel, while their requests are pending", async () => {
    const start = Promise.withResolvers<typeof setup>()
    const confirm = Promise.withResolvers<typeof confirmed>()
    vi.mocked(api.post).mockReturnValueOnce(start.promise).mockReturnValueOnce(confirm.promise)
    await renderProfile()
    click(enable)
    click(enable)
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(button(enable)).toBeDisabled()
    await act(async () => start.resolve(setup))
    const input = screen.getByLabelText(field)
    enter("12345")
    fireEvent.keyDown(input, { key: "Enter" })
    enter("123456")
    fireEvent.keyDown(input, { key: "Enter", isComposing: true })
    fireEvent.keyDown(input, { key: "Enter", repeat: true })
    expect(api.post).toHaveBeenCalledOnce()
    fireEvent.keyDown(input, { key: "Enter" })
    expect(api.post).toHaveBeenLastCalledWith(meUrl + "/2fa/confirm", { code: "123456" })
    fireEvent.keyDown(input, { key: "Escape" })
    click(enable)
    expect(button("Cancel")).toBeDisabled()
    expect(screen.getByLabelText(field)).toBeDisabled()
    expect(api.post).toHaveBeenCalledTimes(2)
    twoFactorEnabled = true
    await act(async () => confirm.resolve(confirmed))
    expect(screen.getByText(codes[0])).toBeInTheDocument()
  })

  it("locks Disable and ignores a late completion after account change", async () => {
    twoFactorEnabled = true
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    await renderProfile()
    fireEvent.change(screen.getByLabelText("Your password, to turn off two-factor"), { target: { value: "test-only" } })
    click("Disable")
    click("Disable")
    expect(button("Disable")).toBeDisabled()
    expect(api.post).toHaveBeenCalledOnce()
    switchSession()
    await act(async () => pending.resolve({ data: {} }))
    expect(toastTitles()).not.toContain("2FA disabled")
  })
})

describe("Profile account actions", () => {
  it("keeps the photo on a refused removal and restores initials after a successful retry", async () => {
    const user = userEvent.setup()
    profile = { ...me, profilePictureUrl: "/avatars/alex.png" }
    vi.mocked(api.put).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      data: { ...me, profilePictureUrl: null },
    })
    await renderProfile()
    const identity = within(screen.getByRole("region", { name: "Profile" }))
    const remove = identity.getByRole("button", { name: "Remove" })
    await user.click(remove)
    await waitFor(() => expect(toastTitles()).toContain("Couldn't remove avatar"))
    expect(identity.getByRole("img", { name: "Profile" })).toHaveAttribute("src", expect.stringContaining("/avatars/alex.png"))

    await user.click(remove)
    expect(api.put).toHaveBeenLastCalledWith("/auth/api/v1/users/me", {
      firstName: "Alex", lastName: "Morgan", profilePictureUrl: null,
      expectedProfile: { firstName: "Alex", lastName: "Morgan", profilePictureUrl: "/avatars/alex.png" },
    })
    expect(await identity.findByText("AM")).toBeInTheDocument()
    expect(identity.queryByRole("img", { name: "Profile" })).toBeNull()
    expect(identity.queryByRole("button", { name: "Remove" })).toBeNull()
    expect(toastTitles()).toContain("Avatar removed")
  })

  it("places Friends second and clears only through the newest event seen at confirmation", async () => {
    const user = userEvent.setup()
    const event: LoginHistoryPagedDto = {
      id: "latest", loginAt: "2026-10-25T10:00:00Z", isSuccessful: true, ipAddress: "192.0.2.1",
      browser: "Firefox", device: "Laptop", location: "Kazan", userAgent: "Desktop",
    }
    events = Array.from({ length: 11 }, (_, i) => ({ ...event, id: String(i) }))
    await renderProfile()
    const region = screen.getByRole("region", { name: "History" })
    const history = within(region)
    await history.findByText("Page 1 of 2 · 11 events")
    const friends = screen.getByRole("region", { name: "Friends" })
    expect(friends.compareDocumentPosition(screen.getByRole("region", { name: "Security" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    await user.click(history.getByRole("button", { name: "Next" }))
    await history.findByText("Page 2 of 2 · 11 events")
    const clear = () => user.click(history.getByRole("button", { name: "Clear history" }))
    await clear()
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }))
    expect(api.post).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const confirm = async () => {
      await clear()
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Clear history" }))
    }
    vi.mocked(api.post).mockRejectedValueOnce(new Error("offline"))
    await confirm()
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
    expect(history.getByText("Page 2 of 2 · 11 events")).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    events = [{ ...event, id: "new", device: "New device" }]
    await confirm()
    expect(api.post).toHaveBeenLastCalledWith(historyUrl + "/clear", { throughEventId: "0" })
    await history.findByText("Firefox · New device · Kazan · 192.0.2.1")
    expect(historyPages().at(-1)).toBe(1)
  })

  it("keeps sign-in results on the right page and refreshes the selected page", async () => {
    const user = userEvent.setup()
    const success: LoginHistoryPagedDto = {
      id: "latest", loginAt: "2026-10-25T10:00:00Z", isSuccessful: true, ipAddress: "192.0.2.1",
      browser: "Firefox", device: "Laptop", location: "Kazan", userAgent: "Desktop",
    }
    const failed = {
      ...success, id: "older", loginAt: "2026-10-24T10:00:00Z", isSuccessful: false, failureReason: "Invalid code",
      browser: "", device: "", location: "", userAgent: "Mobile client", ipAddress: "192.0.2.2",
    }
    events = [...Array.from({ length: 10 }, (_, i) => ({ ...success, id: String(i) })), failed]
    await renderProfile()
    const history = within(screen.getByRole("region", { name: "History" }))
    await history.findByText("Page 1 of 2 · 11 events")
    expect(history.getAllByText("Success")).toHaveLength(10)
    expect(history.queryByText("Failed")).toBeNull()
    expect(history.getByRole("button", { name: "Previous" })).toBeDisabled()

    await user.click(history.getByRole("button", { name: "Next" }))
    expect(await history.findByText("Page 2 of 2 · 11 events")).toBeInTheDocument()
    expect(history.getByText("Mobile client · Unknown · 192.0.2.2")).toBeInTheDocument()
    expect(history.getByText("Failed")).toBeInTheDocument()
    expect(history.getByText("Reason: Invalid code")).toBeInTheDocument()
    expect(history.getByRole("button", { name: "Next" })).toBeDisabled()

    events.push({ ...success, id: "oldest", device: "Tablet", loginAt: "2026-10-23T09:00:00Z" })
    await user.click(history.getByRole("button", { name: "Refresh" }))
    expect(await history.findByText("Firefox · Tablet · Kazan · 192.0.2.1")).toBeInTheDocument()
    expect(history.getByText("Page 2 of 2 · 12 events")).toBeInTheDocument()
    await user.click(history.getByRole("button", { name: "Previous" }))
    await history.findByText("Page 1 of 2 · 12 events")
    expect(history.queryByText("Reason: Invalid code")).toBeNull()
  })

  it.each([
    { direction: "Next", retry: "Next", start: 1, target: 2 },
    { direction: "Previous", retry: "Previous", start: 2, target: 1 },
    { direction: "Next", retry: "Refresh", start: 1, target: 1 },
    { direction: "Previous", retry: "Refresh", start: 2, target: 2 },
  ])("keeps the confirmed history page after a failed $direction and retries with $retry", async ({
    direction, retry, start, target,
  }) => {
    const user = userEvent.setup()
    events = Array.from({ length: 11 }, (_, i) => ({
      id: String(i), loginAt: "2026-10-25T10:00:00Z", isSuccessful: true, ipAddress: "192.0.2.1",
      browser: "Firefox", device: "Laptop", location: "Kazan", userAgent: "Desktop",
    }))
    await renderProfile()
    const history = within(screen.getByRole("region", { name: "History" }))
    const page = (n: number) => `Page ${n} of 2 · 11 events`
    const click = (name: string) => user.click(history.getByRole("button", { name }))
    await history.findByText(page(1))
    if (start === 2) {
      await click("Next")
      await history.findByText(page(2))
    }

    vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"))
    await click(direction)
    await waitFor(() => expect(toastTitles()).toContain("Couldn't load history"))
    expect(await history.findByText(page(start))).toBeInTheDocument()
    expect(history.getAllByText("Success")).toHaveLength(start === 1 ? 10 : 1)
    await click(retry)
    expect(historyPages().slice(-2)).toEqual([start === 1 ? 2 : 1, target])
    expect(await history.findByText(page(target))).toBeInTheDocument()
    expect(history.getAllByText("Success")).toHaveLength(target === 1 ? 10 : 1)
  })

  it("discards an avatar upload that completes after the session changes", async () => {
    const user = userEvent.setup()
    const pending = Promise.withResolvers<{ data: UserDto }>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    await renderProfile()
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    await user.upload(input, new File(["photo"], "avatar.png", { type: "image/png" }))
    expect(api.post).toHaveBeenCalledWith("/auth/api/v1/users/me/avatar", expect.any(FormData), expect.anything())
    act(() => useAuthStore.getState().setAuth({ userId: "next", accessToken: "new" }))
    await act(async () => pending.resolve({ data: { ...me, profilePictureUrl: "/stale.png" } }))
    expect(useAuthStore.getState().user?.profilePictureUrl).toBeUndefined()
    expect(toastTitles()).not.toContain("Avatar updated")
  })

  it.each([true, false])("keeps the saved address if mail and profile reload fail, initial profile loaded: %s", async loaded => {
    profile = { ...me, isEmailVerified: true }
    if (loaded) await renderProfile()
    else {
      vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"))
      await act(async () => { render(<ProfilePage />) })
      expect(screen.getByText("Verification status unavailable")).toBeInTheDocument()
    }
    vi.mocked(api.post).mockResolvedValueOnce({ data: { notificationFailed: true } })
    vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"))
    const email = screen.getByLabelText("New email")
    const form = within(email.closest("form")!)
    fireEvent.change(email, { target: { value: "after@example.com" } })
    fireEvent.change(form.getByLabelText("Password"), { target: { value: "Old1!password" } })
    fireEvent.click(form.getByRole("button", { name: "Change email" }))
    expect(await form.findByText("after@example.com")).toBeVisible()
    expect(useAuthStore.getState().user?.email).toBe("after@example.com")
    expect(useToastStore.getState().toasts).toContainEqual(expect.objectContaining({
      type: "warning", title: "Email changed", description: expect.stringContaining("Send link again"),
    }))
    fireEvent.click(form.getByRole("button", { name: "Send link again" }))
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith("/auth/api/v1/users/me/verify-email", {}))
  })

  it("does not end a newer login when the previous password change returns late", async () => {
    await renderProfile()
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    const password = screen.getByLabelText("New password")
    const form = within(password.closest("form")!)
    fireEvent.change(form.getByLabelText("Current password"), { target: { value: "Old1!password" } })
    fireEvent.change(password, { target: { value: "Correct1!horse" } })
    fireEvent.change(form.getByLabelText("Confirm new password"), { target: { value: "Correct1!horse" } })
    fireEvent.click(form.getByRole("button", { name: "Change password" }))
    expect(api.post).toHaveBeenCalledOnce()
    act(() => {
      useAuthStore.getState().clearAuth(true)
      useAuthStore.setState({ isAuthenticated: true, user: { userId: "new", email: "new@example.com", firstName: "New", lastName: "User" } })
    })
    await act(async () => pending.resolve({ data: { notificationFailed: true } }))
    expect(router.replace).not.toHaveBeenCalledWith("/auth/login")
    expect(toastTitles()).not.toContain("Password changed")
    expect(useAuthStore.getState().user?.userId).toBe("new")
  })

  it.each([false, true])("ends the revoked session after a password change (mail failed %s)", async notificationFailed => {
    await renderProfile()
    vi.mocked(api.post).mockResolvedValueOnce({ data: { notificationFailed } })
    const password = screen.getByLabelText("New password")
    const form = within(password.closest("form")!)
    fireEvent.change(form.getByLabelText("Current password"), { target: { value: "Old1!password" } })
    fireEvent.change(password, { target: { value: "Correct1!horse" } })
    fireEvent.change(form.getByLabelText("Confirm new password"), { target: { value: "Correct1!horse" } })
    fireEvent.click(form.getByRole("button", { name: "Change password" }))
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/auth/login"))
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(useToastStore.getState().toasts).toContainEqual(expect.objectContaining({
      type: notificationFailed ? "warning" : "success", title: "Password changed",
    }))
    expect(api.post).toHaveBeenCalledOnce()
  })

  it("reloads the address after a competing verification update", async () => {
    await renderProfile()
    profile = { ...me, isEmailVerified: true }
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409 } })
    fireEvent.click(await screen.findByRole("button", { name: "Send link again" }))
    await waitFor(() => expect(toastTitles()).toContain("Email verification changed"))
    expect(screen.queryByRole("button", { name: "Send link again" })).toBeNull()
    expect(api.post).toHaveBeenCalledOnce()
  })

  it("reflects verification in another tab without claiming that a new email was sent", async () => {
    await renderProfile()
    profile = { ...me, isEmailVerified: true }
    vi.mocked(api.post).mockResolvedValueOnce({ data: { alreadyVerified: true } })
    fireEvent.click(await screen.findByRole("button", { name: "Send link again" }))
    await waitFor(() => expect(toastTitles()).toContain("Email already verified"))
    expect(toastTitles()).not.toContain("Verification email sent")
    expect(screen.queryByRole("button", { name: "Send link again" })).toBeNull()
  })

  it("sends a verification email for an unverified address", async () => {
    const user = userEvent.setup()
    await renderProfile()

    await user.click(await screen.findByRole("button", { name: "Send link again" }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/auth/api/v1/users/me/verify-email", {}))
    expect(toastTitles()).toContain("Verification email sent")
  })

  it("turns two-factor off only with the password", async () => {
    const user = userEvent.setup()
    twoFactorEnabled = true
    await renderProfile()

    const password = await screen.findByLabelText("Your password, to turn off two-factor")
    await user.click(screen.getByRole("button", { name: "Disable" }))
    expect(api.post).not.toHaveBeenCalledWith("/auth/api/v1/users/me/2fa/disable", expect.anything())

    await user.type(password, "Correct1!horse")
    twoFactorEnabled = false
    await user.click(screen.getByRole("button", { name: "Disable" }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/auth/api/v1/users/me/2fa/disable", { password: "Correct1!horse" }))
    expect(toastTitles()).toContain("2FA disabled")
    expect(await screen.findByRole("button", { name: "Enable two-factor" })).toBeEnabled()
  })

  it.each([
    ["Sessions", "/auth/api/v1/users/me/sessions", "Couldn't load sessions", "No active sessions", "This device"],
    ["History", historyUrl, "Couldn't load history", "No login history", "No login history"],
  ])("keeps a failed first %s read distinct from an empty result until Refresh", async (name, path, failed, empty, loaded) => {
    const read = vi.mocked(api.get).getMockImplementation()!
    let attempts = 0
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === path && ++attempts === 1) throw new Error("offline")
      return read(url, config)
    })
    await renderProfile()
    const section = within(screen.getByRole("region", { name }))
    expect(await section.findByText(failed)).toBeInTheDocument()
    expect(section.queryByText(empty)).toBeNull()
    fireEvent.click(section.getByRole("button", { name: "Refresh" }))
    expect(await section.findByText(loaded)).toBeInTheDocument()
    expect(section.queryByText(failed)).toBeNull()
    expect(attempts).toBe(2)
  })

  it("keeps a draft on ordinary refresh but clears it on a fresh login for the same account", async () => {
    await renderProfile()
    const field = "Your password, to sign out everywhere"
    fireEvent.change(screen.getByLabelText(field), { target: { value: "private-draft" } })
    act(() => useAuthStore.getState().applyRefresh({ accessToken: "refreshed" }))
    expect(screen.getByLabelText(field)).toHaveValue("private-draft")
    act(() => useAuthStore.getState().setAuth({ userId: me.id, accessToken: "another-login" }))
    expect(screen.getByLabelText(field)).toHaveValue("")
    await settleProfileReads()
    expect(screen.getByLabelText(field)).toHaveValue("")
  })

  it("clears the previous device list and drafts on account switch and ignores a late refresh", async () => {
    await renderProfile()
    const section = within(screen.getByRole("region", { name: "Sessions" }))
    await section.findByText("Mobile Browser")
    const pending = Promise.withResolvers<{ data: SessionDto[] }>()
    const read = vi.mocked(api.get).getMockImplementation()!
    vi.mocked(api.get).mockReturnValueOnce(pending.promise).mockImplementation(async (url, config) => {
      if (url === "/auth/api/v1/users/me/sessions") return { data: [] }
      return read(url, config)
    })
    const password = "Your password, to sign out everywhere"
    fireEvent.change(screen.getByLabelText(password), { target: { value: "private-draft" } })
    fireEvent.click(section.getByRole("button", { name: "Refresh" }))
    profile = { ...me, id: "next", firstName: "Jo" }
    act(() => useAuthStore.getState().setAuth({ userId: "next", accessToken: "new" }))
    expect(screen.getByLabelText(password)).toHaveValue("")
    await act(async () => pending.resolve({ data: sessions }))
    await waitFor(() => expect(screen.getByLabelText("First name")).toHaveValue("Jo"))
    expect(await screen.findByText("No active sessions")).toBeInTheDocument()
    expect(screen.queryByText("Mobile Browser")).toBeNull()
  })

  it("revokes only the other session on the same IP and omits an empty browser field", async () => {
    const user = userEvent.setup()
    await renderProfile()

    const phone = (await screen.findByText("Mobile Browser")).closest("li")!
    await user.click(within(phone).getByRole("button", { name: "Revoke" }))

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/auth/api/v1/users/me/sessions/s-phone"))
    expect(toastTitles()).toContain("Session revoked")
    const here = screen.getByText(/Laptop · Firefox/).closest("li")!
    expect(within(here).getByText("This device")).toBeInTheDocument()
    expect(within(here).queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument()
  })

  it("drops a stale single-session result without refetching for the next user", async () => {
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.delete).mockReturnValueOnce(pending.promise)
    await renderProfile()
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }))
    expect(api.delete).toHaveBeenCalledOnce()
    profile = { ...me, id: "next", firstName: "Jo" }
    await act(async () => useAuthStore.getState().setAuth({ userId: "next", accessToken: "new" }))
    expect(screen.getByLabelText("First name")).toHaveValue("Jo")
    vi.mocked(api.get).mockClear()
    await act(async () => pending.resolve({ data: {} }))
    expect(api.get).not.toHaveBeenCalled()
    expect(toastTitles()).not.toContain("Session revoked")
  })

  it("signs out this device once after revoking every session without reading revoked data", async () => {
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    await renderProfile()
    expect(screen.getByText("This includes the device you're using now.")).toBeInTheDocument()
    const field = screen.getByLabelText("Your password, to sign out everywhere")
    const submit = screen.getByRole("button", { name: "Revoke all" })
    fireEvent.change(field, { target: { value: "Correct1!horse" } })
    fireEvent.click(submit)
    fireEvent.click(submit)
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(submit).toBeDisabled()
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    vi.mocked(api.get).mockClear()
    await act(async () => pending.resolve({ data: {} }))
    expect(api.get).not.toHaveBeenCalled()
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(router.replace).toHaveBeenCalledWith("/auth/login")
  })

  it.each(["revoke", "delete"])("ignores a late %s result after a new login", async action => {
    const pending = Promise.withResolvers<{ data: object }>()
    const request = action === "revoke" ? api.post : api.delete
    vi.mocked(request).mockReturnValueOnce(pending.promise)
    await renderProfile()
    const password = screen.getByLabelText(action === "revoke"
      ? "Your password, to sign out everywhere" : "Your password, to delete your account")
    fireEvent.change(password, { target: { value: "Correct1!horse" } })
    fireEvent.click(screen.getByRole("button", { name: action === "revoke" ? "Revoke all" : "Delete" }))
    expect(request).toHaveBeenCalledOnce()
    act(() => useAuthStore.getState().setAuth({ userId: "next", accessToken: "new" }))
    await act(async () => pending.resolve({ data: {} }))
    expect(useAuthStore.getState().user?.userId).toBe("next")
    expect(router.replace).not.toHaveBeenCalled()
    expect(router.push).not.toHaveBeenCalled()
    expect(toastTitles()).not.toContain("All sessions revoked")
    expect(toastTitles()).not.toContain("Account deleted")
  })

  it("keeps the session when revoking all sessions fails", async () => {
    const user = userEvent.setup()
    vi.mocked(api.post).mockImplementation(async (url) => {
      if (url.endsWith("/revoke-all")) throw new Error("Wrong password")
      return { data: {} }
    })
    await renderProfile()

    await user.type(screen.getByLabelText("Your password, to sign out everywhere"), "Wrong1!pass")
    await user.click(screen.getByRole("button", { name: "Revoke all" }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/auth/api/v1/users/me/sessions/revoke-all", { password: "Wrong1!pass" }))
    await waitFor(() => expect(toastTitles()).toContain("Couldn't revoke sessions"))
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(router.replace).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Revoke all" })).toBeEnabled()
  })

  it("deletes the account with the password, signs out and goes to sign-in", async () => {
    const user = userEvent.setup()
    await renderProfile()

    await user.click(screen.getByRole("button", { name: "Delete" }))
    expect(api.delete).not.toHaveBeenCalledWith("/auth/api/v1/users/me", expect.anything())

    await user.type(screen.getByLabelText("Your password, to delete your account"), "Correct1!horse")
    await user.click(screen.getByRole("button", { name: "Delete" }))

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/auth/api/v1/users/me", { data: { password: "Correct1!horse" } }))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/auth/login"))
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
  })

  it("keeps the account and says so when deletion fails", async () => {
    const user = userEvent.setup()
    vi.mocked(api.delete).mockRejectedValue(new Error("Wrong password"))
    await renderProfile()

    await user.type(screen.getByLabelText("Your password, to delete your account"), "Wrong1!pass")
    await user.click(screen.getByRole("button", { name: "Delete" }))

    await waitFor(() => expect(toastTitles()).toContain("Couldn't delete account"))
    expect(router.push).not.toHaveBeenCalled()
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
  })
})

describe("Profile friendship actions", () => {
  it("restores a direct friends link and transfers keyboard focus to the selected section", async () => {
    const previous = window.location.href
    try {
      window.history.replaceState(null, "", "/profile#friends")
      await renderProfile()
      expect(screen.getByRole("region", { name: "Friends" })).toHaveFocus()
      const nav = within(screen.getByRole("navigation", { name: "Profile sections" }))
      const profile = nav.getByRole("button", { name: /Profile/ })
      expect(profile).toHaveAttribute("aria-controls", "profile")
      fireEvent.click(profile)
      expect(screen.getByRole("region", { name: "Profile" })).toHaveFocus()
      expect(window.location.hash).toBe("#profile")
      fireEvent.click(screen.getByRole("button", { name: "Manage friends" }))
      const friends = screen.getByRole("region", { name: "Friends" })
      expect(friends).toHaveFocus()
      expect(window.location.hash).toBe("#friends")
      fireEvent.click(within(friends).getByRole("button", { name: "Back to profile sections" }))
      expect(nav.getByRole("button", { name: /Friends/ })).toHaveFocus()
      expect(window.location.hash).toBe("#friends")
    } finally {
      window.history.replaceState(null, "", previous)
    }
  })

  it("searches across pages only on demand and keeps the private search off the wire", async () => {
    invalidateFriends()
    connections = Array.from({ length: 11 }, (_, i) => ({
      ...friend, id: String(i), firstName: i === 10 ? "Zoë" : "Grace",
    }))
    await renderProfile()
    const region = within(screen.getByRole("region", { name: "Friends" }))
    await region.findByText("Page 1 of 2 · 11 friends")
    const search = region.getByRole("searchbox", { name: "Search friends and requests by name" })
    expect(screen.getByRole("link", { name: "Open chats" })).toHaveAttribute("href", "/chats")
    const reads = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === "/friendships")
    expect(reads()).toHaveLength(1)
    fireEvent.click(region.getByRole("button", { name: "Incoming 1" }))
    fireEvent.change(search, { target: { value: "  lovelace  ADA " } })
    expect(region.getByText("1 match")).toBeInTheDocument()
    expect(region.getByRole("button", { name: "Accept request from Ada Lovelace" })).toBeVisible()
    expect(reads()).toHaveLength(1)
    fireEvent.change(search, { target: { value: "zoe" } })
    expect(region.getByText("No matching contacts")).toBeVisible()
    fireEvent.click(region.getByRole("button", { name: "Friends 11" }))
    expect(await region.findByRole("link", { name: "Message Zoë Hopper" })).toHaveAttribute("href", "/chats?friendId=10")
    expect(reads()).toHaveLength(2)
    expect(reads()[1][1]?.params).toEqual({ pageNumber: 1, pageSize: 100 })
    expect(window.location.href).not.toContain("zoe")
    fireEvent.keyDown(search, { key: "Escape" })
    expect(search).toHaveValue("")
    expect(search).toHaveFocus()
    expect(region.getByText("Page 1 of 2 · 11 friends")).toBeVisible()
    expect(region.getByRole("button", { name: "Friends 11" })).toHaveAttribute("aria-pressed", "true")
    invalidateFriends()
  })

  it("resets the directory and discards late matches on a viewer change", async () => {
    invalidateFriends()
    const pending = Promise.withResolvers<{ data: object }>()
    const read = vi.mocked(api.get).getMockImplementation()!
    connections = Array.from({ length: 11 }, (_, index) => ({ ...friend, id: String(index) }))
    vi.mocked(api.get).mockImplementation(async (url, config) =>
      url === "/friendships" && (config?.params as { pageSize?: number } | undefined)?.pageSize === 100
        ? pending.promise : read(url, config))
    await renderProfile()
    await screen.findByText("Page 1 of 2 · 11 friends")
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "private" } })
    expect(screen.getByText("Searching all friends…")).toBeVisible()
    connections = []
    profile = { ...me, id: "another", firstName: "Jo" }
    act(() => useAuthStore.getState().setAuth({ userId: "another", accessToken: "new" }))
    await waitFor(() => expect(screen.getByLabelText("First name")).toHaveValue("Jo"))
    await act(async () => pending.resolve({ data: { items: [{ ...friend, firstName: "Private" }], hasNextPage: false } }))
    expect(screen.getByRole("searchbox")).toHaveValue("")
    expect(screen.queryByText("Private Hopper")).toBeNull()
    expect(await screen.findByText("No friends yet")).toBeVisible()
  })

  it("returns to the preceding page when the last connection on a page is removed", async () => {
    connections = Array.from({ length: 11 }, (_, i) => ({ ...friend, id: String(i), firstName: `Friend ${i}` }))
    vi.mocked(api.delete).mockImplementationOnce(async () => { connections.pop(); return { data: {} } })
    await renderProfile()
    const region = within(screen.getByRole("region", { name: "Friends" }))
    await region.findByText("Page 1 of 2 · 11 friends")
    fireEvent.click(region.getByRole("button", { name: "Next" }))
    fireEvent.click(await region.findByRole("button", { name: "Remove Friend 10 Hopper" }))
    expect(await region.findByText("Page 1 of 1 · 10 friends")).toBeVisible()
    expect(region.queryByText("No friends yet")).toBeNull()
  })

  it("keeps the block trigger focused and prevents a second decision until the request settles", async () => {
    const pending = Promise.withResolvers<{ data: null }>()
    vi.mocked(api.put).mockReturnValueOnce(pending.promise)
    await renderProfile()
    const block = await screen.findByRole("button", { name: "Block Grace Hopper" })
    block.focus()
    fireEvent.click(block)
    const confirm = await screen.findByRole("button", { name: "Block contact" })
    confirm.focus()
    fireEvent.click(confirm)
    expect(block).toHaveFocus()
    expect(block).toHaveAttribute("aria-busy", "true")
    fireEvent.click(block)
    expect(screen.queryByRole("button", { name: "Block contact" })).toBeNull()
    expect(screen.getByRole("button", { name: "Remove Grace Hopper" })).toBeDisabled()
    await act(async () => pending.reject(new Error("offline")))
    expect(screen.getByText(/Couldn’t confirm the change/)).toBeVisible()
    expect(block).toHaveFocus()
    expect(block).not.toHaveAttribute("aria-disabled", "true")
    expect(screen.getByRole("button", { name: "Remove Grace Hopper" })).toBeEnabled()
    expect(api.put).toHaveBeenCalledOnce()
  })

  it("requires confirmation before blocking a contact and allows an independent unblock", async () => {
    const read = vi.mocked(api.get).getMockImplementation()!
    const row = { userId: friend.id, displayName: "Grace Hopper", blockedAt: "2026-03-01T10:00:00Z" }
    let blocked = false
    vi.mocked(api.get).mockImplementation(async (url, config) =>
      url === "/friendships/blocks" ? { data: blocked ? [row] : [] } : read(url, config))
    vi.mocked(api.put).mockImplementationOnce(async () => { blocked = true; connections = []; return { data: null } })
    vi.mocked(api.delete).mockImplementationOnce(async () => { blocked = false; return { data: null } })
    await renderProfile()
    fireEvent.click(await screen.findByRole("button", { name: "Block Grace Hopper" }))
    expect(api.put).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole("button", { name: "Block contact" }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/friendships/blocks/user-grace"))
    const toggle = screen.getByRole("button", { name: "Blocked contacts" })
    fireEvent.click(toggle)
    expect(toggle).toHaveFocus()
    const unblock = await screen.findByRole("button", { name: "Unblock Grace Hopper" })
    unblock.focus()
    fireEvent.keyDown(unblock, { key: "Escape" })
    expect(toggle).toHaveFocus()
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(api.delete).not.toHaveBeenCalled()
    fireEvent.click(toggle)
    const reopened = await screen.findByRole("button", { name: "Unblock Grace Hopper" })
    reopened.focus()
    fireEvent.click(reopened)
    fireEvent.click(await screen.findByRole("button", { name: "Unblock contact" }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/friendships/blocks/user-grace"))
    expect(await screen.findByText("No blocked contacts")).toBeInTheDocument()
    expect(toggle).toHaveFocus()
    expect(api.post).not.toHaveBeenCalled()
  })

  it("distinguishes an unavailable friends list from an empty one and retries without a reload", async () => {
    const read = vi.mocked(api.get).getMockImplementation()!
    let offline = true
    vi.mocked(api.get).mockImplementation(async (url, config) => {
      if (url === "/friendships" && offline) throw new Error("offline")
      return read(url, config)
    })
    await renderProfile()
    await waitFor(() => expect(toastTitles()).toContain("Couldn't load friends"))
    expect(screen.queryAllByText(/^No (friends yet|incoming requests|outgoing requests)$/)).toHaveLength(0)
    offline = false
    fireEvent.click(screen.getByRole("button", { name: "Retry friends" }))
    expect(await screen.findByRole("button", { name: "Remove Grace Hopper" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Accept request from Ada Lovelace" })).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Retry friends" })).toBeNull()
  })

  it("retains a loaded list when the first request for invitations fails", async () => {
    readIncoming.mockRejectedValueOnce(new Error("offline"))
    await renderProfile()
    await waitFor(() => expect(toastTitles()).toContain("Couldn't load friends"))
    expect(screen.getByRole("button", { name: "Remove Grace Hopper" })).toBeVisible()
    expect(screen.queryByText("No incoming requests")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retry friends" }))
    expect(await screen.findByRole("button", { name: "Accept request from Ada Lovelace" })).toBeEnabled()
  })

  it.each([
    ["By email", "ada@example.com", "Send"],
    ["By user ID", "00000000-0000-4000-8000-000000000001", "Add"],
  ])("locks %s during a request and keeps the next draft", async (label, value, name) => {
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.post).mockReturnValueOnce(pending.promise)
    await renderProfile()
    const input = screen.getByLabelText(label)
    const submit = screen.getByRole("button", { name })
    fireEvent.change(input, { target: { value } })
    fireEvent.keyDown(input, { key: "Enter", isComposing: true })
    expect(api.post).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: "Enter" })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(submit).toBeDisabled()
    fireEvent.change(input, { target: { value: "next" } })
    await act(async () => pending.resolve({ data: {} }))
    expect(input).toHaveValue("next")
    expect(submit).toBeEnabled()
  })

  it("allows retry after a refused invitation and ignores success in a different session", async () => {
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.post).mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(pending.promise)
    await renderProfile()
    const input = screen.getByPlaceholderText("friend@planora.app")
    const send = screen.getByRole("button", { name: "Send" })
    fireEvent.change(input, { target: { value: "ada@example.com" } })
    fireEvent.click(send)
    await waitFor(() => expect(toastTitles()).toContain("Couldn't send invite"))
    expect(input).toHaveValue("ada@example.com")
    fireEvent.click(send)
    expect(api.post).toHaveBeenCalledTimes(2)
    profile = { ...me, id: "next", firstName: "Jo" }
    await act(async () => useAuthStore.getState().setAuth({ userId: "next", accessToken: "new" }))
    expect(screen.getByLabelText("First name")).toHaveValue("Jo")
    const reads = vi.mocked(api.get).mock.calls.length
    await act(async () => pending.resolve({ data: {} }))
    expect(toastTitles()).not.toContain("Invite sent")
    expect(api.get).toHaveBeenCalledTimes(reads)
  })

  it.each(["missing", "denied", "allowed"])("handles %s clipboard access for the account ID", async mode => {
    await renderProfile()
    const writeText = vi.fn(async () => {
      if (mode === "denied") throw new Error("Permission denied")
    })
    const stub = Object.create(navigator, { clipboard: { value: mode === "missing" ? undefined : { writeText } } })
    vi.stubGlobal("navigator", stub)
    try {
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy" })) })
      if (mode !== "missing") expect(writeText).toHaveBeenCalledExactlyOnceWith(me.id)
      expect(toastTitles()).toContain(mode === "allowed" ? "User ID copied" : "Couldn't copy user ID")
      if (mode !== "allowed") expect(toastTitles()).not.toContain("User ID copied")
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("invites a friend by email, lower-cased and trimmed", async () => {
    const user = userEvent.setup()
    await renderProfile()

    await user.type(screen.getByPlaceholderText("friend@planora.app"), "  Ada@Example.COM ")
    await user.click(screen.getByRole("button", { name: "Send" }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/auth/api/v1/friendships/requests/by-email", { email: "ada@example.com" }))
    expect(toastTitles()).toContain("Invite sent")
  })

  it("refuses an address that is not an email before sending", async () => {
    const user = userEvent.setup()
    await renderProfile()

    await user.type(screen.getByPlaceholderText("friend@planora.app"), "ada.example.com")
    await user.click(screen.getByRole("button", { name: "Send" }))

    expect(toastTitles()).toContain("Invalid email")
    expect(api.post).not.toHaveBeenCalledWith("/auth/api/v1/friendships/requests/by-email", expect.anything())
  })

  it("sends a request by user ID, and refuses one that is not an ID", async () => {
    const user = userEvent.setup()
    await renderProfile()
    const id = screen.getByLabelText("By user ID")

    await user.type(id, "not-an-id")
    await user.click(screen.getByRole("button", { name: "Add" }))
    expect(toastTitles()).toContain("Invalid user ID")
    expect(api.post).not.toHaveBeenCalledWith("/friendships/requests", expect.anything())

    await user.clear(id)
    await user.type(id, "11111111-1111-1111-1111-111111111111")
    await user.click(screen.getByRole("button", { name: "Add" }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/friendships/requests", { friendId: "11111111-1111-1111-1111-111111111111" }))
    expect(toastTitles()).toContain("Request sent")
  })

  it.each(["accept", "reject"])("allows only one decision during a pending %s", async (decision) => {
    const user = userEvent.setup()
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.post).mockReturnValue(pending.promise)
    await renderProfile()
    const accept = await screen.findByRole("button", { name: "Accept request from Ada Lovelace" })
    const reject = screen.getByRole("button", { name: "Reject request from Ada Lovelace" })
    const [chosen, other] = decision === "accept" ? [accept, reject] : [reject, accept]
    await user.click(chosen)
    await user.click(other)
    await user.click(chosen)
    expect(api.post).toHaveBeenCalledExactlyOnceWith(`/friendships/requests/fr-1/${decision}`)
    expect(chosen).toBeDisabled()
    expect(chosen).toHaveAttribute("aria-busy", "true")
    expect(other).toBeDisabled()
    expect(other).not.toHaveAttribute("aria-busy", "true")

    readIncoming.mockResolvedValue([])
    await act(async () => pending.resolve({ data: {} }))
    expect(await screen.findByText("No incoming requests")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /request from Ada Lovelace/ })).toBeNull()
    expect(readIncoming).toHaveBeenCalledTimes(2)
    expect(api.post).toHaveBeenCalledOnce()
    expect(toastTitles()).toContain(decision === "accept" ? "Friend added" : "Request rejected")
  })

  it.each(["accept", "reject"])("keeps the row and enables both choices after a failed %s", async (decision) => {
    const user = userEvent.setup()
    vi.mocked(api.post).mockRejectedValueOnce(new Error("offline"))
    await renderProfile()
    const accept = await screen.findByRole("button", { name: "Accept request from Ada Lovelace" })
    const reject = screen.getByRole("button", { name: "Reject request from Ada Lovelace" })
    const chosen = decision === "accept" ? accept : reject
    await user.click(chosen)
    expect(toastTitles()).toContain(`Couldn't ${decision} request`)
    expect(accept).toBeEnabled()
    expect(reject).toBeEnabled()
    expect(readIncoming).toHaveBeenCalledOnce()
    readIncoming.mockResolvedValue([])
    await user.click(chosen)
    expect(await screen.findByText("No incoming requests")).toBeInTheDocument()
    expect(vi.mocked(api.post).mock.calls).toEqual([
      [`/friendships/requests/fr-1/${decision}`],
      [`/friendships/requests/fr-1/${decision}`],
    ])
  })

  it("keeps decisions independent and ignores a late incoming list after another decision", async () => {
    const user = userEvent.setup()
    const second = { ...request, friendshipId: "fr-2", userId: "user-alan", firstName: "Alan", lastName: "Turing", email: "alan@example.com" }
    const firstPost = Promise.withResolvers<{ data: object }>()
    const oldList = Promise.withResolvers<FriendRequestDto[]>()
    readIncoming.mockResolvedValueOnce([request, second]).mockReturnValueOnce(oldList.promise).mockResolvedValue([])
    vi.mocked(api.post).mockReturnValueOnce(firstPost.promise)
    await renderProfile()
    await user.click(await screen.findByRole("button", { name: "Accept request from Ada Lovelace" }))
    const rejectSecond = screen.getByRole("button", { name: "Reject request from Alan Turing" })
    expect(rejectSecond).toBeEnabled()
    await user.click(rejectSecond)
    await waitFor(() => expect(readIncoming).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole("button", { name: /request from Alan Turing/ })).toBeNull()
    expect(screen.getByRole("button", { name: "Reject request from Ada Lovelace" })).toBeDisabled()

    await act(async () => firstPost.resolve({ data: {} }))
    await waitFor(() => expect(readIncoming).toHaveBeenCalledTimes(3))
    expect(await screen.findByText("No incoming requests")).toBeInTheDocument()
    await act(async () => oldList.resolve([request]))
    expect(screen.getByText("No incoming requests")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /request from/ })).toBeNull()
    expect(vi.mocked(api.post).mock.calls).toEqual([
      ["/friendships/requests/fr-1/accept"], ["/friendships/requests/fr-2/reject"],
    ])
  })

  it("refreshes the selected friends page when a decision lands during a page turn", async () => {
    const user = userEvent.setup()
    connections = Array.from({ length: 11 }, (_, i) => ({ ...friend, id: String(i), firstName: `Friend ${i}` }))
    const oldList = Promise.withResolvers<FriendRequestDto[]>()
    readIncoming.mockResolvedValueOnce([request]).mockReturnValueOnce(oldList.promise)
    await renderProfile()
    const friends = within(screen.getByRole("region", { name: "Friends" }))
    await friends.findByText("Page 1 of 2 · 11 friends")
    await user.click(friends.getByRole("button", { name: "Next" }))
    await waitFor(() => expect(readIncoming).toHaveBeenCalledTimes(2))

    // Even the newer read may still list the just-resolved ID. It cannot be acted on again.
    await user.click(friends.getByRole("button", { name: "Reject request from Ada Lovelace" }))
    await waitFor(() => expect(readIncoming).toHaveBeenCalledTimes(3))
    expect(await friends.findByText("Page 2 of 2 · 11 friends")).toBeInTheDocument()
    expect(friends.getByText("No incoming requests")).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledExactlyOnceWith("/friendships/requests/fr-1/reject")
    await act(async () => oldList.resolve([{ ...request, friendshipId: "old-id" }]))
    expect(friends.getByText("No incoming requests")).toBeInTheDocument()
    expect(friends.queryByRole("button", { name: /request from Ada Lovelace/ })).toBeNull()
    expect(friends.getByText("Page 2 of 2 · 11 friends")).toBeInTheDocument()
  })

  it("keeps a successful decision when refreshing the incoming list fails", async () => {
    const user = userEvent.setup()
    await renderProfile()
    const reject = await screen.findByRole("button", { name: "Reject request from Ada Lovelace" })
    readIncoming.mockRejectedValueOnce(new Error("offline"))
    await user.click(reject)
    await waitFor(() => expect(toastTitles()).toContain("Couldn't load friends"))
    expect(screen.getByText("No incoming requests")).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledExactlyOnceWith("/friendships/requests/fr-1/reject")
    expect(toastTitles()).toContain("Request rejected")
    expect(toastTitles()).not.toContain("Couldn't reject request")
  })

  it("ignores a late friend removal after account switch", async () => {
    const pending = Promise.withResolvers<{ data: object }>()
    vi.mocked(api.delete).mockReturnValueOnce(pending.promise)
    await renderProfile()
    const remove = await screen.findByRole("button", { name: "Remove Grace Hopper" })
    fireEvent.click(remove)
    fireEvent.click(remove)
    expect(api.delete).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "Block Grace Hopper" })).toBeDisabled()
    profile = { ...me, id: "next", firstName: "Jo" }
    act(() => useAuthStore.getState().setAuth({ userId: "next", accessToken: "new" }))
    await waitFor(() => expect(screen.getByLabelText("First name")).toHaveValue("Jo"))
    vi.mocked(api.get).mockClear()
    await act(async () => pending.resolve({ data: {} }))
    expect(toastTitles()).not.toContain("Friend removed")
    expect(api.get).not.toHaveBeenCalled()
  })

  it("removes a friend", async () => {
    const user = userEvent.setup()
    await renderProfile()

    await user.click(await screen.findByRole("button", { name: "Remove Grace Hopper" }))

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/friendships/user-grace"))
    expect(toastTitles()).toContain("Friend removed")
  })
})
