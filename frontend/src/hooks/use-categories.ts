"use client"

import { useCallback, useEffect, useSyncExternalStore } from "react"
import { createListRetryPolicy } from "@/lib/list-retry"
import { api, parseApiResponse, type ApiResponse } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { waitForRetry } from "@/lib/retry-delay"
import { sessionEpoch } from "@/lib/session-epoch"
import { toCategoryList, type Category, type CategoryListResponse } from "@/types/category"

/**
 * The viewer's categories, read once and shared by every screen that offers them — New task, the
 * task editor, a task's page, the archive and the command palette.
 *
 * Each of those used to read the list on its own when its page mounted, and swallowed a failure:
 * a read that lost a race with the session restore or met a 429 left New task with no categories
 * until the page was reloaded, while its title, priority and date fields worked. Here one read
 * serves everyone, it starts the moment the session is restored rather than when a page gets round
 * to it, a transient failure (no connection, 429, 5xx) is retried on its own, and opening New task
 * asks again if the list is missing or old. Like the friend list (`use-friends.ts`) it is kept in
 * memory only, per account; a write elsewhere marks it stale and the next read refreshes it while
 * the old list stays on screen.
 */

const URL = "/categories/api/v1/categories"
/** A list younger than this is served as it is; an older one is shown and read again. */
const TTL_MS = 60_000

const EMPTY: Category[] = []

export type CategoryListStatus = "loading" | "ready" | "error"
type Entry = { userId: string; value: Category[]; at: number; status: CategoryListStatus }

let entry: Entry | null = null
let viewerGeneration = 0
let inflight: { userId: string; promise: Promise<Category[]>; controller: AbortController } | null = null
const listeners = new Set<() => void>()

const retry = createListRetryPolicy()
const viewerId = () => {
  const state = useAuthStore.getState()
  return state.isAuthenticated ? state.user?.userId ?? null : null
}

function publish(next: Entry | null) {
  entry = next
  for (const listener of listeners) listener()
}

const isValid = (c: Category | null | undefined): c is Category =>
  Boolean(c?.id) && typeof c?.name === "string" && c.name.trim() !== ""

async function fetchCategories(signal: AbortSignal): Promise<Category[]> {
  const remaining = retry.remainingMs()
  if (remaining) await waitForRetry(remaining, signal)
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      const res = await api.get<ApiResponse<CategoryListResponse>>(URL, { signal })
      return toCategoryList(parseApiResponse<CategoryListResponse>(res.data)).filter(isValid)
    } catch (error) {
      signal.throwIfAborted()
      const delay = retry.delay(error, attempt)
      if (delay === null) throw error
      await waitForRetry(delay, signal)
    }
  }
}

/** Reads the list for the signed-in viewer, sharing a read already on its way. */
function load(force = false): Promise<Category[]> {
  const userId = viewerId()
  if (!userId) return Promise.resolve(EMPTY)
  if (entry && entry.userId !== userId) publish(null)
  const generation = viewerGeneration
  if (!force && entry?.status === "ready" && Date.now() - entry.at < TTL_MS) {
    const cached = entry.value
    return Promise.resolve().then(() => generation === viewerGeneration && viewerId() === userId ? cached : EMPTY)
  }
  if (!force && inflight?.userId === userId) return inflight.promise

  inflight?.controller.abort()
  const controller = new AbortController()
  // A write can replace a pending read. Give its existing callers the newer result too.
  const replacement = () => {
    if (generation !== viewerGeneration || viewerId() !== userId) return EMPTY
    if (inflight?.userId === userId && inflight.controller !== controller) return inflight.promise
    return entry?.userId === userId ? entry.value : EMPTY
  }
  const promise = fetchCategories(controller.signal)
    .then((value) => {
      if (controller.signal.aborted) return replacement()
      if (viewerId() !== userId) return EMPTY
      publish({ userId, value, at: Date.now(), status: "ready" })
      return value
    })
    .catch((error: unknown) => {
      if (controller.signal.aborted) return replacement()
      if (viewerId() === userId && entry?.status !== "ready") {
        publish({ userId, value: entry?.value ?? EMPTY, at: 0, status: "error" })
      }
      throw error
    })
    .finally(() => {
      if (inflight?.promise === promise) inflight = null
    })
  inflight = { userId, promise, controller }
  if (!entry || entry.status === "error") {
    publish({ userId, value: entry?.value ?? EMPTY, at: 0, status: "loading" })
  }
  return promise
}

/**
 * The list, from memory when it is fresh. Rejects only when every retry failed; the next call
 * tries again. For non-React readers such as the command palette.
 */
