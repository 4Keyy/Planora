import { expect, test, type Page } from "@playwright/test"

const firstTask = "Book the flights for the spring trip"
const message = "Outbound is cheapest on the Tuesday. Shall I hold two seats?"
const subtask = "Check passport expiry dates"

test.beforeEach(async ({ page, baseURL }) => {
  // Anonymous session bootstrap only. The demo must handle all branch calls in memory.
  await page.routeWebSocket(/\/realtime\/hubs\//, socket => socket.close())
  await page.route("**/*", route => {
    const { origin, pathname } = new URL(route.request().url())
    if (pathname === "/auth/api/v1/auth/csrf-token") {
      return route.fulfill({ status: 204, headers: { "Set-Cookie": "XSRF-TOKEN=fixture; Path=/" } })
    }
    if (pathname === "/auth/api/v1/auth/refresh") return route.fulfill({ status: 204 })
    if (origin !== new URL(baseURL!).origin || pathname.includes("/api/") || pathname === "/friendships") {
      return route.abort()
    }
    return route.continue()
  })
  await page.goto("/")
  await expect(page.getByText(firstTask, { exact: true })).toBeVisible()
})

for (const width of [390, 1440]) {
  test(`shared task keeps the category only on Victoria's side at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const owner = page.getByRole("region", { name: "Victoria's list", exact: true })
    const viewer = page.getByRole("region", { name: "Your list", exact: true })
    const title = viewer.getByText("Plan the weekend menu and grocery run", { exact: true }).first()
    const categories = async () => {
      await expect(owner.getByText("Home", { exact: true }).first()).toBeVisible()
      await expect(viewer.getByText("Home", { exact: true })).toHaveCount(0)
    }
    await owner.scrollIntoViewIfNeeded()
    await expect(title).toBeVisible()
    await categories()
    for (const region of [viewer, owner]) {
      const collapse = region.getByRole("button", { name: "Collapse task card", exact: true })
      const expand = region.getByRole("button", { name: "Expand task card", exact: true })
      await collapse.click()
      await expect(expand).toBeVisible()
      await categories()
      await expand.click()
      await expect(collapse).toBeVisible()
      await categories()
    }

    await viewer.getByRole("button", { name: "Hide it from your list" }).click()
    await owner.getByRole("button", { name: "Let Victoria finish it" }).click()
    await expect(viewer.getByText("Hidden shared tasks stay out of the completed list.")).toBeVisible()
    await expect(title).toHaveCount(0)
    await owner.getByRole("button", { name: "Let Victoria reopen it" }).click()
    await viewer.getByRole("button", { name: "Show it again" }).click()
    await expect(title).toBeVisible()
    await categories()
  })
}

async function openBranch(page: Page) {
  await page.getByText(firstTask, { exact: true }).click()
  await expect(page.getByPlaceholder(/Write in branch/)).toBeVisible()
}

function subtaskCard(page: Page, title: string) {
  return page.getByRole("dialog").getByText(title, { exact: true }).first()
    .locator('xpath=ancestor::div[.//button[@aria-label="Delete subtask"]][1]')
}

async function replyToSubtask(page: Page) {
  await page.getByRole("dialog").getByText(subtask, { exact: true }).hover()
  await subtaskCard(page, subtask).getByRole("button", { name: "Reply to subtask" }).click()
}

async function sendMessage(page: Page, content: string) {
  await page.getByPlaceholder(/Write in branch/).fill(content)
  await page.getByRole("button", { name: "Send message" }).click()
  await expect(page.getByText(content, { exact: true })).toBeVisible()
}

test("demo preserves reply threads and independent same-title subtasks after reopening", async ({ page }) => {
  await openBranch(page)
  const marker = "A later root message"
  const replies = ["Reply to the earlier message", "Reply to the earlier subtask"]
  await sendMessage(page, marker)
  const dialog = page.getByRole("dialog")
  const original = dialog.getByText(message, { exact: true })
  await original.hover()
  await original.locator('xpath=ancestor::div[.//button[@aria-label="Reply"]][1]')
    .getByRole("button", { name: "Reply", exact: true }).click()
  await sendMessage(page, replies[0])
  await replyToSubtask(page)
  await sendMessage(page, replies[1])

  const title = "Double-check the itinerary"
  const titles = page.getByText(title, { exact: true })
  for (const count of [1, 2]) {
    await page.getByRole("button", { name: "Add a subtask or attachment" }).click()
    await page.getByRole("button", { name: /Subtask Add a step/ }).click()
    await page.getByPlaceholder(/Add a subtask/).fill(title)
    await page.getByRole("button", { name: "Add subtask", exact: true }).click()
    await expect(titles).toHaveCount(count)
  }
  await subtaskCard(page, title).getByRole("button", { name: "Delete subtask" }).press("Enter")
  await expect(titles).toHaveCount(1)

  await page.getByRole("button", { name: "Close task" }).click()
  await expect(page.getByPlaceholder(/Write in branch/)).toHaveCount(0)
  await openBranch(page)
  await expect(titles).toHaveCount(1)
  // Each reply must precede the next root, even after fetching the branch again.
  const order = [
    subtask, replies[1], "Reserve the airport transfer",
    message, replies[0], "Tuesday works. I cannot do the early flight though.", marker,
  ]
  const entries = order.map(text => dialog.getByText(text, { exact: true })).reduce((a, b) => a.or(b))
  await expect(entries).toHaveText(order)
})

test("a deleted reply target shows the error and preserves the draft", async ({ page }) => {
  await openBranch(page)
  await replyToSubtask(page)
  const composer = page.getByPlaceholder(/Write in branch/)
  const dialog = page.getByRole("dialog")
  const chip = dialog.getByRole("button", { name: "Cancel reply" })
  const title = dialog.getByText(subtask, { exact: true })
  await expect(composer).toBeFocused()
  await expect(chip).toBeVisible()
  await expect(title).toHaveCount(2) // the subtask and its quote
  await subtaskCard(page, subtask).getByRole("button", { name: "Delete subtask" }).press("Enter")
  await expect(title).toHaveCount(1) // only the quote remains
  await expect(chip).toBeVisible()
  await composer.fill("Keep this draft")
  await page.getByRole("button", { name: "Send message" }).click()
  await expect(page.getByText("The item you replied to is no longer available.")).toBeVisible()
  await expect(composer).toHaveValue("Keep this draft")
})

test("demo arrows navigate rows and scroll the page once the last row is gone", async ({ page }) => {
  await page.getByText(firstTask, { exact: true }).scrollIntoViewIfNeeded()
  await page.keyboard.press("ArrowDown")
  const active = page.locator('[aria-current="true"][data-active]')
  await expect(active).toContainText(firstTask)
  for (let remaining = 3; remaining > 0; remaining--) {
    await expect(active).toHaveCount(1)
    const current = await active.innerText()
    await page.keyboard.press("Delete")
    if (remaining > 1) await expect(active).not.toHaveText(current, { useInnerText: true })
  }
  await expect(page.getByText("Everything is done", { exact: true })).toBeVisible()
  await page.getByText("Everything is done", { exact: true }).scrollIntoViewIfNeeded()
  // A single key scrolls over several frames. Check each direction from rest
  // so a partially completed downward scroll cannot mask the upward step.
  for (const key of ["ArrowDown", "ArrowUp"]) {
    const scroll = await page.evaluateHandle(() => {
      const state = { key: null as KeyboardEvent | null, start: window.scrollY, end: null as number | null }
      window.addEventListener("keydown", event => { state.key = event }, { once: true, capture: true })
      const settled = () => {
        if (!state.key || window.scrollY === state.start) return
        state.end = window.scrollY
        document.removeEventListener("scrollend", settled)
      }
      document.addEventListener("scrollend", settled)
      return state
    })
    await page.keyboard.press(key)
    expect(await scroll.evaluate(s => [s.key?.key, s.key?.defaultPrevented])).toEqual([key, false])
    await expect.poll(() => scroll.evaluate(s => s.end)).not.toBeNull()
    const distance = await scroll.evaluate(s => s.end! - s.start)
    if (key === "ArrowDown") expect(distance).toBeGreaterThan(0)
    else expect(distance).toBeLessThan(0)
    await scroll.dispose()
  }
})
