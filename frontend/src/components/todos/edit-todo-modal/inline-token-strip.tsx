"use client"

import { useRef, type RefObject, type ReactNode } from "react"
import { Calendar } from "lucide-react"
import { PriorityPopover }   from "./popovers/priority"
import { DatePopover }       from "./popovers/date"
import { CategoryPopover }   from "./popovers/category"
import { VisibilityPopover } from "./popovers/visibility"
import { RedactionBadge } from "@/components/ui/redaction-badge"
import { ICON_MAP }          from "@/lib/icon-map"
import type { CategoryListStatus } from "@/hooks/use-categories"
import { Category }          from "@/types/category"
import type { FriendList } from "@/hooks/use-friends"
import {
  getPriorityColor,
  getPriorityLabel,
  formatDueRange,
  formatRelativeDay,
} from "./utils"

type OpenPopover = "priority" | "date" | "category" | "visibility" | null

interface InlineTokenStripProps {
  priority: string
  onPriorityChange: (v: string) => void
  dueDate: string
  dueDateStart: string
  onDueRangeChange: (start: string | null, end: string | null) => void
  categoryId: string | null
  activeCat: Category | undefined
  categoryPlaceholder: string
  onCategoryChange: (v: string | null) => void
  categories: Category[]
  categoryStatus: CategoryListStatus
  retryCategories: () => void
  onCreateCategory: (created: Category) => Promise<void>
  canEditCategory: boolean
  authorCategoryName?: string | null
  authorCategoryColor?: string | null
  authorCategoryIcon?: string | null
  isOwner: boolean
  visMode: "private" | "friends"
  onVisModeChange: (v: "private" | "friends") => void
  sharedIds: string[]
  onSharedIdsChange: (ids: string[]) => void
  /** Shared with every accepted friend (the server's `IsPublic`), rather than with named people. */
  allFriends: boolean
  /** The circle an All friends task was frozen with, when known. */
  allFriendsIds?: readonly string[] | null
  friendList: FriendList
  openPopover: OpenPopover
  setOpenPopover: (v: OpenPopover) => void
}

function Dot() {
  return (
    <div style={{
      width: 3, height: 3, borderRadius: "50%", background: "var(--pl-gray-300)",
      flexShrink: 0, marginLeft: 2, marginRight: 2,
    }} />
  )
}

interface InlineTokenProps {
  onClick: () => void
  isOpen: boolean
  /** Content rendered *inside* the <button> — must contain no interactive elements */
  label: ReactNode
  /** Popover rendered as a sibling of <button>, outside it */
  popover?: ReactNode
  containerRef: RefObject<HTMLDivElement | null>
  /** Locked for this viewer: shown muted (still opens a read-only popover on click). */
  muted?: boolean
}

function InlineToken({ onClick, isOpen, label, popover, containerRef, muted }: InlineTokenProps) {
  return (
    <div ref={containerRef as RefObject<HTMLDivElement>} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={onClick}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-disabled={muted || undefined}
        style={{
          display: "flex", alignItems: "center", gap: 5,
          padding: "5px 10px", borderRadius: 9, border: "none",
          cursor: muted ? "default" : "pointer",
          background: isOpen ? "var(--pl-paper-sunken)" : "transparent",
          color: isOpen ? "var(--pl-ink)" : "var(--pl-ink-muted)",
          opacity: muted ? 0.45 : 1,
          fontSize: 12, fontWeight: 700, letterSpacing: "-0.005em",
          whiteSpace: "nowrap",
          transition: "background 120ms, color 120ms, opacity 120ms",
        }}
        onMouseEnter={(e) => { if (!isOpen && !muted) (e.currentTarget as HTMLButtonElement).style.background = "var(--pl-gray-100)" }}
        onMouseLeave={(e) => { if (!isOpen) (e.currentTarget as HTMLButtonElement).style.background = "transparent" }}
      >
        {label}
      </button>
      {/* Popover lives outside the button to avoid <button> nesting */}
      {popover}
    </div>
  )
}

