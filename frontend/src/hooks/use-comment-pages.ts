import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { fetchComments } from "@/lib/api"
import type { TodoComment } from "@/types/todo"

const COMMENT_PAGE_SIZE = 50

type CommentPage = Awaited<ReturnType<typeof fetchComments>>
interface Timeline extends CommentPage {
  // Rows fetched consecutively from page one. Posts and live tail reads can add
  // visible rows beyond a gap, so items.length alone cannot locate the next page.
  prefixLength: number
}

export function useCommentPages(todoId: string, silent = false) {
  const [timeline, setTimeline] = useState<Timeline>({ items: [], totalCount: 0, prefixLength: 0 })
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const generation = useRef(0)
  const knownTotal = useRef(0)
  useLayoutEffect(() => { knownTotal.current = timeline.totalCount }, [timeline.totalCount])
  useEffect(() => () => { generation.current++ }, [])

  const readPage = useCallback((page: number) => silent
    ? fetchComments(todoId, page, COMMENT_PAGE_SIZE, { silent: true })
    : fetchComments(todoId, page, COMMENT_PAGE_SIZE), [todoId, silent])

  const load = useCallback(async function loadPage(page: number, replace: boolean, onLoaded?: () => void): Promise<void> {
    if (replace) generation.current++
    const current = generation.current
    const totalAtStart = knownTotal.current
    setPending(true)
    try {
      const { items = [], totalCount = 0 } = await readPage(page)
      if (current !== generation.current) return
      // An unseen deletion moved the boundary. The missing row can now be on a
      // previously read page, so establish a fresh prefix before continuing.
      if (!replace && totalCount < totalAtStart) return await loadPage(1, true)
      setTimeline(prev => {
        if (replace) return { items, totalCount, prefixLength: items.length }
        const offset = (page - 1) * COMMENT_PAGE_SIZE
        const ids = new Set(items.map(c => c.id))
        const before = prev.items.slice(0, offset).filter(c => !ids.has(c.id))
        const tail = prev.items.slice(offset).filter(c => !ids.has(c.id))
        const merged = [...before, ...items, ...tail]
        return {
          items: merged,
          totalCount: Math.max(totalCount, prev.totalCount),
          prefixLength: before.length + items.length,
        }
      })
      onLoaded?.()
    } catch {
      // Leave the prefix in place so the same click retries the failed page.
    } finally {
      if (current === generation.current) {
        setPending(false)
        setLoading(false)
      }
    }
  }, [readPage])

  const reload = useCallback((onLoaded?: () => void) => load(1, true, onLoaded), [load])
  const loadMore = () => load(Math.floor(timeline.prefixLength / COMMENT_PAGE_SIZE) + 1, false)

  const readLatest = useCallback(async (): Promise<CommentPage | undefined> => {
    const current = generation.current
    const lastPage = (count: number) => Math.max(1, Math.ceil(count / COMMENT_PAGE_SIZE))
    const requested = lastPage(knownTotal.current)
    const first = await readPage(requested)
    if (current !== generation.current) return
    if (first.totalCount < knownTotal.current) {
      await reload()
      return
    }
    // A burst can fill the previous tail and start a new page in the same notification.
    const last = lastPage(first.totalCount)
    if (requested === last) return first
    const tail = await readPage(last)
    if (current !== generation.current) return
    return { items: [...first.items, ...tail.items], totalCount: tail.totalCount }
  }, [readPage, reload])

  const addPosted = (comment: TodoComment) => setTimeline(prev => {
    if (prev.items.some(c => c.id === comment.id)) return prev
    return { ...prev, items: [...prev.items, comment], totalCount: prev.totalCount + 1 }
  })

  const remove = (id: string) => {
    // An in-flight response used offsets from before the deletion.
    generation.current++
    setPending(false)
    setTimeline(prev => {
      const index = prev.items.findIndex(c => c.id === id)
      if (index < 0) return prev
      return {
        items: prev.items.filter(c => c.id !== id),
        totalCount: prev.totalCount - 1,
        prefixLength: prev.prefixLength - (index < prev.prefixLength ? 1 : 0),
      }
    })
  }

  return {
    items: timeline.items, totalCount: timeline.totalCount, hasMore: timeline.items.length < timeline.totalCount,
    loading, pending, readLatest, reload, loadMore, setTimeline, addPosted, remove,
  }
}
