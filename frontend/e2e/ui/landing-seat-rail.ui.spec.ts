import { writeFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'

type RailFrame = {
  time: number
  left: number
  right: number
  center: number
  first: number
  last: number
  fill: number
  position: number
  value: number
  column: number
  scale: number
}

declare global {
  interface Window {
    seatRailFrames: RailFrame[]
    seatPointerId: number
    seatRailRaf: number
    seatRailRead: (time: number) => void
  }
}

async function showRail(rail: Locator) {
  // On phones the gauge and the rail cannot both fit on screen. Show the gauge
  // first so the actual first-sight sweep runs before scrolling to the control.
  await rail.locator('xpath=../../../..').locator(':scope > div').first().scrollIntoViewIfNeeded()
  await expect(rail).toHaveAttribute('aria-valuenow', '3', { timeout: 10_000 })
  await rail.scrollIntoViewIfNeeded()
}

async function record(page: Page) {
  await page.evaluate(() => {
    const rail = document.querySelector<HTMLElement>('[role="slider"][aria-labelledby="ring-people"]')!
    window.seatRailFrames = []
    rail.addEventListener('pointerdown', event => { window.seatPointerId = event.pointerId })
    const sample = (time: number) => {
      const box = rail.getBoundingClientRect()
      const ring = rail.lastElementChild!.getBoundingClientRect()
      const fill = rail.children[2].getBoundingClientRect()
      const seats = rail.children[3]
      const start = seats.firstElementChild!.getBoundingClientRect()
      const end = seats.lastElementChild!.getBoundingClientRect()
      const first = start.left + start.width / 2
      const last = end.left + end.width / 2
      const center = ring.left + ring.width / 2
      const ringTransform = (rail.lastElementChild as HTMLElement).style.transform
      const fillTransform = (rail.children[2] as HTMLElement).style.transform
      // Parse the full CSS number, including exponents. Only an absent transform
      // denotes identity. An unexpected function must fail the numeric checks.
      const column = !ringTransform || ringTransform === 'none' ? 0
        : Number(ringTransform.match(/translateX\(([^)]+)%\)/)?.[1]) / 100
      const scale = !fillTransform || fillTransform === 'none' ? 1
        : Number(fillTransform.match(/scaleX\(([^)]+)\)/)?.[1])
      window.seatRailFrames.push({ time, left: box.left, right: box.right, center, first, last,
        fill: fill.width / (last - first), position: (center - first) / (last - first),
        value: Number(rail.getAttribute('aria-valuenow')), column, scale })
    }
    window.seatRailRead = sample
    const frame = (time: number) => {
      sample(time)
      window.seatRailRaf = requestAnimationFrame(frame)
    }
    window.seatRailRaf = requestAnimationFrame(frame)
  })
}

function checkFill(frame: RailFrame, tolerance: number) {
  const span = frame.last - frame.first
  expect(span, 'the first and last seats are distinct').toBeGreaterThan(0)
  expect(Math.abs(frame.fill - frame.column / 10) * span, 'painted fill tracks the selected column').toBeLessThan(tolerance)
  expect(Math.abs(frame.fill - frame.position) * span, 'painted fill reaches the ring').toBeLessThan(tolerance)
}

test('motion probe: a matching transform cannot hide a half-width fill', async ({ page }) => {
  const end = { time: 0, left: 0, right: 110, center: 105, first: 5, last: 105, fill: 1, position: 1, value: 10, column: 10, scale: 1 }
  checkFill(end, 0.25)
  expect(() => checkFill({ ...end, fill: 0.5 }, 0.25)).toThrow(/painted fill/)

  // Chromium serializes very small transform values in scientific notation.
  // Reproduce the near-zero frame seen when the spring reverses at Home.
  await page.setContent(`
    <div role="slider" aria-labelledby="ring-people" aria-valuenow="0">
      <span></span><span></span>
      <div style="transform: scaleX(6.90125e-6)"></div>
      <div style="display:flex;justify-content:space-between"><span></span><span></span></div>
      <div style="transform: translateX(0.00690125%)"></div>
    </div>
  `)
  await record(page)
  const [small, tiny] = await page.evaluate(() => {
    cancelAnimationFrame(window.seatRailRaf)
    window.seatRailFrames = []
    window.seatRailRead(0)
    const ring = document.querySelector<HTMLElement>('[role="slider"] > :last-child')!
    ring.style.transform = 'translateX(6.90125e-6%)'
    window.seatRailRead(1)
    return window.seatRailFrames
  })
  expect(small.scale).toBeCloseTo(6.90125e-6, 10)
  expect(small.column / 10).toBeCloseTo(small.scale, 10)
  expect(tiny.column).toBeCloseTo(6.90125e-8, 12)
})

