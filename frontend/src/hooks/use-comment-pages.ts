import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { sessionSignal } from "@/lib/session-epoch"
import { fetchComments } from "@/lib/api"
import type { TodoComment } from "@/types/todo"

const COMMENT_PAGE_SIZE = 50

type CommentPage = Awaited<ReturnType<typeof fetchComments>>
interface CommentRefresh extends CommentPage {
  livePages: number[]
  // Present for a fresh snapshot of the opened pages. A tail alone is only a delta.
  prefixLength?: number
  isCurrent: () => boolean
}
const lastPage = (count: number) => Math.max(1, Math.ceil(count / COMMENT_PAGE_SIZE))
interface PageReads {
  pending: number
  latest?: { order: number; page: CommentPage }
}
interface Timeline extends CommentPage {
  // Previously displayed live pages can sit beyond one or more unloaded gaps.
  livePages?: number[]
  // An empty response is a successful read. Local posts alone don't establish the history.
  firstPage: "loading" | "failed" | "ready"
  // Rows fetched consecutively from page one. Posts and live tail reads can add
  // visible rows beyond a gap, so items.length alone cannot locate the next page.
  prefixLength: number
}

function mergePage(prev: Timeline, page: number, { items, totalCount }: CommentPage): Timeline {
  const offset = (page - 1) * COMMENT_PAGE_SIZE
  const ids = new Set(items.map(c => c.id))
  const before = prev.items.slice(0, offset).filter(c => !ids.has(c.id))
  const tail = prev.items.slice(offset).filter(c => !ids.has(c.id))
  return {
    livePages: prev.livePages,
    items: [...before, ...items, ...tail],
    totalCount: Math.max(totalCount, prev.totalCount),
    prefixLength: before.length + items.length,
    firstPage: "ready",
  }
}

