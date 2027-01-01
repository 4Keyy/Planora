"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type FocusEvent } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { AnimatePresence, LayoutGroup, useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import { ChartColumn, ChevronDown, LogOut, MessagesSquare, Search, Timer, User } from "lucide-react"
import { cn } from "@/lib/utils"
import { Avatar } from "@/components/ui/avatar"
import { Wordmark } from "@/components/ui/wordmark"
import { MENU_ITEM, POPOVER_SURFACE } from "@/components/ui/surfaces"
import { useIsApplePlatform } from "@/components/ui/shortcuts-overlay"
import { NotificationBell } from "@/components/notifications/notification-bell"
import { requestPreparation, requestPalette } from "@/components/command-palette/request"
import { preloadPalette } from "@/components/command-palette/host"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import { api } from "@/lib/api"
import { sessionSignal } from "@/lib/session-epoch"
import { clearCsrfToken } from "@/lib/csrf"
import { DropletFrame, isKeyboardFocus, useDropletScroll, useIsPhone } from "@/components/layout/droplet"
import { useExitPresence } from "@/hooks/use-exit-presence"
import { useDismissHiddenAnchor } from "@/hooks/use-dismiss-hidden-anchor"
import { SPRING_GENTLE, SPRING_STANDARD, TAP_PRESS, TWEEN_FAST } from "@/lib/animations"

// Fetch UI code in parallel with session restoration on app routes. This doesn't
// read tasks or register shortcuts. The host can retry if the chunk failed.
if (typeof window !== "undefined") void preloadPalette().catch(() => undefined)

/**
 * The app's bar: a droplet.
 *
 * A capsule that floats over the top of the page instead of a strip nailed across it. It
 * carries the mark, the three places you can go, search, notifications and your account,
 * and it behaves like something liquid:
 *
 * - **The current page is an ink drop** that flows from tab to tab when you navigate
 *   (`layoutId`), and a lighter drop follows the pointer across the tabs before you press.
 * - **It breathes with the scroll.** Scrolling down into a list, it condenses on a desktop to
 *   the mark, the page you are on and the buttons — the capsule's own width springs — and on
 *   a phone it slides up out of the way. Scrolling up, returning to the top, pointing at it
 *   or moving focus into it makes it whole again at once (`lib/droplet.ts`).
 * - **The phone menu drips out of it**: a panel that grows down from the droplet, the page
 *   dimmed and blurred behind it.
 *
 * The droplet this replaced (and the one before the plain bar) showed its tabs only while
 * the pointer hovered over it — invisible on a desktop until you went looking, never shown
 * to a keyboard user, useless on touch. Here the tabs are always there when it is whole,
 * whole is the resting state at the top of every page, and focus inside it always expands
 * it, so nothing is ever reachable only by hover.
 *
 * Structure that is load-bearing:
 *
 * - The glass (fill, border, shadow, blur) is its own layer inside the capsule, not the
 *   capsule itself. `backdrop-filter` makes an element the containing block of its
 *   `position: fixed` descendants, and the menus must not be trapped in a blurred box.
 * - The dimmed backdrop behind the phone menu is a sibling of the droplet, outside every
 *   transformed ancestor, so it covers the page and not just the capsule.
 * - The droplet is `fixed`, so it takes no space; `AppShell` holds the room it floats in,
 *   and `--bar-clearance` (globals.css) is what sticky things below it offset by.
 * - Everything moves by transform and opacity: the capsule's width change is framer-motion's
 *   `layout` (a scale, corrected for the radius and the children), the drops are shared
 *   layouts, the phone slide is a CSS translate of the droplet's frame (`droplet.tsx`). The
 *   capsule's content changes in one commit — tabs go `sr-only`, the name pops out of the
 *   flow — so the width morphs once. Under reduced motion it never condenses or hides, and
 *   every change is instant.
 */

/** The hover drop's exit: instant when it hands over to the next tab, a fade when the pointer leaves. */
const HOVER_DROP = {
  gone: (handingOver: boolean) => ({ opacity: 0, transition: handingOver ? { duration: 0 } : TWEEN_FAST }),
}

/** How long the pointer rests on the mark or the tabs before a condensed droplet opens. */
const HOVER_DWELL_MS = 160

