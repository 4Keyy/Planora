"use client"

import { useRef, type RefObject, type ReactNode } from "react"
import { Calendar, Lock, ChevronDown, UsersRound } from "lucide-react"
import { PriorityPopover }   from "./popovers/priority"
import { DateCalendar }      from "./popovers/date"
import { CategoryPopover }   from "./popovers/category"
import { VisibilityPanel } from "./popovers/visibility"
import { ICON_MAP }          from "@/lib/icon-map"
import type { CategoryListStatus } from "@/hooks/use-categories"
import { Category }          from "@/types/category"
import type { FriendList } from "@/hooks/use-friends"
import {
  getPriorityColor,
  getPriorityLabel,
  formatDueRange,
  formatRelativeDay,
  dueRangeDays,
} from "./utils"

type OpenPopover = "priority" | "date" | "category" | "visibility" | null

interface PageMetaPanelProps {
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

/** Small uppercase section label. */
function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 7, paddingLeft: 2 }}>
      <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--pl-ink-muted)" }}>
        {children}
      </span>
      {action}
    </div>
  )
}

interface MetaButtonProps {
  onClick: () => void
  isOpen: boolean
  muted?: boolean
  label: ReactNode
  popover?: ReactNode
  containerRef: RefObject<HTMLDivElement | null>
}

/** A full-width row button (the vertical-panel cousin of the modal's InlineToken). */
function MetaButton({ onClick, isOpen, muted, label, popover, containerRef }: MetaButtonProps) {
  return (
    <div ref={containerRef as RefObject<HTMLDivElement>} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={onClick}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-disabled={muted || undefined}
        style={{
          width: "100%", display: "flex", alignItems: "center", gap: 8,
          minHeight: 44, padding: "9px 11px", borderRadius: 12,
          border: `1px solid ${isOpen ? "var(--pl-line)" : "var(--pl-line)"}`,
          cursor: muted ? "default" : "pointer",
          background: isOpen ? "var(--pl-paper-sunken)" : "var(--pl-paper)",
          color: "var(--pl-ink)", textAlign: "left",
          opacity: muted ? 0.5 : 1,
          fontSize: 14, fontWeight: 700, letterSpacing: "-0.005em",
          transition: "background 120ms, border-color 120ms",
        }}
        onMouseEnter={(e) => { if (!muted) (e.currentTarget as HTMLButtonElement).style.background = "var(--pl-paper-sunken)" }}
        onMouseLeave={(e) => { if (!isOpen) (e.currentTarget as HTMLButtonElement).style.background = "var(--pl-paper)" }}
      >
        {label}
        <ChevronDown size={13} strokeWidth={2} color="var(--pl-ink-subtle)" style={{ marginLeft: "auto", flexShrink: 0, transition: "transform 160ms", transform: isOpen ? "rotate(180deg)" : "none" }} />
      </button>
      {popover}
    </div>
  )
}

/**
 * Vertical task-meta panel for the branch PAGE's left sidebar. Same controls as the modal's
 * horizontal InlineTokenStrip — priority, due date, category, visibility — but laid out to fill the
 * page's empty left column, with the **due-date calendar always open** so the date is set in one
 * click without a popover. Compact width so the branch keeps the room.
 */
