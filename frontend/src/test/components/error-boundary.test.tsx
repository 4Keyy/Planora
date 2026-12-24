import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { ErrorBoundary } from '@/components/error-boundary'
import { reportClientError } from '@/lib/client-errors'

vi.mock('@/lib/client-errors', () => ({ reportClientError: vi.fn() }))

// Silence the expected console.error output from ErrorBoundary.componentDidCatch
// and React's own error boundary logging during these tests.
const preventExpectedWindowError = (event: ErrorEvent) => {
  if (event.error instanceof Error && event.error.message === 'Test explosion') {
    event.preventDefault()
  }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  window.addEventListener('error', preventExpectedWindowError)
})

afterEach(() => {
  window.removeEventListener('error', preventExpectedWindowError)
  vi.restoreAllMocks()
})

// A child component that unconditionally throws
function BrokenChild(): React.ReactElement {
  throw Object.assign(new Error('Test explosion'), { extra: 'diagnostic fixture' })
}

describe('<ErrorBoundary />', () => {
  it('renders children when no error occurs', () => {
    render(
      <ErrorBoundary>
        <span>All good</span>
      </ErrorBoundary>
    )
    expect(screen.getByText('All good')).toBeInTheDocument()
  })

  it('reports what it caught to the service logs, and logs a description, not the raw error', () => {
    render(
      <ErrorBoundary>
        <BrokenChild />
      </ErrorBoundary>,
    )

    expect(reportClientError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Test explosion' }), 'boundary')
    const raw = vi.mocked(reportClientError).mock.calls.at(-1)?.[0]
    const logged = vi.mocked(console.error).mock.calls.find(([tag]) => tag === '[ErrorBoundary]')?.[1]
    expect(raw).toHaveProperty('extra')
    expect(logged).not.toBe(raw)
    expect(logged).not.toHaveProperty('extra')
    expect(console.error).toHaveBeenCalledWith(
      '[ErrorBoundary]',
      expect.objectContaining({ name: 'Error', message: 'Test explosion' }),
      expect.any(String),
    )
  })

  it('renders the default fallback UI when a child throws', () => {
    render(
      <ErrorBoundary>
        <BrokenChild />
      </ErrorBoundary>
    )
    expect(screen.getByText('Something went wrong')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /reload page/i })).toBeInTheDocument()
  })

  it('runs the default reload action from the fallback UI', () => {
    render(
      <ErrorBoundary>
        <BrokenChild />
      </ErrorBoundary>
    )

    const reload = vi.fn()
    const button = screen.getByRole('button', { name: /reload page/i })
    // jsdom's Location methods cannot be patched directly.
    const view = Object.create(window, { location: { value: { reload } } })
    vi.stubGlobal('window', view)
    try {
      fireEvent.click(button)
      expect(reload).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('renders a custom fallback when provided and a child throws', () => {
    render(
      <ErrorBoundary fallback={<div>Custom error UI</div>}>
        <BrokenChild />
      </ErrorBoundary>
    )
    expect(screen.getByText('Custom error UI')).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
  })
})
