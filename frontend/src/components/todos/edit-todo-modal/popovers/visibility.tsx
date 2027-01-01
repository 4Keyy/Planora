"use client"

import { RefObject } from "react"
import { Popover, PopoverHeader } from "../popover"
import { AudienceMap } from "@/components/todos/audience/audience-map"
import type { FriendList } from "@/hooks/use-friends"

/**
 * Who can see a task: the audience map (`components/todos/audience`) — the landing page's circle
 * with the owner's friends in its seats — in a popover under the task editor's visibility token
 * and under the New task panel's Share plate, and always open in the sidebar of a task's own page.
 *
 * It replaced a Private/Friends switch over a list of check-boxes. The audience it edits, and the
 * callbacks it edits it through, are unchanged.
 */

interface AudienceProps {
  mode: "private" | "friends"
  onModeChange: (m: "private" | "friends") => void
  sharedIds: string[]
  onSharedIdsChange: (ids: string[]) => void
  friendList: FriendList
  /** A non-owner viewer: shown as it is, nothing can be changed. */
  readOnly?: boolean
  /** Shared with every accepted friend rather than with the people chosen. */
  allFriends?: boolean
  /** The circle an All friends task was frozen with, when known. */
  allFriendsIds?: readonly string[] | null
}

interface VisibilityPopoverProps extends AudienceProps {
  open: boolean
  onClose: () => void
  containerRef: RefObject<HTMLElement | null>
  align?: "left" | "right" | "center"
  /** Viewport-fixed, for a popover in normal page flow (the New task panel). */
  portal?: boolean
  /**
   * The "Share with" chips under the map. The New task panel leaves them out: the map is the
   * whole control there, its seats the buttons.
   */
  chips?: boolean
}

export function VisibilityPopover({
  open,
  onClose,
  containerRef,
  align = "right",
  portal = false,
  chips = true,
  ...audience
}: VisibilityPopoverProps) {
  const { friendStatus, friends } = audience.friendList
  const count = audience.allFriends ? null : audience.mode === "private" ? 0 : audience.sharedIds.length
  const selection = friendStatus === "ready" ? `${count} of ${friends.length}` : `${count} selected`
  return (
    <Popover open={open} onClose={onClose} label="Task access" width={368} align={align} containerRef={containerRef} portal={portal}>
      <PopoverHeader
        label="Task access"
        sub={
          <span className="text-caption font-semibold text-ink-muted">
            {count === null ? "all friends" : count === 0 ? "only you" : selection}
          </span>
        }
      />
      <div className="p-3">
        <AudienceContent audience={audience} size="popover" chips={chips} />
      </div>
    </Popover>
  )
}

interface VisibilityPanelProps extends AudienceProps {
  /** Kept for callers: the page's sidebar renders its own label above the panel. */
  headless?: boolean
}

/** The same map, always open, for the sidebar of a task's own page. */
export function VisibilityPanel({ headless: _headless, ...audience }: VisibilityPanelProps) {
  return (
    <div className="p-3">
      <AudienceContent audience={audience} size="page" />
    </div>
  )
}

function AudienceContent({ audience, size, chips }: {
  audience: AudienceProps
  size: "page" | "popover"
  chips?: boolean
}) {
  const { friendList, ...map } = audience
  const { friends, friendStatus, retryFriends } = friendList
  // The owner's private circle is never resolved through the viewer's friend list.
  if (friendStatus !== "ready" && !(map.readOnly && map.allFriends)) {
    return (
      <div className="flex min-h-80 flex-col items-center justify-center gap-2 text-body font-semibold text-ink-muted">
        <p role="status">{friendStatus === "loading" ? "Loading friends…" : "Couldn’t load friends."}</p>
        {friendStatus === "error" && (
          <button
            type="button"
            onClick={retryFriends}
            className="min-h-11 rounded-full px-4 text-ink transition-colors duration-fast hover:bg-ink/5 active:bg-line"
          >
            Retry friends
          </button>
        )}
      </div>
    )
  }
  return <AudienceMap {...map} allFriends={map.allFriends ?? false} friends={friends} size={size} chips={chips} />
}