const WORKSPACE_LINKS = [
  { href: "/insights", label: "Insights", icon: ChartColumn },
  { href: "/focus", label: "Focus", icon: Timer },
  { href: "/chats", label: "Chats", icon: MessagesSquare },
] as const

const NAV_TABS = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Tasks", href: "/tasks" },
  { label: "Categories", href: "/categories" },
] as const

/**
 * The tabs prefetch their whole route, not just its loading state. Every route here is
 * dynamic, so by default a tab prefetched only down to its `loading.tsx`: a press showed
 * that skeleton, and React then holds a boundary's fallback on screen for at least 300ms
 * before revealing what replaces it — every switch between tabs cost a third of a second
 * of placeholder, however fast the server answered. These pages fetch their data in the
 * browser, so the full route is only the page's shell and code; with it in hand a press
 * renders the page at once and its entrance starts on the press.
 */
const TAB_PREFETCH = true

/**
 * The same full prefetch for the profile, which is reached from a menu button rather than a
 * link. `router.prefetch` takes the kind as Next's own enum, which is not exported; its
 * value is this string.
 */
const FULL_PREFETCH = { kind: "full" } as unknown as Parameters<ReturnType<typeof useRouter>["prefetch"]>[1]

// A route change may replace the navbar while its request is still in flight.
const pendingLogouts = new WeakSet<AbortSignal>()

// The phone menu and bell work before authentication finishes, once their handlers are wired.
const subscribeToHydration = () => () => {}

