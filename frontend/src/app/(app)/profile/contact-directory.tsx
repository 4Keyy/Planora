import { useMemo, useRef, useState, type ReactNode } from "react"
import { Search, X } from "lucide-react"
import { useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import { useFriendList } from "@/hooks/use-friends"
import { cn } from "@/lib/utils"
import type { FriendDto, FriendRequestDto, PagedResult } from "@/types/auth"

const scopes = ["All", "Friends", "Incoming", "Outgoing"] as const
type Scope = typeof scopes[number]
type Directory = {
  friends: PagedResult<FriendDto> | null
  incoming: FriendRequestDto[] | undefined
  outgoing: FriendRequestDto[] | null
  changePage: (page: number) => void
}

type Props = Directory & {
  children: (view: Directory & { showIncoming: boolean; showOutgoing: boolean; showFriends: boolean }) => ReactNode
}

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()

// Keep search in this mounted profile only. Neither URLs nor API requests carry the query.
// The shared, session-scoped picker does the cross-page read only for a real name search.
export function ContactDirectory({ friends, incoming, outgoing, changePage, children }: Props) {
  const [scope, setScope] = useState<Scope>("All")
  const reduced = useReducedMotion()
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const input = useRef<HTMLInputElement>(null)
  const term = fold(query.trim())
  const accepted = scope === "All" || scope === "Friends"
  const received = scope === "All" || scope === "Incoming"
  const sent = scope === "All" || scope === "Outgoing"
  const acrossPages = !!(accepted && term && friends && friends.totalCount > friends.items.length)
  const directory = useFriendList(acrossPages)
  const pending = acrossPages && directory.friendStatus !== "ready"
  const people = acrossPages ? directory.friends : friends?.items
  const matches = useMemo(() => {
    if (!term) return { people, incoming, outgoing }
    const words = term.split(/\s+/)
    const includes = (person: FriendRequestDto | FriendDto) => {
      const name = fold([person.firstName, person.lastName].filter(Boolean).join(" "))
      return words.every(word => name.includes(word))
    }
    return {
      people: people?.filter(includes),
      incoming: incoming?.filter(includes),
      outgoing: outgoing?.filter(includes) ?? null,
    }
  }, [term, people, incoming, outgoing])

  const filtered = matches.people ?? []
  const pages = Math.ceil(filtered.length / 10)
  const current = Math.max(1, Math.min(page, pages))
  const results = !term || !friends ? friends : {
    ...friends,
    items: filtered.slice((current - 1) * 10, current * 10),
    pageNumber: current, pageSize: 10, totalCount: filtered.length, totalPages: pages,
    hasPreviousPage: current > 1, hasNextPage: current < pages,
  }
  const total = (accepted && !pending ? filtered.length : 0) +
    (received ? matches.incoming?.length ?? 0 : 0) + (sent ? matches.outgoing?.length ?? 0 : 0)
  const complete = (!accepted || friends) && (!received || incoming) && (!sent || outgoing)
  const partial = acrossPages && !pending && directory.friends.length < (friends?.totalCount ?? 0)
  const updateQuery = (value: string) => { setQuery(value); setPage(1) }
  const clear = () => { updateQuery(""); input.current?.focus() }

  return (
    <>
      <div className="min-w-0 space-y-3">
        <div className="field-shell flex items-center gap-2 rounded-lg border border-line bg-paper pl-4 pr-1 text-ink-muted focus-within:text-ink">
          <Search size={17} className="shrink-0" aria-hidden />
          <input ref={input} type="search" autoComplete="off" spellCheck={false} maxLength={201}
            className="field-naked min-h-12 min-w-0 flex-1 bg-transparent text-body-sm font-medium text-ink [&::-webkit-search-cancel-button]:hidden"
            aria-label="Search friends and requests by name" placeholder="Search by name"
            value={query} onChange={event => updateQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing && query) {
                event.preventDefault()
                event.stopPropagation()
                clear()
              }
            }} />
          {query && <button type="button" className="grid h-11 w-11 shrink-0 place-items-center rounded-full transition-[color,background-color,transform] duration-fast hover:bg-paper-sunken hover:text-ink motion-safe:active:scale-95 motion-reduce:transition-none"
            aria-label="Clear contact search" onClick={clear}><X size={17} aria-hidden /></button>}
        </div>
        <div role="group" aria-label="Contact filters"
          className="grid grid-cols-2 gap-1 rounded-xl bg-paper-sunken p-1 sm:grid-cols-4">
          {scopes.map((label, index) => {
            const count = [null, friends?.totalCount, incoming?.length, outgoing?.length][index]
            return (
              <button type="button" key={label} aria-pressed={scope === label}
                aria-label={count == null ? label : `${label} ${count}`}
                onClick={() => { setScope(label); setPage(1) }}
                className={cn("relative flex min-h-11 flex-wrap items-center justify-center gap-1.5 rounded-lg px-1 text-caption font-bold transition-[background-color,color,transform] duration-fast motion-safe:active:scale-[.98] motion-reduce:transition-none",
                  scope === label ? "text-ink" : "text-ink-muted hover:bg-paper/60 hover:text-ink")}>
                {scope === label && <motion.span layoutId="profile-directory-scope" aria-hidden
                  transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34 }}
                  className="pointer-events-none absolute inset-0 rounded-lg border border-line-strong bg-paper shadow-sm" />}
                <span className="relative">{label}</span>
                {count != null && <span className={cn("relative rounded-full px-1.5 py-0.5 tabular-nums transition-colors duration-base motion-reduce:transition-none",
                  label === "Incoming" && count > 0 ? "bg-ink text-paper" : "text-ink-muted")}>{count}</span>}
              </button>
            )
          })}
        </div>
        <div role="status" className="px-1 text-caption font-semibold tabular-nums text-ink-muted empty:hidden">
          {pending ? directory.friendStatus === "error" ? (
            <button type="button" className="min-h-11 text-accent underline" onClick={directory.retryFriends}>
              Couldn’t search all friends. Retry search
            </button>
          ) : "Searching all friends…"
            : term && complete ? (total ? `${total} ${total === 1 ? "match" : "matches"}` : "No matching contacts") : null}
          {partial && <span> · Searched {directory.friends.length} of {friends?.totalCount} friends.</span>}
        </div>
      </div>
      {children({
        friends: results, incoming: matches.incoming, outgoing: matches.outgoing,
        changePage: term ? setPage : changePage,
        showIncoming: received && (!term || !matches.incoming || matches.incoming.length > 0),
        showOutgoing: sent && (!term || !matches.outgoing || matches.outgoing.length > 0),
        showFriends: accepted && !pending && (!term || !friends || filtered.length > 0),
      })}
    </>
  )
}