export function PageMetaPanel({
  priority, onPriorityChange,
  dueDate, dueDateStart, onDueRangeChange,
  categoryId, activeCat, categoryPlaceholder, onCategoryChange, categories, categoryStatus,
  retryCategories, onCreateCategory, canEditCategory,
  authorCategoryName, authorCategoryColor, authorCategoryIcon,
  isOwner,
  visMode, onVisModeChange, sharedIds, onSharedIdsChange, allFriends, allFriendsIds, friendList,
  openPopover, setOpenPopover,
}: PageMetaPanelProps) {
  const priorityRef   = useRef<HTMLDivElement>(null)
  const categoryRef   = useRef<HTMLDivElement>(null)

  const toggle = (key: OpenPopover) => setOpenPopover(openPopover === key ? null : key)
  const close = () => setOpenPopover(null)

  const ownerLocked    = !isOwner
  const categoryLocked = !canEditCategory

  const priorityColor = getPriorityColor()
  const priorityLabel = getPriorityLabel(priority)

  const CatIcon        = activeCat?.icon ? (ICON_MAP[activeCat.icon] ?? null) : null
  const AuthorCatIcon  = authorCategoryIcon ? (ICON_MAP[authorCategoryIcon] ?? null) : null
  const showAuthorHint = !categoryId && !isOwner && !!authorCategoryName

  const dateClearable = (!!dueDate || !!dueDateStart) && !ownerLocked
  const isRange = !!dueDate && !!dueDateStart && dueDateStart !== dueDate
  const rangeDays = isRange ? dueRangeDays(dueDateStart, dueDate) : 0

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>

      {/* ── Priority ── */}
      <div>
        <SectionLabel>Priority</SectionLabel>
        <MetaButton
          onClick={() => toggle("priority")}
          isOpen={openPopover === "priority"}
          muted={ownerLocked}
          containerRef={priorityRef}
          label={
            <>
              <div style={{ width: 8, height: 8, borderRadius: "50%", background: priorityColor, flexShrink: 0 }} />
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
              align="center"
            />
          }
        />
      </div>

      {/* ── Category ── */}
      <div>
        <SectionLabel>Category</SectionLabel>
        <MetaButton
          onClick={() => toggle("category")}
          isOpen={openPopover === "category"}
          muted={categoryLocked}
          containerRef={categoryRef}
          label={
            activeCat ? (
              <>
                <div style={{
                  width: 16, height: 16, borderRadius: 4, flexShrink: 0,
                  background: activeCat.color ? `${activeCat.color}22` : "var(--pl-line)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                }}>
                  {CatIcon && <CatIcon size={10} color={activeCat.color ?? "var(--pl-ink-muted)"} />}
                </div>
                {activeCat.name}
              </>
            ) : showAuthorHint ? (
              <>
                <div style={{
                  width: 16, height: 16, borderRadius: 4, flexShrink: 0, opacity: 0.5,
                  background: authorCategoryColor ? `${authorCategoryColor}22` : "var(--pl-line)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                }}>
                  {AuthorCatIcon && <AuthorCatIcon size={10} color={authorCategoryColor ?? "var(--pl-ink-muted)"} />}
                </div>
                <span style={{ opacity: 0.55, fontStyle: "italic" }}>Author · {authorCategoryName}</span>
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
              align="center"
            />
          }
        />
      </div>

      {/* ── Visibility (always-open inline — no dropdown) ── */}
      <div>
        <SectionLabel
          action={
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--pl-ink-muted)" }}>
              {visMode === "private" ? <Lock size={10} strokeWidth={2.2} /> : <UsersRound size={10} strokeWidth={2.2} />}
              {visMode === "private"
                ? "Private"
                : allFriends
                  ? "All friends"
                  : sharedIds.length > 0
                    ? `Shared · ${sharedIds.length}`
                    : "Nobody yet"}
            </span>
          }
        >
          Visibility
        </SectionLabel>
        <div style={{ border: "1px solid var(--pl-line)", borderRadius: 14, overflow: "hidden", background: "var(--pl-paper)" }}>
          <VisibilityPanel
            mode={visMode}
            onModeChange={onVisModeChange}
            sharedIds={sharedIds}
            onSharedIdsChange={onSharedIdsChange}
            friendList={friendList}
            readOnly={ownerLocked}
            allFriends={allFriends}
            allFriendsIds={allFriendsIds}
            headless
          />
        </div>
      </div>

      {/* ── Due date (always-open calendar — fills the empty space) ── */}
      <div>
        <SectionLabel
          action={dateClearable ? (
            <button
              onClick={() => onDueRangeChange(null, null)}
              className="touch-target"
              style={{ background: "none", border: "none", cursor: "pointer", display: "inline-flex", alignItems: "center", minHeight: 36, padding: "0 8px", borderRadius: 8, fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--pl-ink-muted)" }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--pl-ink-muted)" }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--pl-ink-subtle)" }}
            >
              Clear
            </button>
          ) : undefined}
        >
          Due date
        </SectionLabel>

        {/* Current selection summary */}
        <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "0 2px 9px", color: dueDate ? "var(--pl-ink)" : "var(--pl-ink-subtle)", fontSize: 14, fontWeight: 700 }}>
          <Calendar size={14} strokeWidth={1.8} />
          {dueDate ? (
            <>
              {formatDueRange(dueDateStart, dueDate)}
              <span style={{ color: "var(--pl-ink-subtle)", fontWeight: 600 }}>
                · {isRange ? `${rangeDays} days` : formatRelativeDay(dueDate)}
              </span>
            </>
          ) : "No due date"}
        </div>

        {/* The calendar itself — always visible, and full-bleed on phones so seven
            44px day columns actually fit. See `.calendar-bleed` in globals.css. */}
        <div
          className="calendar-bleed"
          style={{ borderWidth: 1, borderStyle: "solid", borderColor: "var(--pl-line)", overflow: "hidden", background: "var(--pl-paper)" }}
        >
          <DateCalendar start={dueDateStart} end={dueDate} onChange={onDueRangeChange} readOnly={ownerLocked} headless hideQuickPicks />
        </div>
      </div>
    </div>
  )
}