export function Navbar() {
  const hydrating = useSyncExternalStore(subscribeToHydration, () => false, () => true)
  const router = useRouter()
  const pathname = usePathname() ?? ""
  // Session storage can describe a previous account until the cookie is verified.
  const user = useAuthStore(s => s.isAuthenticated && s.user?.userId ? s.user : undefined)
  const ready = Boolean(user)
  const clearAuth = useAuthStore((s) => s.clearAuth)
  const addToast = useToastStore((s) => s.addToast)
  const isApple = useIsApplePlatform()
  const reduce = useReducedMotion() ?? false
  // Framer adds tabIndex when whileTap is present. Enable the gesture only
  // after hydration, once the browser's motion preference can decide it.
  const press = hydrating || reduce ? undefined : TAP_PRESS
  const phone = useIsPhone()

  /*
   * One popover at a time. The account menu, the notifications and the phone menu each
   * used to own their state, so on a phone the bell could open under a menu that was
   * already covering the same strip of screen. Opening any of them closes the others.
   */
  const [open, setOpen] = useState<"menu" | "sheet" | "bell" | null>(null)
  const menuOpen = open === "menu"
  const sheetOpen = open === "sheet"
  // Both stay mounted through their fold-away; the motion itself is CSS (`.dropdown-surface`).
  const menu = useExitPresence(menuOpen)
  const sheet = useExitPresence(sheetOpen)
  const scroll = useDropletScroll()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [hoverTab, setHoverTab] = useState<string | null>(null)
  const searchRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const sheetToggleRef = useRef<HTMLButtonElement>(null)
  useDismissHiddenAnchor(menuOpen, menuTriggerRef, () => setOpen(null))
  useDismissHiddenAnchor(sheetOpen, sheetToggleRef, () => setOpen(null))

  // A menu with "Profile" in it is open: fetch the route now, so the press that follows
  // renders the page at once (see TAB_PREFETCH).
  useEffect(() => {
    if (menuOpen || sheetOpen) router.prefetch("/profile", FULL_PREFETCH)
  }, [menuOpen, sheetOpen, router])
  const dwell = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Hover expands only after a short dwell, so a pointer crossing the bar on its way to the
  // page does not set it springing.
  function clearDwell() {
    if (dwell.current) clearTimeout(dwell.current)
    dwell.current = null
  }
  useEffect(() => clearDwell, [])

  // A route change closes whatever was open — the menu's links navigate, and the menu must
  // not still be covering the page they lead to — and forgets any focus a click left behind.
  useEffect(() => {
    setOpen(null)
    setFocused(false)
  }, [pathname])

  // Outside click and Escape close the account menu; Escape returns focus to its trigger,
  // or the next Tab would restart from the top of the document.
  useEffect(() => {
    if (!menuOpen) return
    const onPointer = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.repeat || e.defaultPrevented) return
      e.preventDefault()
      setOpen(null)
      menuTriggerRef.current?.focus()
    }
    document.addEventListener("mousedown", onPointer)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onPointer)
      document.removeEventListener("keydown", onKey)
    }
  }, [menuOpen])

  // Escape closes the phone menu and puts focus back on its toggle — the focused link inside
  // the menu unmounts with it, and focus would otherwise fall to <body>.
  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.repeat || e.defaultPrevented) return
      e.preventDefault()
      setOpen(null)
      sheetToggleRef.current?.focus()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [sheetOpen])

  const displayName = user?.firstName
    ? user.firstName + (user.lastName ? ` ${user.lastName}` : "")
    : user?.email?.split("@")[0] || "User"
  const avatar = {
    src: user?.profilePictureUrl,
    firstName: user?.firstName,
    lastName: user?.lastName,
    email: user?.email,
    size: 36,
  }
  const activeTab = NAV_TABS.find(({ href }) => pathname === href || pathname.startsWith(`${href}/`))
  const profileCurrent = pathname === "/profile" ? "page" : undefined
  const workspaceLinks = (mobile: boolean) => WORKSPACE_LINKS.map(({ href, label, icon: Icon }) => {
    // Opening the menu alone should not fetch three more routes on a phone.
    const prepare = () => { if (pathname !== href) router.prefetch(href, FULL_PREFETCH) }
    return (
      <Link key={href} href={href} prefetch={false} onClick={() => setOpen(null)}
        onFocus={prepare} onPointerEnter={e => { if (e.pointerType === "mouse") prepare() }}
        aria-current={pathname === href ? "page" : undefined}
        className={cn(MENU_ITEM, mobile && "h-16 flex-col justify-center gap-1 rounded-xl bg-paper-sunken px-1 text-caption")}>
        <Icon className="h-4 w-4" aria-hidden />{label}
      </Link>
    )
  })

  const goToProfile = () => {
    setOpen(null)
    router.push("/profile")
  }

  const handleLogout = async () => {
    setOpen(null)
    const session = sessionSignal()
    if (pendingLogouts.has(session) || !user?.userId || useAuthStore.getState().user?.userId !== user?.userId) return
    pendingLogouts.add(session)
    let confirmed = false
    try {
      await api.post("/auth/api/v1/auth/logout", undefined, { signal: session })
      confirmed = true
    } catch {
      // A failure ends this local session but cannot confirm server revocation.
    } finally {
      pendingLogouts.delete(session)
    }
    if (session.aborted || useAuthStore.getState().user?.userId !== user?.userId) return
    clearAuth()
    clearCsrfToken()
    addToast(confirmed
      ? { type: "success", title: "Signed out" }
      : { type: "warning", title: "Signed out locally", description: "We couldn't confirm sign-out on the server. Your session may still be active." })
    router.push("/auth/login")
  }

  // Whole unless the reader is scrolling down into the page and not reaching for the bar.
  const condensed = !reduce && !phone && scroll.condensed && !hovered && !focused && open === null
  const hidden = !reduce && phone && scroll.hidden && open === null && !focused
  const morph = reduce ? { duration: 0 } : SPRING_STANDARD

  const onBlur = (e: FocusEvent<HTMLElement>) => {
    const next = e.relatedTarget as Node | null
    if (!e.currentTarget.contains(next)) setFocused(false)
    // Safari can blur a button without focusing the pointer target. Let the click finish.
    if (!next) return
    if (menuOpen && !menuRef.current?.contains(next)) setOpen(null)
    if (sheetOpen && next !== sheetToggleRef.current && !document.getElementById("navbar-sheet")?.contains(next)) setOpen(null)
  }


  return (
    <>
      {/* The scrim fades on the sheet's beat; the sheet's own fold-away decides when both go. */}
      {sheet.mounted ? (
        <div
          aria-hidden="true"
          data-state={sheet.presenceProps["data-state"]}
          inert={!sheetOpen}
          onClick={() => setOpen(null)}
          className="backdrop-surface fixed inset-0 z-sticky bg-ink/20 backdrop-blur-sm sm:hidden"
        />
      ) : null}

      <DropletFrame
        hidden={hidden}
        onPointerLeave={() => {
          clearDwell()
          setHovered(false)
          setHoverTab(null)
        }}
        // Keyboard focus only. A click focuses the link or button in most desktop browsers,
        // and the bar outlives the navigation it starts, so pointer focus used to pin the
        // droplet whole on every page after the first click.
        onFocus={(e) => {
          // Escape restores focus before the palette lands. Keep its target
          // still until the user actually tabs to another control.
          if (condensed && e.target === searchRef.current && document.querySelector("[data-command-palette]")) return
          if (isKeyboardFocus(e.target)) setFocused(true)
        }}
        onBlur={onBlur}
      >
        {/* The part that grows. Pointing at it for a moment makes a condensed droplet whole;
            the buttons on the right never do, so the thing the pointer is aiming at is never
            the thing that moves away. */}
        <motion.div
          layout="position"
          transition={{ layout: morph }}
          // `relative` is load-bearing: it is the offset parent the leaving name is pinned to.
          className="relative flex items-center gap-1"
          onPointerEnter={(e) => {
            if (e.pointerType !== "mouse") return
            clearDwell()
            dwell.current = setTimeout(() => setHovered(true), HOVER_DWELL_MS)
          }}
          onPointerLeave={clearDwell}
        >
          <Link
            href="/dashboard"
            prefetch={TAB_PREFETCH}
            aria-label="Planora, go to dashboard"
            className="flex h-11 items-center gap-2 rounded-full px-3 transition-colors duration-fast hover:bg-ink/5"
          >
            <Wordmark showName={false} />
            {/* The name leaves in the same commit the tabs tuck away: `popLayout` pins the
                leaving word `position: absolute` where it stood (the `relative` group above is
                its offset parent), so the capsule changes width once and framer measures it.
                Without it the word held its room for the whole exit and AnimatePresence then
                removed it alone — no `layout` component re-rendered, nothing was measured, and
                the capsule snapped ~70px narrower at the end of its spring. Opacity only, on
                the front-loaded curve, so the word is gone before the current tab's ink slides
                over the place it held. */}
            <AnimatePresence initial={false} mode="popLayout">
              {!condensed && (
                <motion.span
                  key="name"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: TWEEN_FAST }}
                  transition={TWEEN_FAST}
                  className="text-body font-bold tracking-tight text-ink"
                >
                  Planora
                </motion.span>
              )}
            </AnimatePresence>
          </Link>

          <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-line sm:block" />

          {/* The tabs. All three are always mounted — in the tab order and in the
              accessibility tree — and a condensed droplet only tucks the ones you are not on
              out of sight (`sr-only`). They used to be unmounted, which emptied the "Main"
              landmark for a screen reader browsing the page; focusing a tucked one expands
              the droplet. */}
          <LayoutGroup id="droplet-tabs">
            <nav
              aria-label="Main"
              data-testid="navbar-desktop"
              className="relative hidden items-center gap-0.5 sm:flex"
              onPointerLeave={() => setHoverTab(null)}
            >
              {NAV_TABS.map((tab) => {
                const active = tab === activeTab
                const tucked = condensed && !active
                return (
                  <motion.div
                    key={tab.href}
                    layout="position"
                    animate={{ opacity: tucked ? 0 : 1 }}
                    transition={{ layout: morph, default: TWEEN_FAST }}
                    className={tucked ? "sr-only" : undefined}
                  >
                    <Link
                      href={tab.href}
                      prefetch={TAB_PREFETCH}
                      aria-current={active ? "page" : undefined}
                      onPointerEnter={e => { if (e.pointerType === "mouse") setHoverTab(tab.href) }}
                      className={cn(
                        "relative flex h-11 items-center rounded-full px-4 text-body-sm font-semibold transition-colors duration-fast",
                        active ? "text-paper" : "text-ink-muted hover:text-ink",
                      )}
                    >
                      {/* The hover drop. Leaving the tabs it fades instead of vanishing in a
                          frame; moving to the next tab it hands over at once, because the
                          new drop flows out of this one (`layoutId`) and a fading copy left
                          behind would read as two drops. `custom` tells a leaving drop which. */}
                      <AnimatePresence initial={false} custom={hoverTab !== null}>
                        {hoverTab === tab.href && !active ? (
                          <motion.span
                            key="hover"
                            layoutId="droplet-hover"
                            aria-hidden="true"
                            className="absolute inset-0 rounded-full bg-ink/5"
                            variants={HOVER_DROP}
                            exit="gone"
                            transition={morph}
                          />
                        ) : null}
                      </AnimatePresence>
                      {active ? (
                        <motion.span
                          layoutId="droplet-active"
                          aria-hidden="true"
                          className="absolute inset-0 rounded-full bg-ink shadow-sm"
                          transition={morph}
                        />
                      ) : null}
                      <span className="relative">{tab.label}</span>
                    </Link>
                  </motion.div>
                )
              })}
            </nav>
          </LayoutGroup>
        </motion.div>

        {/* A second hairline only when a tab is showing: on a page that is not a tab
            (profile, a branch) the condensed droplet would otherwise read "mark | | ...". */}
        {!condensed || activeTab ? (
          <motion.span
            layout="position"
            transition={{ layout: morph }}
            aria-hidden="true"
            className="relative mx-1 hidden h-5 w-px bg-line sm:block"
          />
        ) : null}

          <motion.div
            layout="position"
            transition={{ layout: morph }}
            // Not positioned: on a phone the bell's panel spans the droplet, not this group.
            className="ml-auto flex items-center gap-0.5 sm:ml-0"
          >
            {/* Search: the ⌘K palette, which also creates tasks. Labelled from lg while whole. */}
            <motion.button
              ref={searchRef}
              type="button"
              // The palette grows out of this button and folds back into it. Its reads start on
              // the way in, so the rows are there with its first frame.
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true })
                requestPalette(event.currentTarget)
              }}
              onPointerEnter={requestPreparation}
              onFocus={requestPreparation}
              whileTap={press}
              aria-label="Search"
              disabled={!ready}
              aria-busy={!ready || undefined}
              aria-keyshortcuts={isApple ? "Meta+K" : "Control+K"}
              className="relative inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-full px-3 text-ink-muted transition-colors duration-fast hover:bg-ink/5 hover:text-ink disabled:cursor-wait disabled:opacity-60"
            >
              <Search className="h-5 w-5" aria-hidden="true" />
              {!condensed ? (
                <kbd
                  suppressHydrationWarning
                  aria-hidden="true"
                  className="hidden rounded-sm border border-line bg-paper-sunken px-1.5 font-sans text-caption font-semibold text-ink-muted lg:inline"
                >
                  {isApple ? "⌘K" : "Ctrl K"}
                </kbd>
              ) : null}
            </motion.button>

            <NotificationBell
              disabled={hydrating}
              open={open === "bell"}
              onOpenChange={(next) => setOpen(next ? "bell" : null)}
              triggerClassName="h-11 w-11 rounded-full"
            />

            {/* Account — sm and up. A disclosure, not an ARIA `menu`: two plain buttons behind
                a toggle need no arrow-key contract. On phones the menu carries the same actions. */}
            <div ref={menuRef} className="relative hidden sm:block">
              <motion.button
                ref={menuTriggerRef}
                type="button"
                disabled={!ready}
                aria-busy={!ready || undefined}
                onClick={() => setOpen(menuOpen ? null : "menu")}
                whileTap={press}
                aria-label={`User menu for ${displayName}`}
                aria-expanded={menuOpen}
                aria-controls="navbar-account"
                className={cn(
                  "flex h-11 w-11 items-center justify-center rounded-full ring-offset-2 ring-offset-paper transition-shadow duration-fast disabled:cursor-wait",
                  menuOpen ? "ring-2 ring-ink" : "hover:ring-2 hover:ring-line-strong",
                )}
              >
                <Avatar {...avatar} priority />
              </motion.button>

              {menu.mounted ? (
                <div
                  {...menu.presenceProps}
                  inert={!menuOpen}
                  id="navbar-account"
                  aria-label="Account"
                  data-cascade
                  className={cn(POPOVER_SURFACE, "dropdown-surface absolute right-0 top-full z-dropdown mt-3.5 max-h-[calc(100dvh-var(--bar-clearance)-2rem)] w-64 origin-top-right overflow-y-auto overscroll-contain rounded-xl p-1.5")}
                >
                  <div className="flex items-center gap-3 px-3 pb-2.5 pt-2">
                    <Avatar {...avatar} />
                    <div className="min-w-0">
                      <p className="truncate text-body-sm font-semibold text-ink">{displayName}</p>
                      <p className="mt-0.5 truncate text-caption text-ink-muted">{user?.email}</p>
                    </div>
                  </div>
                  <div className="my-1 h-px bg-line" aria-hidden="true" />
                  {workspaceLinks(false)}
                  <div className="my-1 h-px bg-line" aria-hidden="true" />
                  <button type="button" disabled={!ready} aria-current={profileCurrent} onClick={goToProfile} className={MENU_ITEM}>
                    <User className="h-4 w-4" aria-hidden="true" />
                    Profile
                  </button>
                  <button type="button" disabled={!ready} onClick={handleLogout} className={MENU_ITEM}>
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    Sign out
                  </button>
                </div>
              ) : null}
            </div>

            {/* The phone menu's toggle: your face and a chevron that turns. */}
            <motion.button
              ref={sheetToggleRef}
              disabled={hydrating}
              type="button"
              onClick={() => setOpen(sheetOpen ? null : "sheet")}
              whileTap={press}
              aria-label={sheetOpen ? "Close menu" : "Open menu"}
              aria-expanded={sheetOpen}
              aria-controls="navbar-sheet"
              className="flex h-11 items-center gap-1 rounded-full pl-1 pr-2 transition-colors duration-fast hover:bg-ink/5 sm:hidden"
            >
              <Avatar {...avatar} priority />
              <motion.span
                aria-hidden="true"
                className="flex text-ink-muted"
                animate={{ rotate: sheetOpen ? 180 : 0 }}
                transition={reduce ? { duration: 0 } : SPRING_GENTLE}
              >
                <ChevronDown className="h-4 w-4" />
              </motion.span>
            </motion.button>
          </motion.div>

          {sheet.mounted ? (
            <div
              id="navbar-sheet"
              data-testid="navbar-mobile"
              {...sheet.presenceProps}
              inert={!sheetOpen}
              // The phone menu drips out of the droplet: the shared unfold, from narrower and
              // much shorter, so it reads as growing down out of the capsule.
              className={cn(
                POPOVER_SURFACE,
                "dropdown-surface absolute inset-x-0 top-full mt-2 max-h-[calc(100dvh-var(--bar-clearance)-2rem)] origin-top overflow-y-auto overscroll-contain rounded-xl p-2 [--dropdown-scale-x:0.86] [--dropdown-scale-y:0.6] [--dropdown-shift:-12px] sm:hidden",
              )}
            >
              <nav aria-label="Main" data-cascade className="space-y-1">
                {NAV_TABS.map((tab) => {
                  const active = tab === activeTab
                  return (
                    <Link
                      key={tab.href}
                      href={tab.href}
                      prefetch={TAB_PREFETCH}
                      onClick={() => setOpen(null)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex h-12 items-center justify-between rounded-xl px-4 text-body font-semibold transition-colors duration-fast",
                        active ? "bg-ink text-paper" : "text-ink-muted hover:bg-paper-sunken hover:text-ink",
                      )}
                    >
                      {tab.label}
                      {active ? <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-paper" /> : null}
                    </Link>
                  )
                })}
              </nav>

              <nav aria-label="Workspace" data-cascade className="mt-2 grid grid-cols-3 gap-1 border-t border-line pt-2">
                {workspaceLinks(true)}
              </nav>
              <div className="mt-2 border-t border-line pt-2">
                <div className="flex items-center gap-3 px-4 py-2">
                  <Avatar {...avatar} />
                  <div className="min-w-0">
                    <p className="truncate text-body-sm font-semibold text-ink">{displayName}</p>
                    {user?.email ? <p className="truncate text-caption text-ink-muted">{user.email}</p> : null}
                  </div>
                </div>
                <button type="button" disabled={!ready} aria-current={profileCurrent} onClick={goToProfile} className={cn(MENU_ITEM, "h-12 rounded-xl px-4 disabled:opacity-50")}>
                  <User className="h-4 w-4" aria-hidden="true" />
                  Profile
                </button>
                <button type="button" disabled={!ready} onClick={handleLogout} className={cn(MENU_ITEM, "h-12 rounded-xl px-4 disabled:opacity-50")}>
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign out
                </button>
              </div>
            </div>
          ) : null}
      </DropletFrame>
    </>
  )
}