export function useCommentPages(todoId: string, silent = false) {
  const [timeline, setTimeline] = useState<Timeline>({ items: [], totalCount: 0, prefixLength: 0, firstPage: "loading" })
  const [pending, setPending] = useState(false)
  const generation = useRef(0)
  const known = useRef(timeline)
  useLayoutEffect(() => { known.current = timeline }, [timeline])
  const session = sessionSignal()
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = !session.aborted
    const retire = () => {
      mounted.current = false
      generation.current += 1
    }
    session.addEventListener("abort", retire, { once: true })
    return () => {
      session.removeEventListener("abort", retire)
      retire()
    }
  }, [session, todoId])

  // A page click or initial load can overlap a room refresh of the same page. Reuse
  // the newest successful response for both callers so pagination still advances.
  // Retain results only while requests overlap, never across generations.
  const reads = useRef(new Map<string, PageReads>())
  const sequence = useRef(0)
  const latestTail = useRef(0)
  const readPage = useCallback(async (page: number, order: number) => {
    const key = `${generation.current}:${page}`
    const group: PageReads = reads.current.get(key) ?? { pending: 0 }
    reads.current.set(key, group)
    group.pending++
    try {
      const result = await (silent
        ? fetchComments(todoId, page, COMMENT_PAGE_SIZE, { silent: true })
        : fetchComments(todoId, page, COMMENT_PAGE_SIZE))
      if (!group.latest || order > group.latest.order) group.latest = { order, page: result }
      return group.latest.page
    } finally {
      if (--group.pending === 0) reads.current.delete(key)
    }
  }, [todoId, silent])

  const load = useCallback(async function loadPage(page: number, replace: boolean, onLoaded?: () => void): Promise<void> {
    // A save can settle after the branch has closed or the account has changed.
    if (!mounted.current || session.aborted) return
    if (replace) generation.current++
    const current = generation.current
    const totalAtStart = known.current.totalCount
    setPending(true)
    try {
      const { items = [], totalCount = 0 } = await readPage(page, ++sequence.current)
      if (current !== generation.current) return
      // An unseen deletion moved the boundary. The missing row can now be on a
      // previously read page, so establish a fresh prefix before continuing.
      if (!replace && totalCount < totalAtStart) return await loadPage(1, true)
      setTimeline(prev => replace && prev.firstPage === "ready"
        ? { items, totalCount, prefixLength: items.length, firstPage: "ready" }
        : mergePage(prev, page, { items, totalCount }))
      onLoaded?.()
    } catch {
      // Never replace a successful read with an error from a refresh or an older request.
      if (current === generation.current && replace) {
        setTimeline(prev => prev.firstPage === "loading" ? { ...prev, firstPage: "failed" } : prev)
      }
    } finally {
      if (current === generation.current) setPending(false)
    }
  }, [readPage, session])

  const reload = useCallback((onLoaded?: () => void) => load(1, true, onLoaded), [load])
  const loadMore = () => load(Math.floor(timeline.prefixLength / COMMENT_PAGE_SIZE) + 1, false)

  const invalidateRefresh = useCallback(() => { latestTail.current = ++sequence.current }, [])

  const readLatest = useCallback(async (reconcile = false): Promise<CommentRefresh | undefined> => {
    if (!mounted.current || session.aborted) return
    const current = generation.current
    const order = ++sequence.current
    const isCurrent = () => current === generation.current && order >= latestTail.current
    const opened = known.current
    const requested = lastPage(opened.totalCount)
    const first = await readPage(requested, order)
    if (!isCurrent()) return
    const last = lastPage(first.totalCount)
    // A replacement on the last page can mask an earlier removal at the same count.
    // Include all opened pages on the backstop poll or a room edit/removal. Don't
    // fetch a gap between the contiguous prefix and a separately visible live tail.
    const changedBoundary = !reconcile && requested > 1 && first.totalCount === opened.totalCount &&
      opened.items.length === opened.totalCount && first.items.some((row, i) =>
        opened.items[(requested - 1) * COMMENT_PAGE_SIZE + i]?.id !== row.id)
    if (opened.firstPage === "ready" && (reconcile || changedBoundary)) {
      const end = Math.min(last, lastPage(opened.prefixLength))
      const pages = new Set([...(opened.livePages ?? []), requested, last])
      for (let page = 1; page <= end; page++) pages.add(page)
      const items: TodoComment[] = []
      const livePages: number[] = []
      let prefixLength = 0
      for (const page of [...pages].filter(p => p <= last).sort((a, b) => a - b)) {
        const part = page === requested ? first : await readPage(page, order)
        const offset = (page - 1) * COMMENT_PAGE_SIZE
        const expected = Math.min(COMMENT_PAGE_SIZE, first.totalCount - offset)
        if (!isCurrent() || part.totalCount !== first.totalCount || part.items.length !== expected) return
        if (offset === prefixLength) prefixLength += part.items.length
        else livePages.push(page)
        items.push(...part.items)
      }
      // Offset pagination isn't a database snapshot. Never commit a mixed window
      // with duplicate rows or a missing boundary. The next poll will retry it.
      if (opened.prefixLength < known.current.prefixLength || new Set(items.map(item => item.id)).size !== items.length) return
      latestTail.current = order
      return { items, totalCount: first.totalCount, prefixLength, livePages, isCurrent }
    }
    if (first.totalCount < known.current.totalCount) {
      await reload()
      return
    }
    // A room event or poll can be the first successful read. Record the contiguous
    // prefix even if the separate request for the newest page subsequently fails.
    if (requested === 1) {
      setTimeline(prev => prev.firstPage === "ready" ? prev : mergePage(prev, 1, first))
    }
    // A burst can fill the previous tail and start a new page in the same notification.
    if (requested === last) {
      latestTail.current = order
      return { ...first, livePages: [requested], isCurrent }
    }
    const tail = await readPage(last, order)
    if (!isCurrent()) return
    if (tail.totalCount < first.totalCount) {
      await reload()
      return
    }
    latestTail.current = order
    return { items: [...first.items, ...tail.items], totalCount: tail.totalCount, livePages: [requested, last], isCurrent }
  }, [readPage, reload, session])

  const addPosted = (comment: TodoComment) => setTimeline(prev => {
    if (prev.items.some(c => c.id === comment.id)) return prev
    return { ...prev, items: [...prev.items, comment], totalCount: prev.totalCount + 1 }
  })

  const remove = useCallback((id: string) => {
    // An in-flight response used offsets from before the deletion.
    generation.current++
    setPending(false)
    setTimeline(prev => {
      const index = prev.items.findIndex(c => c.id === id)
      if (index < 0) return prev
      return {
        ...prev,
        items: prev.items.filter(c => c.id !== id),
        totalCount: prev.totalCount - 1,
        prefixLength: prev.prefixLength - (index < prev.prefixLength ? 1 : 0),
      }
    })
  }, [])

  return {
    items: timeline.items, totalCount: timeline.totalCount, hasMore: timeline.items.length < timeline.totalCount,
    loading: timeline.firstPage === "loading", initialReadFailed: timeline.firstPage === "failed",
    pending, readLatest, reload, loadMore, setTimeline, addPosted, remove, invalidateRefresh,
  }
}
