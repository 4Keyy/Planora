import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SeatRail } from '@/app/_landing/seat-rail'
import { FIXTURE_FRIENDS } from '@/app/_landing/fixtures'

const reduced = vi.hoisted(() => ({ value: false }))
vi.mock('framer-motion', async importOriginal => ({
  ...await importOriginal<typeof import('framer-motion')>(),
  useReducedMotion: () => reduced.value,
}))

class RailPointerEvent extends MouseEvent {
  readonly pointerId: number
  readonly pointerType: string
  constructor(type: string, options: PointerEventInit) {
    super(type, options)
    this.pointerId = options.pointerId ?? 1
    this.pointerType = options.pointerType ?? 'mouse'
  }
}

function Control() {
  const [value, setValue] = useState(0)
  return <SeatRail value={value} onChange={setValue} friends={FIXTURE_FRIENDS} labelledBy="people" />
}

function pointer(rail: HTMLElement, type: string, x: number, y = 0, pointerType = 'touch', pointerId = 1) {
  fireEvent(rail, new RailPointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, pointerType, pointerId }))
}

beforeEach(() => {
  reduced.value = true
})
afterEach(() => vi.restoreAllMocks())

describe('seat rail input and initial geometry', () => {
  it('renders the same seat without layout reads on the server and initial client', () => {
    const props = { value: 3, onChange: vi.fn(), friends: FIXTURE_FRIENDS, labelledBy: 'people' }
    const measure = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    // jsdom has a window during server rendering, so dependencies choose layout effects.
    const warnings = vi.spyOn(console, 'error').mockImplementation(() => {})
    const markup = renderToString(<SeatRail {...props} />)
    expect(warnings.mock.calls.every(([message]) => String(message).includes('useLayoutEffect does nothing on the server'))).toBe(true)
    warnings.mockRestore()
    const { container } = render(<SeatRail {...props} />)
    expect(measure).not.toHaveBeenCalled()
    const server = document.createElement('div')
    server.innerHTML = markup
    const serverRail = server.querySelector('[role="slider"]')!
    const clientRail = container.querySelector('[role="slider"]')!
    expect((serverRail.lastElementChild as HTMLElement).style.cssText).toBe((clientRail.lastElementChild as HTMLElement).style.cssText)
    expect((serverRail.children[2] as HTMLElement).style.cssText).toBe((clientRail.children[2] as HTMLElement).style.cssText)
  })

  it('preserves every slider key and clamps repeated arrows', () => {
    render(<Control />)
    const rail = screen.getByRole('slider')
    expect(fireEvent.keyDown(rail, { key: 'ArrowRight', altKey: true })).toBe(true)
    expect(rail).toHaveAttribute('aria-valuenow', '0')
    for (const [key, value] of [['End', 10], ['ArrowUp', 10], ['PageDown', 7], ['ArrowLeft', 6], ['Home', 0], ['ArrowDown', 0], ['PageUp', 3], ['ArrowRight', 4]] as const) {
      fireEvent.keyDown(rail, { key, repeat: true })
      expect(rail).toHaveAttribute('aria-valuenow', String(value))
    }
  })

  it('ignores a vertical swipe even when the browser sends pointerup instead of cancel', () => {
    render(<Control />)
    const rail = screen.getByRole('slider')
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 110 } as DOMRect)
    pointer(rail, 'pointerdown', 55)
    pointer(rail, 'pointermove', 60, 30)
    pointer(rail, 'pointermove', 95, 10)
    pointer(rail, 'pointerup', 95, 10)
    expect(rail).toHaveAttribute('aria-valuenow', '0')
    pointer(rail, 'pointerdown', 55)
    pointer(rail, 'pointerup', 55, 30)
    expect(rail).toHaveAttribute('aria-valuenow', '0')
    pointer(rail, 'pointerdown', 55)
    pointer(rail, 'pointerup', 55)
    expect(rail).toHaveAttribute('aria-valuenow', '5')
  })

  it('waits for horizontal touch intent, keeps vertical scrolling and handles cancellation', () => {
    render(<Control />)
    const rail = screen.getByRole('slider')
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 110 } as DOMRect)
    expect(rail.className).toContain('touch-pan-y')
    pointer(rail, 'pointerdown', 5)
    pointer(rail, 'pointermove', 10, 0)
    expect(rail).toHaveAttribute('aria-valuenow', '0')
    pointer(rail, 'pointermove', 20, 40)
    expect(rail).toHaveAttribute('aria-valuenow', '0')
    pointer(rail, 'pointercancel', 20, 40)
    pointer(rail, 'pointermove', 80)
    expect(rail).toHaveAttribute('aria-valuenow', '0')
    pointer(rail, 'pointerdown', 5)
    pointer(rail, 'pointermove', 95)
    expect(rail).toHaveAttribute('aria-valuenow', '9')
    expect(rail.className).toContain('cursor-grabbing')
    pointer(rail, 'pointermove', 200)
    pointer(rail, 'pointerup', 200)
    expect(rail).toHaveAttribute('aria-valuenow', '10')
    expect(rail.className).toContain('cursor-pointer')
  })

  it('keeps dragging while implicit capture transfers from a seat to the rail', () => {
    render(<Control />)
    const rail = screen.getByRole('slider')
    const seat = rail.querySelector('span')!
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 110 } as DOMRect)
    pointer(seat, 'pointerdown', 5)
    pointer(seat, 'pointermove', 45)
    pointer(seat, 'lostpointercapture', 45)
    pointer(rail, 'pointermove', 105)
    expect(rail).toHaveAttribute('aria-valuenow', '10')
    expect(rail).toHaveClass('cursor-grabbing')
    pointer(rail, 'pointerup', 105)
    expect(rail).not.toHaveClass('cursor-grabbing')
  })

  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])('keeps the original drag when a second finger sends %s', end => {
    render(<Control />)
    const rail = screen.getByRole('slider')
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 110 } as DOMRect)
    pointer(rail, 'pointerdown', 5)
    pointer(rail, 'pointermove', 45)
    expect(rail).toHaveAttribute('aria-valuenow', '4')
    pointer(rail, 'pointerdown', 85, 0, 'touch', 2)
    pointer(rail, 'pointermove', 95, 0, 'touch', 2)
    pointer(rail, end, 85, 0, 'touch', 2)
    expect(rail).toHaveClass('cursor-grabbing')
    expect(rail).toHaveAttribute('aria-valuenow', '4')
    pointer(rail, 'pointermove', 105)
    expect(rail).toHaveAttribute('aria-valuenow', '10')
    pointer(rail, 'lostpointercapture', 105)
    expect(rail).toHaveClass('cursor-pointer')
    pointer(rail, 'pointerdown', 15, 0, 'touch', 3)
    pointer(rail, 'pointerup', 15, 0, 'touch', 3)
    expect(rail).toHaveAttribute('aria-valuenow', '1')
  })

  it('selects a touch tap and instantly positions both visuals under reduced motion', async () => {
    render(<Control />)
    const rail = screen.getByRole('slider')
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 110 } as DOMRect)
    pointer(rail, 'pointerdown', 55)
    expect(rail).toHaveAttribute('aria-valuenow', '0')
    pointer(rail, 'pointerup', 55)
    expect(rail).toHaveAttribute('aria-valuenow', '5')
    await waitFor(() => expect(rail.lastElementChild).toHaveStyle({ transform: 'translateX(500%)' }))
    await waitFor(() => expect(rail.children[2]).toHaveStyle({ transform: 'scaleX(0.5)' }))
  })
})