function verify(frames: RailFrame[], geometryTolerance: number) {
  expect(frames.length).toBeGreaterThan(5)
  for (const frame of frames) {
    expect(Number.isFinite(frame.center)).toBe(true)
    expect(frame.center).toBeGreaterThanOrEqual(frame.left)
    expect(frame.center).toBeLessThanOrEqual(frame.right)
    expect(frame.center).toBeGreaterThanOrEqual(frame.first - geometryTolerance)
    expect(frame.center).toBeLessThanOrEqual(frame.last + geometryTolerance)
    expect(frame.fill).toBeGreaterThanOrEqual(0)
    expect(frame.fill).toBeLessThanOrEqual(1.001)
    expect(frame.column).toBeGreaterThanOrEqual(0)
    expect(frame.column).toBeLessThanOrEqual(10)
    expect(Math.abs(frame.scale - frame.column / 10)).toBeLessThan(0.001)
    checkFill(frame, geometryTolerance)
  }
  const last = frames.at(-1)!
  // Subpixel residuals are visually settled; keep the 450ms deadline and a 1px limit.
  expect(Math.abs(last.column - last.value) * (last.last - last.first) / 10).toBeLessThan(1)
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`seat rail stays bounded through interruptions at ${viewport.width}px`, async ({ page, browserName }, testInfo) => {
    await page.setViewportSize(viewport)
    await page.goto('/', { waitUntil: 'networkidle' })
    const rail = page.getByRole('slider', { name: 'People who can see it' })
    await showRail(rail)
    await page.waitForTimeout(450)
    await record(page)
    const box = (await rail.boundingBox())!
    const y = box.y + box.height / 2
    for (let gesture = 0; gesture < 4; gesture++) {
      await page.mouse.move(box.x + box.width / 2, y)
      await page.mouse.down()
      await expect(rail).toHaveAttribute('aria-valuenow', '5')
      for (let i = 0; i < 8; i++) {
        await page.mouse.move(box.x + box.width * (i % 2 ? -0.5 : 1.5), y)
        await expect(rail).toHaveAttribute('aria-valuenow', i % 2 ? '0' : '10')
      }
      if (gesture === 1) {
        const pointerId = await rail.evaluate(el => {
          const id = window.seatPointerId
          if (!el.hasPointerCapture(id)) throw new Error('Cancel needs an active drag')
          return id
        })
        await rail.dispatchEvent('pointercancel', { pointerId, pointerType: 'mouse' })
        expect(await rail.evaluate((el, id) => el.hasPointerCapture(id), pointerId)).toBe(false)
        // Move back inside while the mouse is still down. A stale drag would select 5.
        await page.mouse.move(box.x + box.width / 2, y)
        await rail.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await expect(rail).toHaveAttribute('aria-valuenow', '0')
      }
      await page.mouse.up()
      await expect(rail).toHaveAttribute('aria-valuenow', '0')
    }
    for (const seat of [10, 0, 8, 1, 9, 2, 7, 3]) {
      await page.mouse.click(box.x + box.width * (seat + 0.5) / 11, y)
      await expect(rail).toHaveAttribute('aria-valuenow', String(seat))
      await page.waitForTimeout(100)
    }
    // A keyboard update must not be the first visible motion of the ring.
    const pointerColumns = await rail.evaluate(() => window.seatRailFrames.map(frame => frame.column))
    expect(Math.max(...pointerColumns) - Math.min(...pointerColumns)).toBeGreaterThan(1)
    await rail.focus()
    await page.evaluate(async () => {
      const rail = document.querySelector<HTMLElement>('[role="slider"][aria-labelledby="ring-people"]')!
      for (let i = 0; i < 45; i++) {
        rail.dispatchEvent(new KeyboardEvent('keydown', { key: i % 2 ? 'Home' : 'End', bubbles: true }))
        await new Promise(resolve => setTimeout(resolve, 18))
      }
      for (const key of ['Home', ...Array<string>(20).fill('ArrowRight'), ...Array<string>(20).fill('ArrowLeft'), 'PageUp', 'PageDown', 'End', 'ArrowLeft']) {
        rail.dispatchEvent(new KeyboardEvent('keydown', { key, repeat: key.startsWith('Arrow'), bubbles: true }))
        await new Promise(resolve => setTimeout(resolve, 22))
      }
    })
    await expect(rail).toHaveAttribute('aria-valuenow', '9')
    await page.waitForTimeout(450)
    const frames = await page.evaluate(() => {
      cancelAnimationFrame(window.seatRailRaf)
      // A rAF observer can run before Framer renders that frame. Read the current
      // DOM again at the deadline instead of treating that earlier sample as final.
      window.seatRailRead(performance.now())
      return window.seatRailFrames
    })
    const framePath = testInfo.outputPath('seat-rail-frames.json')
    await writeFile(framePath, JSON.stringify(frames))
    await testInfo.attach('seat-rail-frames', { path: framePath, contentType: 'application/json' })
    // WebKit's rounded percentage geometry differs by up to 1.9px at 390px.
    // The numeric coordinate and fill above still agree exactly in every frame.
    verify(frames, browserName === 'webkit' ? 2 : 0.25)
  })
}