export function InlineTokenStrip({
  priority, onPriorityChange,
  dueDate, dueDateStart, onDueRangeChange,
  categoryId, activeCat, categoryPlaceholder, onCategoryChange, categories, categoryStatus,
  retryCategories, onCreateCategory, canEditCategory,
  authorCategoryName, authorCategoryColor, authorCategoryIcon,
  isOwner,
  visMode, onVisModeChange, sharedIds, onSharedIdsChange, allFriends, allFriendsIds, friendList,
  openPopover, setOpenPopover,
}: InlineTokenStripProps) {
  const priorityRef   = useRef<HTMLDivElement>(null)
  const dateRef       = useRef<HTMLDivElement>(null)
  const categoryRef   = useRef<HTMLDivElement>(null)
  const visibilityRef = useRef<HTMLDivElement>(null)

  const toggle = (key: OpenPopover) =>
    setOpenPopover(openPopover === key ? null : key)
  const close = () => setOpenPopover(null)

  // Priority / due date / visibility are the OWNER's settings — a non-owner viewer sees them
  // muted and can open a read-only preview but cannot change them. The category token is the
  // one exception: a viewer may set their OWN category on a shared task (canEditCategory).
  const ownerLocked    = !isOwner
  const categoryLocked = !canEditCategory

  const priorityColor = getPriorityColor()
  const priorityLabel = getPriorityLabel(priority)

  const CatIcon        = activeCat?.icon ? (ICON_MAP[activeCat.icon] ?? null) : null
  const AuthorCatIcon  = authorCategoryIcon ? (ICON_MAP[authorCategoryIcon] ?? null) : null
  const showAuthorHint = !categoryId && !isOwner && !!authorCategoryName
  /*
   * Four states, each saying exactly what the save will write. "All friends" is its own
   * state (the server's `IsPublic`), never "public" — every accepted friend is still a
   * circle the owner chose. Friends mode with nobody picked and not all friends is
   * nobody yet: it saves as private, so it must not claim anyone can see it. The token
   * used to print "all friends" there, which described a reach the save never gave.
   */
  const visLabel = visMode === "private"
    ? "private"
    : allFriends
      ? "all friends"
      : sharedIds.length > 0
        ? `shared · ${sharedIds.length}`
        : "nobody yet"

  return (
    // From `sm` up this is a single non-wrapping row: the right-anchored visibility
    // token is fixed-width (private ⇄ shared · N) so nothing reflows. On phones the
    // four tokens cannot fit one ~280px line, so the row WRAPS instead of overflowing
    // the modal and clipping the visibility token off the right edge.
    <div
      className="flex flex-wrap items-center gap-x-0 gap-y-1.5 sm:flex-nowrap sm:gap-y-0"
      style={{ minWidth: 0 }}
    >

      {/* ── Priority token ── */}
      <InlineToken
        onClick={() => toggle("priority")}
        muted={ownerLocked}
        isOpen={openPopover === "priority"}
        containerRef={priorityRef}
        label={
          <>
            <div style={{ width: 6, height: 6, borderRadius: "50%", background: priorityColor, flexShrink: 0 }} />
            {priorityLabel}
          </>
        }
        popover={
          <PriorityPopover
            open={openPopover === "priority"}
            onClose={close}
            value={priority}
            onChange={(v) => { onPriorityChange(v); close() }}
            containerRef={priorityRef as RefObject<HTMLElement | null>}
            readOnly={ownerLocked}
          />
        }
      />

      <Dot />

      {/* ── Date token ── */}
      <InlineToken
        onClick={() => toggle("date")}
        muted={ownerLocked}
        isOpen={openPopover === "date"}
        containerRef={dateRef}
        label={
          <>
            <Calendar size={14} strokeWidth={1.4} />
            {dueDate ? (
              <>
                {formatDueRange(dueDateStart, dueDate)}
                <span style={{ color: "var(--pl-ink-subtle)", fontWeight: 600, marginLeft: 2 }}>
                  · {formatRelativeDay(dueDate)}
                </span>
              </>
            ) : (
              "Due date"
            )}
          </>
        }
        popover={
          <DatePopover
            open={openPopover === "date"}
            onClose={close}
            start={dueDateStart}
            end={dueDate}
            onChange={onDueRangeChange}
            containerRef={dateRef as RefObject<HTMLElement | null>}
            readOnly={ownerLocked}
          />
        }
      />

      <Dot />

      {/* ── Category token ── */}
      <InlineToken
        onClick={() => toggle("category")}
        muted={categoryLocked}
        isOpen={openPopover === "category"}
        containerRef={categoryRef}
        label={
          activeCat ? (
            /* Viewer's own category — normal style */
            <>
              <div style={{
                width: 14, height: 14, borderRadius: 3, flexShrink: 0,
                background: activeCat.color ? `${activeCat.color}22` : "var(--pl-line)",
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>
                {CatIcon && <CatIcon size={9} color={activeCat.color ?? "var(--pl-ink-muted)"} />}
              </div>
              {activeCat.name}
            </>
          ) : showAuthorHint ? (
            /* Owner has a category, viewer doesn't — show as semi-transparent hint */
            <>
              <div style={{
                width: 14, height: 14, borderRadius: 3, flexShrink: 0, opacity: 0.5,
                background: authorCategoryColor ? `${authorCategoryColor}22` : "var(--pl-line)",
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>
                {AuthorCatIcon && (
                  <AuthorCatIcon size={9} color={authorCategoryColor ?? "var(--pl-ink-muted)"} />
                )}
              </div>
              <span style={{ opacity: 0.55, fontStyle: "italic" }}>
                Author · {authorCategoryName}
              </span>
            </>
          ) : (
            <span style={{ color: "var(--pl-ink-subtle)" }}>{categoryPlaceholder}</span>
          )
        }
        popover={
          <CategoryPopover
            open={openPopover === "category"}
            onClose={close}
            value={categoryId}
            onChange={onCategoryChange}
            categories={categories}
            status={categoryStatus}
            onRetry={retryCategories}
            onCreateCategory={onCreateCategory}
            containerRef={categoryRef as RefObject<HTMLElement | null>}
            canEdit={canEditCategory}
          />
        }
      />

      {/* ── Visibility token (pushed right on sm+, inline on phones) ── */}
      <div className="sm:ml-auto">
        <InlineToken
          onClick={() => toggle("visibility")}
          muted={ownerLocked}
          isOpen={openPopover === "visibility"}
          containerRef={visibilityRef}
          label={
            <>
              {/*
               * The arc, on the control that changes it.
               *
               * A padlock and a globe are two pictures of two states; the ring is one
               * picture of a scale, and it MOVES when the audience does — the cut
               * opens and closes over 220ms, which is legible in peripheral vision
               * before either word has been read. That is BLUEPRINT moment 7, and it
               * belongs here rather than beside the title: the mark should sit on the
               * thing you press to change it, not on a second, static copy of the
               * same fact somewhere else on the screen.
               */}
              <RedactionBadge
                // Nobody picked yet is private in fact, so it is drawn private; all friends
                // is the widest open cut; a named share opens by its count.
                audience={
                  visMode === "private" || (!allFriends && sharedIds.length === 0)
                    ? "private"
                    : allFriends
                      ? "public"
                      : "shared"
                }
                viewerCount={allFriends || sharedIds.length === 0 ? undefined : sharedIds.length}
                size="sm"
                showLabel={false}
              />
              {/* Fixed width so changing the audience never reflows the row. Sized for
                  the longest of the three labels, "all friends". */}
              <span style={{ display: "inline-block", minWidth: 72, textAlign: "left" }}>{visLabel}</span>
            </>
          }
          popover={
            <VisibilityPopover
              open={openPopover === "visibility"}
              onClose={close}
              mode={visMode}
              onModeChange={onVisModeChange}
              sharedIds={sharedIds}
              onSharedIdsChange={onSharedIdsChange}
              friendList={friendList}
              containerRef={visibilityRef as RefObject<HTMLElement | null>}
              readOnly={ownerLocked}
              allFriends={allFriends}
            allFriendsIds={allFriendsIds}
            />
          }
        />
      </div>
    </div>
  )
}
