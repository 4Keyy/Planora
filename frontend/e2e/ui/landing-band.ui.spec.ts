import { expect, test } from "@playwright/test"

for (const [width, height] of [[320, 700], [390, 844], [1024, 768], [1440, 940]]) {
  test(`all eight landing cards are readable with and without motion at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: "no-preference" })
    await page.routeWebSocket(/\/realtime\/hubs\//, socket => socket.close())
    await page.route("**/*", route => {
      const { origin, pathname } = new URL(route.request().url())
      if (origin !== new URL(baseURL!).origin) return route.abort()
      if (pathname === "/auth/api/v1/auth/csrf-token") {
        return route.fulfill({ status: 204, headers: { "Set-Cookie": "XSRF-TOKEN=fixture; Path=/" } })
      }
      if (pathname === "/auth/api/v1/auth/refresh") return route.fulfill({ status: 204 })
      if (pathname.includes("/api/") || pathname === "/friendships") return route.abort()
      return route.continue()
    })
    await page.goto("/")
    await expect(page.getByText("Book the flights for the spring trip", { exact: true })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const row = page.getByText("Publish to the open internet", { exact: true }).locator("../..")
    const cards = row.locator(":scope > div")
    await expect(cards).toHaveCount(8)

    // Scroll only the document. scrollIntoView could move a clipped ancestor
    // horizontally and conceal the very failure this checks.
    for (let i = 0; i < 8; i++) {
      await row.evaluate((el, index) => {
        const box = el.getBoundingClientRect()
        // Sample inside each endpoint hold, clear of scroll rounding and the sticky bar.
        const progress = index === 0 ? 0.24 : index === 7 ? 0.76 : 0.25 + 0.5 * index / 7
        const top = scrollY + box.top - innerHeight + progress * (innerHeight + box.height)
        window.scrollTo({ top, behavior: "instant" })
      }, i)
      await expect.poll(() => cards.nth(i).evaluate(el => {
        const card = el.getBoundingClientRect()
        const track = el.parentElement!.parentElement!.getBoundingClientRect()
        const fade = Math.max(0, Math.min(48, (track.width - 288) / 2))
        return card.top >= 70 && card.bottom <= innerHeight &&
          card.left >= track.left + fade - 1 && card.right <= track.right - fade + 1
      }), { message: `Card ${i + 1} fits between the fades` }).toBe(true)
    }

    await page.emulateMedia({ reducedMotion: "reduce" })
    await expect(row).toHaveCSS("display", "grid")
    const readable = await cards.evaluateAll(items => {
      const boxes = items.map(el => el.getBoundingClientRect())
      return boxes.every((box, i) => box.left >= 0 && box.right <= document.documentElement.clientWidth &&
        items[i].scrollWidth <= items[i].clientWidth &&
        boxes.slice(i + 1).every(next => next.left >= box.right || next.top >= box.bottom))
    })
    expect(readable).toBe(true)
  })
}