export function getCachedCategories(): Promise<Category[]> {
  return load()
}

/** Snapshot for a concurrent task read. Never starts or waits for a request. */
export function peekCategories(): readonly Category[] | undefined {
  return snapshot()?.value
}

/**
 * Makes sure a list is on its way: nothing when a fresh one is held, a read when it is missing,
 * old or failed last time. Never rejects — callers fire it when they are about to need the list.
 */
export function ensureCategories(): void {
  void load().catch(() => undefined)
}

/** Reads the list again now, after a category was created, changed or deleted. */
export function reloadCategories(): Promise<Category[]> {
  return load(true)
}

/** Marks the list stale: whoever reads it next sees the old one while it is read again. */
export function invalidateCategories(): void {
  if (entry) entry = { ...entry, at: 0 }
}

/** Apply a confirmed category edit to the current viewer's latest list. */
export function setCachedCategories(next: Category[] | ((current: Category[]) => Category[])): void {
  const userId = viewerId()
  if (!userId) return
  const current = snapshot()
  // A creation can beat the first read. Show confirmed rows while recovering
  // the rest, without reporting a partial list as complete to category filters.
  const edit = typeof next === "function"
  const partial = edit && current?.status !== "ready"
  const refreshing = edit && inflight?.userId === userId
  const value = edit ? next(current?.value ?? EMPTY) : next
  // A repeated confirmation must not cancel the read already recovering the list.
  if (refreshing && value === current?.value) return
  // A single edit cannot renew the full list's TTL if revalidation fails.
  const at = edit ? current?.at ?? 0 : Date.now()
  inflight?.controller.abort()
  inflight = null
  publish({ userId, value: value.filter(isValid), at, status: partial ? "loading" : "ready" })
  if (partial || refreshing) void load(true).catch(() => undefined)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const snapshot = () => {
  const userId = viewerId()
  return entry && entry.userId === userId ? entry : null
}
const serverSnapshot = () => null

// The read starts as soon as the session is restored, before any page mounts; a sign-out drops
// the list so the next account never sees it.
if (typeof window !== "undefined") {
  let epoch = sessionEpoch()
  useAuthStore.subscribe((state, previous) => {
    const newSession = epoch !== sessionEpoch()
    epoch = sessionEpoch()
    const userId = state.user?.userId ?? null
    if (newSession || !state.isAuthenticated || !userId || userId !== previous.user?.userId) {
      viewerGeneration++
      retry.reset()
      inflight?.controller.abort()
      inflight = null
      if (entry) publish(null)
    }
    if (!state.isAuthenticated || !userId) return
    const ready = state.hasRestoredSession && Boolean(state.accessToken)
    const wasReady =
      previous.isAuthenticated && previous.hasRestoredSession && Boolean(previous.accessToken) &&
      (previous.user?.userId ?? null) === userId
    if (ready && (newSession || !wasReady)) ensureCategories()
  })
}

export interface CategoriesState {
  categories: Category[]
  status: CategoryListStatus
  /** Reads the list again now; resolves when it is in (or the read failed). */
  reload: () => Promise<void>
  onCategoryCreated: (category: Category) => Promise<void>
}

/**
 * The viewer's categories for a screen. `enabled` is the screen's "signed in and ready"; while
 * it holds, a missing or old list is read (the held one stays on screen meanwhile).
 */
export function useCategories(enabled: boolean): CategoriesState {
  const current = useSyncExternalStore(subscribe, snapshot, serverSnapshot)

  useEffect(() => {
    if (enabled) ensureCategories()
  }, [enabled])

  const reload = useCallback(async () => {
    try {
      await reloadCategories()
    } catch {
      // The list on screen stays; the next open of New task asks again.
    }
  }, [])

  // A committed POST already contains the category. A second GET can be
  // limited, leaving the selected ID without its label for a full cache TTL.
  // Never apply a late response to another session, even for the same user.
  const generation = viewerGeneration
  const onCategoryCreated = useCallback(async (category: Category) => {
    if (generation !== viewerGeneration) return
    if (!isValid(category)) return reload()
    setCachedCategories(list => {
      if (list.some(c => c.id === category.id)) return list
      return [...list, category].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
    })
  }, [generation, reload])

  return { categories: current?.value ?? EMPTY, status: current?.status ?? "loading", reload, onCategoryCreated }
}

/** Test seam: forget everything between tests. */
export function resetCategoriesCache(): void {
  retry.reset()
  inflight?.controller.abort()
  entry = null
  inflight = null
  for (const listener of listeners) listener()
}
