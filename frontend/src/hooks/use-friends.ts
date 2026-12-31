"use client"

import { useEffect, useSyncExternalStore } from "react"
import { api } from "@/lib/api"
import { createListRetryPolicy } from "@/lib/list-retry"
import { waitForRetry } from "@/lib/retry-delay"
import { sessionEpoch } from "@/lib/session-epoch"
import { useAuthStore } from "@/store/auth"
import type { FriendDto, PagedResult } from "@/types/auth"

const TTL_MS = 60_000
const retry = createListRetryPolicy()
const EMPTY: FriendDto[] = []
// Hydration can restore the viewer's name before the session is authenticated.
const selectViewer = (state: ReturnType<typeof useAuthStore.getState>) =>
  state.isAuthenticated ? state.user?.userId : undefined
const viewerId = () => selectViewer(useAuthStore.getState())

export interface FriendList {
  friends: FriendDto[]
  friendStatus: "loading" | "ready" | "error"
  /** Only a single complete response can establish absence without a page-boundary race. */
  completeSnapshot?: boolean
  retryFriends: () => void
}

type Entry = Omit<FriendList, "retryFriends"> & { at: number; generation: number }
const initial: Entry = { friends: EMPTY, friendStatus: "loading", at: 0, generation: 0 }
let entry = initial
let inflight: { promise: Promise<FriendDto[]>; controller: AbortController } | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function publish(next: Entry) {
  entry = next
  for (const listener of listeners) listener()
}

const snapshot = () => entry
const serverSnapshot = () => initial

/** The server's largest page (`PaginationParameters.MaxPageSize`); it clamps any larger request. */
const PAGE_SIZE = 100
/** A backstop against a server that never says it is done: 5,000 friends. */
const PAGE_LIMIT = 50

// Keep profile-specific requests out of every surface that offers a friend picker.
export { retry as friendListRetry, viewerId as friendViewerId }

async function fetchAllFriends(signal: AbortSignal) {
  const byId = new Map<string, FriendDto>()
  let completeSnapshot = false
  let page = 1
  let retries = 0

  while (true) {
    // A profile request may extend the wait during pagination or a retry.
    while (retry.isWaiting()) await waitForRetry(retry.remainingMs(), signal)
    signal.throwIfAborted()
    let data: PagedResult<FriendDto>
    try {
      const res = await api.get<PagedResult<FriendDto>>("/friendships", {
        params: { pageNumber: page, pageSize: PAGE_SIZE },
        signal,
      })
      data = res.data
    } catch (error) {
      // Retry the failed page. The retry budget is shared across the whole read.
      signal.throwIfAborted()
      const delay = retry.delay(error, retries++)
      if (delay === null) throw error
      await waitForRetry(delay, signal)
      continue
    }
    signal.throwIfAborted()
    const items = data?.items ?? []
    // A friendship accepted while the pages load can shift a friend across a page boundary; keep
    // each friend once.
    for (const friend of items) byId.set(friend.id, friend)
    completeSnapshot = page === 1 && data?.pageNumber === 1 && data.hasNextPage === false
      && Array.isArray(data.items) && items.length === byId.size && data.totalCount === byId.size
    // The server says when it is done; a page shorter than the size it applied is the last one too.
    if (!data?.hasNextPage || items.length < (data.pageSize || PAGE_SIZE)) break
    page++
    if (page > PAGE_LIMIT) break
  }

  return { friends: [...byId.values()], completeSnapshot }
}

/** One paging loop for every picker and name resolver in this session. */
export function getCachedFriends(): Promise<FriendDto[]> {
  return readFriends(false)
}

function readFriends(force: boolean): Promise<FriendDto[]> {
  const userId = viewerId()
  if (!userId) return Promise.resolve(EMPTY)
  const { generation, friends, at, friendStatus } = entry
  const isCurrent = () => entry.generation === generation && viewerId() === userId
  if (!force && friendStatus === "ready" && Date.now() - at < TTL_MS) {
    return Promise.resolve().then(() => isCurrent() ? friends : EMPTY)
  }
  if (inflight) return inflight.promise

  const controller = new AbortController()
  const promise = fetchAllFriends(controller.signal)
    .then(({ friends, completeSnapshot }) => {
      if (!isCurrent()) return EMPTY
      publish({ friends, friendStatus: "ready", completeSnapshot, at: Date.now(), generation })
      return friends
    })
    .catch((error: unknown) => {
      if (!isCurrent()) return EMPTY
      publish({ ...entry, friendStatus: "error" })
      throw error
    })
    .finally(() => {
      if (inflight?.promise === promise) inflight = null
    })
  inflight = { promise, controller }
  if (friendStatus !== "loading") publish({ ...entry, friendStatus: "loading" })
  return promise
}

/** Clear old memberships immediately. Mounted consumers share the replacement read. */
export function invalidateFriends(): void {
  inflight?.controller.abort()
  inflight = null
  publish({ ...initial, generation: entry.generation + 1 })
}

// A user's explicit refresh bypasses only the TTL, never the active request or retry limits.
function retryFriends() {
  void readFriends(true).catch(() => undefined)
}

export function useFriendList(enabled: boolean): FriendList {
  const userId = useAuthStore(selectViewer)
  const current = useSyncExternalStore(subscribe, enabled && userId ? snapshot : serverSnapshot, serverSnapshot)
  useEffect(() => {
    if (enabled && userId) void getCachedFriends().catch(() => undefined)
  }, [enabled, userId, current.generation])

  const { friends, friendStatus, completeSnapshot } = current
  return { friends, friendStatus, completeSnapshot: friendStatus === "ready" && !!completeSnapshot, retryFriends }
}

export function useFriends(enabled: boolean): FriendDto[] {
  return useFriendList(enabled).friends
}

// Invalidate even when no picker is mounted, including a logout/login to the same account.
let epoch = sessionEpoch()
useAuthStore.subscribe((state, previous) => {
  if (epoch !== sessionEpoch() || state.user?.userId !== previous.user?.userId || state.isAuthenticated !== previous.isAuthenticated) {
    epoch = sessionEpoch()
    retry.reset()
    invalidateFriends()
  }
})