test('reduced motion keeps both audience marks in sync with the sharing buttons', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/', { waitUntil: 'networkidle' })
  const demo = page.locator('#hero-share-with').locator('..')
  const chip = demo.getByRole('button', { name: 'Share with Victoria' })
  for (const shared of [true, false]) {
    await chip.click()
    await expect(chip).toHaveAttribute('aria-pressed', String(shared))
    const state = await demo.evaluate(async el => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return {
        caption: el.querySelector('p[aria-live]')!.textContent,
        arcs: Array.from(el.querySelectorAll('circle.stroke-ink'), circle =>
          parseFloat(circle.getAttribute('stroke-dasharray')!)),
      }
    })
    expect(state.arcs).toHaveLength(2)
    for (const arc of state.arcs) expect(arc).toBeCloseTo(shared ? 0.795 : 0.88, 4)
    expect(state.caption).toBe(shared ? 'You and Victoria can see this.' : 'Only you can see this.')
  }
})

test('reduced motion puts the ring and fill on the selected seat immediately', async ({ page, browserName }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/', { waitUntil: 'networkidle' })
  const rail = page.getByRole('slider', { name: 'People who can see it' })
  await showRail(rail)
  const gauge = rail.locator('xpath=../../../..').locator(':scope > div').first().locator('svg[viewBox="0 0 100 100"] circle.stroke-ink')
  await rail.focus()
  for (const key of ['End', 'Home']) {
    await page.keyboard.press(key)
    await expect(rail).toHaveAttribute('aria-valuenow', key === 'End' ? '10' : '0')
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    // Sample at the same deadline as the rail. A retrying locator assertion
    // would let an animated SVG catch up after the selected seat already moved.
    const arc = await gauge.evaluate(circle => ({
      dash: parseFloat(circle.getAttribute('stroke-dasharray')!),
      offset: parseFloat(circle.getAttribute('stroke-dashoffset')!),
    }))
    expect(arc.dash).toBeCloseTo(key === 'End' ? 0.5 : 0.88, 4)
    expect(arc.offset).toBeCloseTo(key === 'End' ? -0.25 : -0.06, 4)
    const { fill, span, distance } = await rail.evaluate((el, endSelected) => {
      const ring = el.lastElementChild!.getBoundingClientRect()
      const seats = el.children[3]
      const first = seats.firstElementChild!.getBoundingClientRect()
      const last = seats.lastElementChild!.getBoundingClientRect()
      const seat = endSelected ? last : first
      return {
        fill: el.children[2].getBoundingClientRect().width,
        span: last.left + last.width / 2 - first.left - first.width / 2,
        distance: Math.abs(ring.left + ring.width / 2 - seat.left - seat.width / 2),
      }
    }, key === 'End')
    expect(distance).toBeLessThan(browserName === 'webkit' ? 2 : 0.25)
    expect(span).toBeGreaterThan(0)
    if (key === 'End') {
      expect(fill).toBeGreaterThan(0)
      expect(Math.abs(fill - span)).toBeLessThan(browserName === 'webkit' ? 2 : 0.25)
    } else expect(fill).toBe(0)
  }
})
