import { friendListRetry as retry, friendViewerId as viewerId } from "@/hooks/use-friends"
import { api } from "@/lib/api"
import { waitForRetry } from "@/lib/retry-delay"
import { sessionEpoch } from "@/lib/session-epoch"

/** Profile pagination and the picker share a deadline, not rows or retry budgets. */
export async function readProfileConnections(
  query: { pageNumber: number; pageSize: number } | { incoming: boolean },
  signal: AbortSignal,
) {
  const generation = sessionEpoch()
  const viewer = viewerId()
  const current = () => !signal.aborted && generation === sessionEpoch() && viewer === viewerId()
  while (retry.isWaiting()) await waitForRetry(retry.remainingMs(), signal)
  if (!current()) throw new DOMException("Profile read superseded", "AbortError")
  try {
    if ("incoming" in query) return await api.get("/friendships/requests", { params: query, signal })
    return await api.get("/friendships", { params: query, signal })
  } catch (error) {
    if (current()) retry.delay(error, 0)
    throw error
  }
}
