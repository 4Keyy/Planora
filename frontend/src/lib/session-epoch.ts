import { clearRefreshDelay } from "@/lib/refresh-retry"

// Shared by the auth store and the HTTP clients, including during a cold restore.
// A fresh login starts a new lifetime even when the user ID stays the same.
let epoch = 0
let lifetime = new AbortController()

export const sessionEpoch = () => epoch
export const sessionSignal = () => lifetime.signal

export function advanceSessionEpoch() {
  const previous = lifetime
  epoch++
  lifetime = new AbortController()
  clearRefreshDelay()
  previous.abort()
}
