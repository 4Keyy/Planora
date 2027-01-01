"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Image from "next/image"
import Link from "next/link"
import { MessageCircle, QrCode } from "lucide-react"
import { useRouter } from "next/navigation"
import { z } from "zod/mini"
import { useReducedMotion } from "framer-motion"
import { motion } from "@/components/ui/motion"
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BadgeCheck,
  CalendarDays,
  Camera,
  Check,
  Copy,
  Fingerprint,
  History as HistoryIcon,
  IdCard,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Monitor,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  User,
  UserPlus,
  Users as UsersIcon,
  UserX,
  X,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { api, getApiErrorMessage, parseApiResponse } from "@/lib/api"
import { getResponseStatus } from "@/lib/errors"
import { refreshAccessToken } from "@/lib/auth-public"
import { sessionEpoch, sessionSignal } from "@/lib/session-epoch"
import { getApiBaseUrl } from "@/lib/config"
import { clearCsrfToken } from "@/lib/csrf"
import { useAuthStore } from "@/store/auth"
import { useToastStore } from "@/store/toast"
import { invalidateFriends } from "@/hooks/use-friends"
import { readProfileConnections } from "./read-connections"
import { useContactBlocks } from "./blocked-contacts"
import { ContactDirectory } from "./contact-directory"
import { ChangePasswordForm } from "@/components/profile/change-password-form"
import { ChangeEmailForm } from "@/components/profile/change-email-form"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Avatar } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"
import { TWEEN_FAST } from "@/lib/animations"
import { formatDateTime as formatDate, formatDate as formatDateShort } from "@/lib/datetime"
import { StatusPanel } from "@/components/ui/status-panel"
import { Field, FIELD_LABEL_CLASS, type FieldControlProps } from "@/components/ui/field"
import { Enter, EnterEach, EnterInView, SkeletonSwap, useEnter, useEnterEach } from "@/components/animated/entrance"
import type {
  UserDto,
  UserSecurityDto,
  SessionDto,
  LoginHistoryPagedDto,
  PagedResult,
  FriendDto,
  FriendRequestDto,
  UserListDto,
  UserStatisticsDto,
  UserDetailDto,
} from "@/types/auth"

/* ------------------------------------------------------------------ *
 * Types & config
 * ------------------------------------------------------------------ */

type SectionId = "profile" | "security" | "sessions" | "history" | "friends" | "admin"
type FriendDecision = "accept" | "reject"
type FriendRequestState = FriendDecision | "resolved"

type SectionConfig = {
  id: SectionId
  index: string
  label: string
  description: string
  icon: LucideIcon
  adminOnly?: boolean
}

const sections: SectionConfig[] = [
  { id: "profile", index: "01", label: "Profile", description: "Identity & avatar", icon: User },
  { id: "friends", index: "02", label: "Friends", description: "Connections", icon: UsersIcon },
  { id: "security", index: "03", label: "Security", description: "Password & 2FA", icon: Shield },
  { id: "sessions", index: "04", label: "Sessions", description: "Signed-in devices", icon: Monitor },
  { id: "history", index: "05", label: "History", description: "Login activity", icon: HistoryIcon },
  { id: "admin", index: "06", label: "Admin", description: "User operations", icon: Settings, adminOnly: true },
]


const isGuid = (value: string): boolean =>
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(value.trim())

const isEmail = (value: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())

const profileNameSchema = z.string().check(
  z.trim(),
  z.minLength(1, "Enter your name"),
  z.maxLength(100, "At most 100 characters"),
  z.regex(/^[a-zA-Zа-яА-ЯёЁ\s\-']+$/, "Use letters, spaces, hyphens or apostrophes"),
)
const profileSchema = z.object({ firstName: profileNameSchema, lastName: profileNameSchema })
const AVATAR_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"]
const AVATAR_MAX_BYTES = 5 * 1024 * 1024
const AVATAR_SIZE_MESSAGE = "Choose a photo up to 5 MiB."
const AVATAR_TYPE_MESSAGE = "Choose a JPEG, PNG or WebP photo."

const personName = (person: {
  firstName?: string | null
  lastName?: string | null
  email?: string | null
  id?: string
}): string => {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ").trim()
  if (name) return name
  if (person.email) return person.email.split("@")[0]
  return person.id ?? "Unknown"
}

/* ------------------------------------------------------------------ *
 * Shared class tokens (monochrome, light + dark)
 * ------------------------------------------------------------------ */

const CARD =
  "rounded-xl border border-line bg-paper shadow-sm"

const ACTION_ROW =
  "rounded-lg border border-line p-3 transition-[border-color,background-color,box-shadow] duration-fast ease-emphasized hover:border-line-strong focus-within:border-line-strong focus-within:shadow-sm motion-reduce:transition-none"

// The region spans several screens. Mark the destination heading at the
// scroll anchor instead of drawing a clipped outline around the whole region.
const SECTION =
  "min-w-0 scroll-mt-[var(--bar-clearance)] focus-visible:[outline:0] focus-visible:[&_h2]:underline focus-visible:[&_h2]:underline-offset-4"

/**
 * Eyebrow label for the page's metadata rows (a `<dt>`, a section caption). It is
 * the SAME style a form field's label uses — there is one eyebrow in this product,
 * not three. It used to be bold, 0.14em-tracked `text-ink-subtle` here,
 * `font-semibold tracking-wider text-ink-muted` on the auth screens and
 * `font-bold tracking-widest text-ink-subtle` on the categories page; nobody could
 * see the difference while reading any one of those files.
 *
 * `ink-muted` (7.81:1) rather than `ink-subtle` (4.74:1): this text is 12px and
 * uppercase, the hardest combination to read, and it should sit well clear of the
 * 4.5:1 floor rather than on it.
 */
const LABEL = FIELD_LABEL_CLASS

/* ------------------------------------------------------------------ *
 * Reusable helpers (names preserved from the original file)
 * ------------------------------------------------------------------ */

function StatusPill({
  children,
  active = false,
  className,
}: {
  children: ReactNode
  active?: boolean
  className?: string
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-caption font-semibold text-ink-muted",
        className
      )}
    >
      <span
        aria-hidden
        className={cn(
          "h-2 w-2 flex-shrink-0 rounded-full border transition-colors duration-base motion-reduce:transition-none",
          active
            ? "border-ink bg-ink"
            : "border-line-strong"
        )}
      />
      {children}
    </span>
  )
}

/**
 * When the content inside a card arrives, after the card itself: its header has landed and
 * the eye has moved on to the body.
 */
const CARD_BODY_AT = 120

/**
 * A card of a section. It arrives when it scrolls into view, so a long page is not played
 * off-screen: in view when its section appears, at `at` on the section's timeline (after
 * the heading); further down, as the reader reaches it. `index` staggers cards revealed
 * side by side.
 */
function SectionCard({
  icon: Icon,
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
  at = 150,
  index,
}: {
  icon?: LucideIcon
  title: string
  description?: string
  action?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  at?: number
  index?: number
}) {
  return (
    <EnterInView
      as="section"
      tier="panel"
      at={at}
      index={index}
      className={cn(CARD, "flex min-w-0 flex-col transition-[border-color] duration-fast focus-within:border-line-strong motion-reduce:transition-none", className)}
    >
      <div className="flex items-center justify-between gap-3 border-b border-line p-4 sm:px-5 xl:px-6">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          {Icon && (
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-line bg-paper-sunken text-ink-muted">
              <Icon className="h-4 w-4" strokeWidth={2.4} aria-hidden />
            </span>
          )}
          <div className="min-w-0">
            <h3 className="text-body-sm font-bold tracking-tight text-ink [overflow-wrap:anywhere] sm:text-body">
              {title}
            </h3>
            {description && (
              <p className="mt-1 text-pretty text-caption font-medium leading-relaxed text-ink-muted">
                {description}
              </p>
            )}
          </div>
        </div>
        {action && <div className="flex flex-shrink-0 items-center gap-2">{action}</div>}
      </div>
      <div className={cn("flex min-w-0 flex-1 flex-col p-4 sm:p-5 xl:p-6", bodyClassName)}>{children}</div>
    </EnterInView>
  )
}

/**
 * A single hairline data cell. Rendered inside a `<dl>` grid so a group of
 * MetricTiles forms an even spec-grid with 1px dividers and no colored fills.
 * `tone` is preserved for API compatibility but only drives the small status dot.
 *
 * Its words arrive, not the cell: the cells are white over the grid's grey hairlines, so
 * a cell fading in would flash grey. The grid lands with its card; label then value pour
 * in across it, `index` cells from the left.
 */
function MetricTile({
  label,
  value,
  detail,
  active,
  index = 0,
  at = CARD_BODY_AT,
  ready,
}: {
  icon?: LucideIcon
  label: string
  value: ReactNode
  detail?: ReactNode
  active?: boolean
  index?: number
  at?: number
  /** False while its value is still on its way; the words wait rather than arrive as "—". */
  ready?: boolean
}) {
  const labelIn = useEnter("text", { at, index, ready })
  const valueIn = useEnter("text", { at: at + 40, index, ready })
  const detailIn = useEnter("text", { at: at + 80, index, ready })
  return (
    <div className="flex min-w-0 flex-col bg-paper p-3 sm:p-4">
      <dt className={cn(LABEL, "text-balance [overflow-wrap:anywhere]", labelIn.className)} style={labelIn.style}>{label}</dt>
      <dd className={cn("mt-auto flex items-baseline gap-2 pt-2", valueIn.className)} style={valueIn.style}>
        <span className="min-w-0 [overflow-wrap:anywhere] text-body-sm font-bold tabular-nums tracking-tight text-ink sm:text-body">
          {value}
        </span>
        {active !== undefined && (
          <span
            aria-hidden
            className={cn(
              "h-2 w-2 flex-shrink-0 translate-y-[-2px] rounded-full",
              active ? "bg-ink" : "border border-line-strong"
            )}
          />
        )}
      </dd>
      {detail && (
        <p className={cn("mt-1 text-caption font-semibold text-ink-muted [overflow-wrap:anywhere]", detailIn.className)} style={detailIn.style}>
          {detail}
        </p>
      )}
    </div>
  )
}

function InfoTile({ label, value, icon: Icon }: { label: string; value: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-paper-sunken/80 p-4">
      <div className="flex items-center gap-2">
        {Icon && <Icon className="h-3.5 w-3.5 text-ink-subtle" aria-hidden />}
        <span className={LABEL}>{label}</span>
      </div>
      <div className="mt-2 break-words text-body-sm font-bold text-ink">{value}</div>
    </div>
  )
}

/**
 * Thin alias over the shared primitive. Every one of these sits inside a section
 * that already carries its own heading, so the title renders as a `<p>` — a second
 * heading here would put a phantom level in the page outline.
 */
function EmptyState({ icon, title, description }: { icon: LucideIcon; title: string; description?: string }) {
  return (
    <Enter tier="row" at={CARD_BODY_AT}>
      <StatusPanel size="compact" as="p" icon={icon} title={title} description={description} />
    </Enter>
  )
}

/**
 * Adapter over the shared `Field`. The old version wrapped the control in a
 * `<label>` and offered no error slot at all, so a failed profile save could only
 * be reported through a toast that a screen-reader user might have already
 * dismissed. `Field` associates the label by id and leaves room for an error.
 */
function FieldGroup({ label, error, children }: { label: string; error?: string; children: (props: FieldControlProps) => ReactNode }) {
  return <Field label={label} error={error}>{children}</Field>
}

function RefreshButton({ loading, disabled, refresh }: {
  loading: boolean
  disabled?: boolean
  refresh: () => void
}) {
  return (
    <Button type="button" variant="secondary" size="sm" onClick={refresh} disabled={disabled || loading}
      aria-busy={loading} title="Refresh" className="min-h-11 max-sm:w-11 max-sm:px-0">
      <RefreshCw className={cn("h-4 w-4", loading && "motion-safe:animate-spin")} aria-hidden />
      <span className="max-sm:sr-only">Refresh</span>
    </Button>
  )
}

function Pager({
  previousDisabled,
  nextDisabled,
  onPrevious,
  onNext,
  label,
  order = 0,
}: {
  previousDisabled?: boolean
  nextDisabled?: boolean
  onPrevious: () => void
  onNext: () => void
  label?: string
  /** How many rows arrive above it: it comes in after the last of them. */
  order?: number
}) {
  const entrance = useEnter("row", { at: CARD_BODY_AT, index: order })
  return (
    <div
      className={cn("mt-4 flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between", entrance.className)}
      style={entrance.style}
    >
      <span className="text-caption font-semibold tabular-nums text-ink-muted">{label ?? "Page controls"}</span>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button size="sm" className="min-h-11 px-2.5 sm:px-4" variant="secondary" disabled={previousDisabled} onClick={onPrevious}>
          <ArrowLeft className="h-4 w-4 motion-safe:transition-transform motion-safe:duration-fast motion-safe:group-hover:-translate-x-0.5" aria-hidden />
          Previous
        </Button>
        <Button size="sm" className="min-h-11 px-2.5 sm:px-4" variant="secondary" disabled={nextDisabled} onClick={onNext}>
          Next
          <ArrowRight className="h-4 w-4 motion-safe:transition-transform motion-safe:duration-fast motion-safe:group-hover:translate-x-0.5" aria-hidden />
        </Button>
      </div>
    </div>
  )
}

function LoadingRows({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className="skeleton h-20 rounded-lg border border-line"
        />
      ))}
    </div>
  )
}

/**
 * A section's heading, read top to bottom as it arrives: the eyebrow, the title a beat
 * later, the sentence after it. The `id` is the one the section's `aria-labelledby` names.
 */
function SectionHeading({ id, index, title, description, onReturn }: {
  id: string; index: string; title: string; description: string; onReturn: () => void
}) {
  const eyebrowIn = useEnter("text", { at: 0 })
  const titleIn = useEnter("text", { at: 60 })
  const descriptionIn = useEnter("text", { at: 120 })
  return (
    <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 sm:mb-5">
      <span className={cn(LABEL, eyebrowIn.className)} style={eyebrowIn.style}>
        Account · {index}
      </span>
      <h2
        id={id}
        className={cn("col-start-1 mt-1.5 text-title-sm font-bold tracking-tight text-ink md:text-title", titleIn.className)}
        style={titleIn.style}
      >
        {title}
      </h2>
      <button type="button" onClick={onReturn} aria-label="Back to profile sections"
        className="group col-start-2 row-span-2 row-start-1 inline-flex min-h-11 items-center gap-1.5 self-center rounded-full border border-line bg-paper px-3 text-caption font-semibold text-ink-muted transition-[background-color,color,border-color,transform] duration-fast hover:border-line-strong hover:bg-paper-sunken hover:text-ink motion-safe:active:scale-[.98] motion-reduce:transition-none lg:hidden">
        Sections
        <ArrowUp size={15} aria-hidden className="motion-safe:transition-transform motion-safe:duration-fast motion-safe:group-hover:-translate-y-0.5" />
      </button>
      <p className={cn("col-span-2 mt-1.5 text-pretty text-body-sm font-medium leading-relaxed text-ink-muted", descriptionIn.className)} style={descriptionIn.style}>
        {description}
      </p>
    </div>
  )
}

type TwoFactorSetup = { secret: string; qrCodeUrl: string }
type SecurityOverview = Omit<UserSecurityDto, "twoFactorEnabled"> & { twoFactorEnabled: boolean | undefined }

function validCodes(value: unknown): value is string[] {
  return Array.isArray(value) && value.length === 10 && new Set(value).size === 10 &&
    value.every((code) => typeof code === "string" && /^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(code))
}

function TwoFactorControls({ enabled, loading, refresh }: {
  enabled?: boolean
  loading: boolean
  refresh: (expected?: boolean) => Promise<void>
}) {
  const addToast = useToastStore((state) => state.addToast)
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null)
  const [code, setCode] = useState("")
  const [password, setPassword] = useState("")
  const [codes, setCodes] = useState<string[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const controls = useRef<HTMLDivElement>(null)
  const returning = useRef(false)
  const cancelSetup = () => {
    if (lock.current) return
    returning.current = true
    setSetup(null)
    setCode("")
  }
  const restoreEnable = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !returning.current) return
    returning.current = false
    button.focus()
  }, [])
  // Focus on attachment, before the first paint. A status refresh must not
  // take focus back from the acknowledgement button.
  const focusCodes = useCallback((node: HTMLHeadingElement | null) => {
    node?.focus()
  }, [])
  const mounted = useRef(false)

  // A refresh can observe a change made elsewhere. Never revive the old form on a later refresh.
  if (enabled && setup) {
    setSetup(null)
    setCode("")
  }
  if (enabled === false && password) setPassword("")

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const submit = async (action: "enable" | "confirm" | "disable") => {
    if (lock.current || (action === "confirm" && code.length !== 6) ||
      (action === "disable" && !password.trim())) return
    const session = sessionSignal()
    const current = () => mounted.current && !session.aborted
    lock.current = true
    setBusy(true)
    const url = `/auth/api/v1/users/me/2fa/${action}`
    try {
      if (action === "enable") {
        const res = await api.post(url)
        if (!current()) return
        const data = parseApiResponse<TwoFactorSetup>(res.data)
        if (typeof data?.secret !== "string" || !data.secret || typeof data.qrCodeUrl !== "string") {
          addToast({ type: "error", title: "Couldn't start 2FA" })
          return
        }
        setSetup(data)
        setMissing(false)
        addToast({ type: "success", title: "2FA setup generated" })
        return
      }
      if (action === "disable") {
        await api.post(url, { password })
        if (!current()) return
        setPassword("")
        setSetup(null)
        setMissing(false)
        addToast({ type: "success", title: "2FA disabled" })
        await refresh(false)
        return
      }

      const res = await api.post(url, { code })
      if (!current()) return
      const issued = parseApiResponse<{ recoveryCodes?: unknown }>(res.data)?.recoveryCodes
      setCode("")
      setSetup(null)
      if (validCodes(issued)) {
        setCodes(issued)
        setMissing(false)
        addToast({ type: "success", title: "2FA enabled", description: "Save your recovery codes now." })
      } else {
        setMissing(true)
        addToast({ type: "warning", title: "Recovery codes unavailable" })
      }
      await refresh(true)
    } catch (error) {
      if (!current()) return
      const reason = (error as { response?: { data?: { code?: string } } } | null)?.response?.data?.code
      setCode("")
      if (action === "confirm" && reason === "INVALID_2FA_CODE") {
        addToast({ type: "error", title: "Invalid 2FA code" })
        return
      }
      const conflict = reason === "2FA_SETUP_CHANGED" ? "Two-factor setup changed"
        : reason === "2FA_NOT_SETUP" ? "Two-factor setup expired"
        : reason === "2FA_ALREADY_ENABLED" ? "Two-factor is already enabled" : null
      if (conflict) setSetup(null)
      if (action === "confirm") setMissing(!conflict || reason === "2FA_ALREADY_ENABLED")
      addToast({
        type: "error",
        title: conflict ?? (action === "confirm" ? "Couldn't confirm 2FA"
          : action === "enable" ? "Couldn't start 2FA" : "Couldn't disable 2FA"),
      })
      await refresh(reason === "2FA_ALREADY_ENABLED" ? true : undefined)
    } finally {
      lock.current = false
      if (current()) setBusy(false)
    }
  }

  const qr = setup?.qrCodeUrl
  return (
    <div ref={controls} role="group" aria-label="Two-factor authentication" tabIndex={-1}
      className="min-w-0 scroll-mt-[var(--bar-clearance)] space-y-4 rounded-lg">
      {codes && (
        <div className="mx-auto max-w-lg space-y-3">
          <h4 ref={focusCodes} tabIndex={-1} className="scroll-mt-[var(--bar-clearance)] text-body font-bold text-ink">
            Save your recovery codes
          </h4>
          <p className="text-body-sm leading-relaxed text-ink-muted">
            Each code works once if you lose access to your authenticator. Save all 10 somewhere private
            before leaving this page. You won’t see them again.
          </p>
          <ul aria-label="Recovery codes" className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
            {codes.map((item, index) => (
              <li key={index} className="grid min-h-11 place-items-center rounded-md border border-line bg-paper-sunken px-2 py-2 text-center">
                <code className="select-all break-all font-mono text-body-sm font-bold text-ink">{item}</code>
              </li>
            ))}
          </ul>
          <Button className="w-full whitespace-normal sm:w-auto" onClick={() => {
            setCodes(null)
            controls.current?.focus()
          }}>I saved my codes</Button>
        </div>
      )}
      {enabled === undefined || (codes && !enabled) ? (
        loading ? <p role="status" className={LABEL}>Checking two-factor status…</p> : (
          <div className="space-y-2">
            <p role="alert" className="text-body-sm font-bold text-ink">Check your two-factor status</p>
            <p className={LABEL}>We couldn’t verify the current setting. Check again before making changes.</p>
            <Button variant="secondary" onClick={() => refresh()}>Check status</Button>
          </div>
        )
      ) : codes ? null : busy && loading ? (
        <p role="status" className={LABEL}>Checking two-factor status…</p>
      ) : enabled ? (
        <>
          {missing && (
            <div role="alert" className="space-y-1">
              <p className="text-body-sm font-bold text-ink">Recovery codes unavailable</p>
              <p className={LABEL}>
                Two-factor is on. Keep your authenticator. To get new codes, disable two-factor and set it up again.
              </p>
            </div>
          )}
          <Enter key="on" tier="row" at={CARD_BODY_AT} className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-line bg-paper-sunken text-ink-muted">
                <Check className="h-4 w-4" aria-hidden />
              </span>
              <div>
                <p className="text-body-sm font-bold text-ink">Two-factor is enabled</p>
                <p className="mt-1 text-caption font-medium leading-relaxed text-ink-muted">A code is required at every new sign-in.</p>
              </div>
            </div>
            <div className="flex w-full min-w-0 flex-col gap-2 sm:max-w-md sm:flex-row">
              <Input
                type="password"
                placeholder="Password to disable"
                aria-label="Your password, to turn off two-factor"
                autoComplete="current-password"
                value={password}
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button variant="secondary" loading={busy} disabled={!password.trim()} onClick={() => submit("disable")}>
                Disable
              </Button>
            </div>
          </Enter>
        </>
      ) : setup ? (
        <Enter key="setup" tier="row" at={CARD_BODY_AT}
          className="mx-auto grid min-w-0 max-w-3xl items-center gap-5 md:grid-cols-2 md:gap-6"
          onKeyDown={event => {
            if (event.key !== "Escape" || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            cancelSetup()
          }}>
          <div className="flex min-w-0 flex-col items-center gap-4 sm:flex-row md:flex-col xl:flex-row">
            <div className="grid h-36 w-36 shrink-0 place-items-center rounded-lg border border-line bg-paper p-3">
              {qr && <Image src={qr.startsWith("data:") ? qr : `data:image/png;base64,${qr}`}
                alt="Two-factor QR code" width={116} height={116} unoptimized />}
            </div>
            <div className="min-w-0 max-w-full text-center sm:text-left md:text-center xl:text-left">
              <span className={LABEL}>Manual key</span>
              <code className="mt-2 block select-all break-all rounded-md border border-line bg-paper-sunken px-3 py-2.5 font-mono text-caption font-bold leading-relaxed text-ink">
                {setup.secret}
              </code>
            </div>
          </div>
          <div className="min-w-0 space-y-3">
            <p className="text-body-sm font-medium leading-relaxed text-ink-muted">Scan the code with an authenticator app, then enter the 6-digit code it shows.</p>
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              aria-label="Six-digit verification code"
              enterKeyHint="done"
              value={code}
              disabled={busy}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing) return
                event.preventDefault()
                void submit("confirm")
              }}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="text-center font-bold tracking-widest"
            />
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button loading={busy} disabled={code.length !== 6} onClick={() => submit("confirm")}>Enable two-factor</Button>
              <Button variant="secondary" disabled={busy} onClick={cancelSetup}>Cancel</Button>
            </div>
          </div>
        </Enter>
      ) : (
        <Enter key="off" tier="row" at={CARD_BODY_AT} className="flex flex-wrap items-center justify-between gap-4">
          <p className="min-w-0 flex-1 basis-64 text-body-sm font-semibold text-ink-subtle">
            Add a second step at sign-in with any authenticator app for stronger protection.
          </p>
          <Button ref={restoreEnable} className="max-sm:w-full" loading={busy} onClick={() => submit("enable")}>
            <ShieldCheck className="h-4 w-4" aria-hidden />
            Enable two-factor
          </Button>
        </Enter>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Page
 * ------------------------------------------------------------------ */

export default function ProfilePage() {
  // A login starts a new profile lifetime, even for the same account. Token refresh keeps drafts.
  const owner = useAuthStore((s) => s.isAuthenticated && s.user?.userId ? `${sessionEpoch()}:${s.user.userId}` : null)
  return <ProfileContent key={owner} securityOwner={owner} />
}

function ProfileContent({ securityOwner }: { securityOwner: string | null }) {
  const router = useRouter()
  const prefersReducedMotion = useReducedMotion()
  const addToast = useToastStore((s) => s.addToast)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const hasHydrated = useAuthStore((s) => s.hasHydrated)
  const roles = useAuthStore((s) => s.roles)
  const updateUser = useAuthStore((s) => s.updateUser)

  const isAdmin = roles.includes("Admin")
  const availableSections = useMemo(
    () => sections.filter((s) => !s.adminOnly || isAdmin),
    [isAdmin]
  )

  // `activeSection` is now driven by scroll position (scroll-spy) instead of tabs.
  const [activeSection, setActiveSection] = useState<SectionId>("profile")

  const [user, setUser] = useState<UserDto | null>(null)
  const [securitySnapshot, setSecuritySnapshot] = useState<{ owner: string; data: SecurityOverview } | null>(null)
  const security = securitySnapshot?.owner === securityOwner ? securitySnapshot.data : null
  const securityRead = useRef(0)
  const [sessions, setSessions] = useState<SessionDto[] | null>(null)
  const [history, setHistory] = useState<PagedResult<LoginHistoryPagedDto> | null>(null)
  const [friends, setFriends] = useState<PagedResult<FriendDto> | null>(null)
  const [incoming, setIncoming] = useState<FriendRequestDto[] | null>(null)
  const [outgoingRequests, setOutgoingRequests] = useState<FriendRequestDto[] | null>(null)
  const [friendsFailed, setFriendsFailed] = useState(false)
  const [adminUsers, setAdminUsers] = useState<PagedResult<UserListDto> | null>(null)
  const [adminStats, setAdminStats] = useState<UserStatisticsDto | null>(null)
  const [selectedUser, setSelectedUser] = useState<UserDetailDto | null>(null)

  const [loadingProfile, setLoadingProfile] = useState(false)
  const [loadingSecurity, setLoadingSecurity] = useState(false)
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [clearThrough, setClearThrough] = useState<string>()
  const [newestEvent, setNewestEvent] = useState<string>()
  const historyBusy = useRef(false)
  const [loadingFriends, setLoadingFriends] = useState(false)
  const [loadingAdmin, setLoadingAdmin] = useState(false)
  /**
   * The sections whose first load has finished, well or badly. Until then a section shows
   * its placeholder, not its empty state: "No active sessions" for the moment before the
   * sessions arrive was a claim, and the swap to the real list a jump.
   */
  const [loaded, setLoaded] = useState<ReadonlySet<SectionId>>(() => new Set())
  const markLoaded = (id: SectionId): void =>
    setLoaded((current) => (current.has(id) ? current : new Set(current).add(id)))
  const profileReady = loaded.has("profile")
  const securityReady = loaded.has("security")
  const friendsReady = loaded.has("friends")

  const [draft, setDraft] = useState<Partial<Pick<UserDto, "firstName" | "lastName">>>({})
  const firstNameRef = useRef<HTMLInputElement>(null)
  const profileForm = {
    firstName: draft.firstName ?? user?.firstName ?? "",
    lastName: draft.lastName ?? user?.lastName ?? "",
  }
  const profileRevision = useRef(0)
  const [profileErrors, setProfileErrors] = useState<Partial<Record<"firstName" | "lastName", string>>>({})

  const [verifyingEmail, setVerifyingEmail] = useState(false)
  const [revokeAllPassword, setRevokeAllPassword] = useState("")
  const [revokingAll, setRevokingAll] = useState(false)
  const [deletePassword, setDeletePassword] = useState("")

  const friendsRead = useRef<{ page: number; controller?: AbortController }>({ page: 1 })
  const [adminSearch, setAdminSearch] = useState("")
  const [adminStatus, setAdminStatus] = useState("")
  const [adminCreatedFrom, setAdminCreatedFrom] = useState("")
  const [adminCreatedTo, setAdminCreatedTo] = useState("")
  const adminFilters = {
    searchTerm: adminSearch || undefined,
    status: adminStatus || undefined,
    createdFrom: adminCreatedFrom || undefined,
    createdTo: adminCreatedTo || undefined,
  }
  const [appliedFilters, setAppliedFilters] = useState(adminFilters)
  const [adminFailed, setAdminFailed] = useState(false)
  const adminRead = useRef(0)
  const detailRead = useRef(0)

  const [friendEmailInput, setFriendEmailInput] = useState("")
  const [friendIdInput, setFriendIdInput] = useState("")
  const [avatarError, setAvatarError] = useState(false)
  const [profileWrite, setProfileWrite] = useState<"upload" | "remove" | "save" | null>(null)
  const profileBusy = loadingProfile || profileWrite !== null
  const avatarUploading = profileWrite === "upload"
  /**
   * In-flight guards. Without them a second click fired a second request — and
   * one of these actions deletes the account.
   */
  const [deletingAccount, setDeletingAccount] = useState(false)
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null)
  const [sending, setSending] = useState({ email: false, id: false })
  const removing = useRef(new Set<string>())
  const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(() => new Set())
  const invites = useRef(sending)
  // Claim the ID synchronously, before React disables the two buttons. A successful
  // decision stays final even if the next read fails or still lists the old request.
  const decisions = useRef(new Map<string, FriendRequestState>())
  const [requestStates, setRequestStates] = useState<ReadonlyMap<string, FriendRequestState>>(() => new Map())
  const incomingRequests = useMemo(
    () => incoming?.filter((request) => requestStates.get(request.friendshipId) !== "resolved"),
    [incoming, requestStates],
  )
  const [avatarDragOver, setAvatarDragOver] = useState(false)

  // A change can succeed even when neither profile read is available.
  const [changedEmail, setChangedEmail] = useState<string | null>(null)
  const currentEmail = user?.email ?? changedEmail
  const isEmailVerified = user ? (user.isEmailVerified ?? !!user.emailVerifiedAt) : changedEmail ? false : null
  const completedChecks = security?.twoFactorEnabled !== undefined && isEmailVerified !== null
    ? Number(isEmailVerified) + Number(security.twoFactorEnabled)
    : null
  const avatarUrl = user?.profilePictureUrl || ""

  // Resolve after mount so window.location is available (avoids SSR/client mismatch).
  const [resolvedAvatarUrl, setResolvedAvatarUrl] = useState("")
  useEffect(() => {
    if (!avatarUrl) {
      setResolvedAvatarUrl("")
      return
    }
    if (avatarUrl.startsWith("http")) {
      setResolvedAvatarUrl(avatarUrl)
      return
    }
    setResolvedAvatarUrl(`${getApiBaseUrl()}${avatarUrl.startsWith("/") ? avatarUrl : `/${avatarUrl}`}`)
  }, [avatarUrl])

  const displayName =
    [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
    user?.email?.split("@")[0] ||
    "Your profile"

  const initials = useMemo(() => {
    const first = profileForm.firstName || user?.firstName || ""
    const last = profileForm.lastName || user?.lastName || ""
    const emailInitial = user?.email?.[0] || "U"
    const value = `${first.charAt(0)}${last.charAt(0)}`.trim()
    return (value || emailInitial).toUpperCase()
  }, [profileForm.firstName, profileForm.lastName, user?.firstName, user?.lastName, user?.email])

  const sessionsCount = sessions?.length ?? security?.activeSessionsCount
  const sectionBadges = useMemo(() => {
    return {
      profile: undefined,
      security: security?.twoFactorEnabled ? "2FA" : undefined,
      sessions: sessionsCount,
      history: history?.totalCount,
      friends: friends?.totalCount,
      admin: adminUsers?.totalCount,
    } as Partial<Record<SectionId, string | number | undefined>>
  }, [security, sessionsCount, history?.totalCount, friends?.totalCount, adminUsers?.totalCount])

  /* ---------------- Scroll-spy + smooth navigation ---------------- */

  const sectionRefs = useRef<Partial<Record<SectionId, HTMLElement | null>>>({})
  const railRef = useRef<HTMLUListElement>(null)
  const setSectionRef = (id: SectionId) => (el: HTMLElement | null): void => {
    sectionRefs.current[id] = el
  }

  useEffect(() => {
    let frame = 0
    const onScroll = (): void => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        let current: SectionId = availableSections[0]?.id ?? "profile"
        for (const section of availableSections) {
          const el = sectionRefs.current[section.id]
          if (el && el.getBoundingClientRect().top <= 150) current = section.id
        }
        setActiveSection((prev) => (prev === current ? prev : current))
      })
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", onScroll, { passive: true })
    onScroll()
    return () => {
      window.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [availableSections])

  const releaseAnchor = useRef<() => void>(() => {})
  useEffect(() => () => releaseAnchor.current(), [])
  const focusSection = useCallback((target: HTMLElement, behavior: ScrollBehavior) => {
    releaseAnchor.current()
    target.focus({ preventScroll: true })
    const align = () => {
      if (target.isConnected && document.activeElement === target) target.scrollIntoView({ block: "start", behavior })
    }
    align()

    // Lazy sessions and history rows above the destination replace skeletons
    // during the scroll. Follow their reflow only until the reader takes over.
    if (!target.parentElement || typeof ResizeObserver === "undefined") return
    let top = target.offsetTop
    const layout = new ResizeObserver(() => {
      if (target.offsetTop === top) return
      top = target.offsetTop
      align()
    })
    const events = ["pointerdown", "wheel", "touchstart", "keydown"]
    const stop = () => {
      layout.disconnect()
      target.removeEventListener("blur", stop)
      for (const event of events) window.removeEventListener(event, stop, true)
      releaseAnchor.current = () => {}
    }
    releaseAnchor.current = stop
    layout.observe(target.parentElement)
    target.addEventListener("blur", stop)
    for (const event of events) window.addEventListener(event, stop, { passive: true, capture: true })
  }, [])

  const goToSection = (id: SectionId): void => {
    const el = sectionRefs.current[id]
    if (!el) return
    // Keep a bookmarkable, non-sensitive destination when returning from another screen.
    window.history.replaceState(window.history.state, "", "#" + id)
    focusSection(el, prefersReducedMotion ? "instant" : "smooth")
  }

  const returnToSections = (id: SectionId): void => {
    const rail = railRef.current
    if (!rail) return
    releaseAnchor.current()
    rail.querySelector<HTMLButtonElement>(`[aria-controls="${id}"]`)?.focus({ preventScroll: true })
    rail.scrollIntoView({ block: "start", behavior: prefersReducedMotion ? "instant" : "smooth" })
  }

  // The dialog or navbar can link here before the session restore has mounted the sections.
  useEffect(() => {
    if (!hasHydrated || !isAuthenticated) return
    const visit = () => {
      const section = availableSections.find(item => "#" + item.id === window.location.hash)
      const target = section && sectionRefs.current[section.id]
      if (!target) return
      focusSection(target, "instant")
    }
    visit()
    window.addEventListener("hashchange", visit)
    return () => window.removeEventListener("hashchange", visit)
  }, [hasHydrated, isAuthenticated, availableSections, focusSection])

  /* ---------------- Auth guards ---------------- */

  useEffect(() => {
    if (!hasHydrated) return
    if (!isAuthenticated || !useAuthStore.getState().isTokenValid()) {
      router.replace("/auth/login")
    }
  }, [hasHydrated, isAuthenticated, router])

  useEffect(() => {
    setAvatarError(false)
  }, [avatarUrl])

  /* ---------------- Data loaders (contracts unchanged) ---------------- */

  const acceptProfile = (data: UserDto): void => {
    const account = useAuthStore.getState().user?.userId
    if (account && data.id !== account) throw new Error("Profile does not match the current account")
    profileRevision.current++
    setUser(data)
    setChangedEmail(null)
    updateUser({
      userId: data.id,
      email: data.email,
      firstName: data.firstName,
      lastName: data.lastName,
      profilePictureUrl: data.profilePictureUrl,
    })
  }

  const loadProfile = async (): Promise<void> => {
    if (loadingProfile) return
    const session = sessionSignal()
    const revision = ++profileRevision.current
    setLoadingProfile(true)
    try {
      const res = await api.get("/auth/api/v1/users/me")
      if (!session.aborted && revision === profileRevision.current) acceptProfile(parseApiResponse<UserDto>(res.data))
    } catch {
      if (!session.aborted && revision === profileRevision.current) addToast({ type: "error", title: "Couldn't load profile" })
    } finally {
      setLoadingProfile(false)
      markLoaded("profile")
    }
  }

  const loadSecurity = async (expected?: boolean): Promise<void> => {
    if (!securityOwner) return
    const session = sessionSignal()
    const read = ++securityRead.current
    const current = () => read === securityRead.current && !session.aborted
    const showStatus = (twoFactorEnabled?: boolean) => setSecuritySnapshot((previous) =>
      previous?.owner === securityOwner ? { ...previous, data: { ...previous.data, twoFactorEnabled } } : null)
    if (expected !== undefined) showStatus(expected)
    setLoadingSecurity(true)
    try {
      const res = await api.get("/auth/api/v1/users/me/security")
      if (!current()) return
      const data = parseApiResponse<UserSecurityDto>(res.data)
      if (typeof data?.twoFactorEnabled !== "boolean" ||
        (data.userId && data.userId !== useAuthStore.getState().user?.userId)) {
        setSecuritySnapshot(null)
        return
      }
      const mismatch = expected !== undefined && data.twoFactorEnabled !== expected
      setSecuritySnapshot({ owner: securityOwner, data: mismatch ? { ...data, twoFactorEnabled: undefined } : data })
    } catch {
      if (!current()) return
      showStatus()
      addToast({ type: "error", title: "Couldn't load security info" })
    } finally {
      if (read === securityRead.current) {
        setLoadingSecurity(false)
        markLoaded("security")
      }
    }
  }

  const loadSessions = async (): Promise<void> => {
    if (loadingSessions) return
    const session = sessionSignal()
    setLoadingSessions(true)
    try {
      const res = await api.get("/auth/api/v1/users/me/sessions")
      if (session.aborted) return
      const rows = parseApiResponse<SessionDto[]>(res.data)
      if (!Array.isArray(rows)) throw new Error("Invalid session list")
      setSessions(rows)
    } catch {
      if (session.aborted) return
      // A stale row may just have been revoked. Keep it out of the action list.
      setSessions(null)
      addToast({ type: "error", title: "Couldn't load sessions" })
    } finally {
      setLoadingSessions(false)
      markLoaded("sessions")
    }
  }

  // Keep the first page's boundary while paging. Events arriving during confirmation
  // must remain visible, even if they arrive before the POST reaches the server.
  const loadHistory = async (page = history?.pageNumber ?? 1, throughEventId?: string): Promise<void> => {
    if (historyBusy.current) return
    const session = sessionSignal()
    historyBusy.current = true
    setLoadingHistory(true)
    let clearing = !!throughEventId
    try {
      if (throughEventId) {
        await api.post("/auth/api/v1/users/me/login-history/clear", { throughEventId })
        if (session.aborted) return
        clearing = false
        setNewestEvent(undefined)
        setHistory(null)
        addToast({ type: "success", title: "Sign-in history cleared" })
      }
      const res = await api.get("/auth/api/v1/users/me/login-history", {
        params: { pageNumber: page, pageSize: 10 },
      })
      if (session.aborted) return
      const pageData = parseApiResponse<PagedResult<LoginHistoryPagedDto>>(res.data)
      if (!Array.isArray(pageData?.items)) throw new Error("Invalid history page")
      if (page === 1) setNewestEvent(pageData.items[0]?.id)
      setHistory(pageData)
    } catch {
      if (!session.aborted) addToast({ type: "error", title: clearing ? "Couldn't clear history" : "Couldn't load history" })
    } finally {
      historyBusy.current = false
      if (!session.aborted) {
        setLoadingHistory(false)
        markLoaded("history")
      }
    }
  }

  const loadFriends = async (page = friendsRead.current.page): Promise<void> => {
    // A decision may finish while another refresh or page turn is in flight.
    // Start a fresh read of the latest requested page and ignore superseded results.
    friendsRead.current.controller?.abort()
    const read = { page, controller: new AbortController() }
    friendsRead.current = read
    const { signal } = read.controller
    const session = sessionSignal()
    const current = () => !signal.aborted && !session.aborted
    setLoadingFriends(true)
    try {
      const res = await readProfileConnections({ pageNumber: page, pageSize: 10 }, signal)
      if (!current()) return
      const result = parseApiResponse<PagedResult<FriendDto>>(res.data)
      // Removing or blocking the last contact on a page can shrink the page count.
      if (result && page > 1 && !result.items.length && page > result.totalPages) {
        return loadFriends(Math.max(1, result.totalPages))
      }
      setFriends(result)

      const received = await readProfileConnections({ incoming: true }, signal)
      if (!current()) return
      setIncoming(parseApiResponse<FriendRequestDto[]>(received.data))
      const outgoing = await readProfileConnections({ incoming: false }, signal)
      if (!current()) return
      setOutgoingRequests(parseApiResponse<FriendRequestDto[]>(outgoing.data))
      setFriendsFailed(false)
    } catch {
      if (!current()) return
      setFriendsFailed(true)
      addToast({ type: "error", title: "Couldn't load friends" })
    } finally {
      if (current()) {
        setLoadingFriends(false)
        markLoaded("friends")
      }
    }
  }

  const loadAdmin = async (page = adminUsers?.pageNumber ?? 1, filters = appliedFilters): Promise<void> => {
    if (!isAdmin) return
    const read = ++adminRead.current
    const session = sessionSignal()
    const current = () => read === adminRead.current && !session.aborted
    setLoadingAdmin(true)
    try {
      const statsRes = await api.get("/auth/api/v1/users/statistics")
      if (!current()) return
      setAdminStats(parseApiResponse<UserStatisticsDto>(statsRes.data))

      const res = await api.get("/auth/api/v1/users", {
        params: { pageNumber: page, pageSize: 10, ...filters },
      })
      if (!current()) return
      setAdminUsers(parseApiResponse<PagedResult<UserListDto>>(res.data))
      setAppliedFilters(filters)
      setAdminFailed(false)
    } catch {
      if (!current()) return
      setAdminFailed(true)
      addToast({ type: "error", title: "Couldn't load admin data" })
    } finally {
      if (read === adminRead.current) {
        setLoadingAdmin(false)
        markLoaded("admin")
      }
    }
  }

  useEffect(() => {
    if (!hasHydrated || !isAuthenticated) return
    loadProfile()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasHydrated, isAuthenticated])

  useEffect(() => {
    if (hasHydrated && securityOwner) void loadSecurity()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasHydrated, securityOwner])

  // Lazy per-section loading: each section fetches once, the first time it comes within a
  // screen of the viewport — far enough ahead that it has usually arrived by the time the
  // reader scrolls to it, so the section appears with its content rather than with a
  // placeholder that is then replaced. It used to wait until the section was the active
  // one, its top 150px from the top of the window: by then it had already scrolled into
  // view showing its empty state, and a last section too short to reach that line never
  // loaded at all. Becoming active still loads it. Manual "Refresh" buttons re-fetch.
  const [nearSections, setNearSections] = useState<ReadonlySet<SectionId>>(() => new Set())
  useEffect(() => {
    if (!hasHydrated || !isAuthenticated) return
    const lazy: SectionId[] = ["sessions", "history", "friends", "admin"]
    const reach = (id: SectionId): void =>
      setNearSections((current) => (current.has(id) ? current : new Set(current).add(id)))
    if (typeof IntersectionObserver === "undefined") {
      lazy.forEach(reach)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          observer.unobserve(entry.target)
          const id = lazy.find((candidate) => sectionRefs.current[candidate] === entry.target)
          if (id) reach(id)
        }
      },
      { rootMargin: "0px 0px 100% 0px" },
    )
    for (const id of lazy) {
      const el = sectionRefs.current[id]
      if (el) observer.observe(el)
    }
    return () => observer.disconnect()
  }, [hasHydrated, isAuthenticated, isAdmin])

  const loadedSections = useRef<Set<SectionId>>(new Set())
  useEffect(() => {
    const loaded = loadedSections.current
    return () => {
      friendsRead.current.controller?.abort()
      loaded.delete("friends")
    }
  }, [])
  useEffect(() => {
    if (!hasHydrated || !isAuthenticated) return
    for (const id of [activeSection, ...nearSections]) {
      if (loadedSections.current.has(id)) continue
      loadedSections.current.add(id)
      if (id === "sessions") loadSessions()
      else if (id === "history") loadHistory()
      else if (id === "friends") loadFriends()
      else if (id === "admin") loadAdmin()
    }
    // load* are plain async functions guarded by their loading flags.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection, nearSections, hasHydrated, isAuthenticated])

  /* ---------------- Handlers (contracts unchanged) ---------------- */

  const handleAvatarUpload = async (file: File): Promise<void> => {
    if (profileBusy) return
    const session = sessionSignal()
    const description = !AVATAR_CONTENT_TYPES.includes(file.type.toLowerCase())
      ? AVATAR_TYPE_MESSAGE
      : file.size === 0 ? "Choose a photo that isn't empty."
      : file.size > AVATAR_MAX_BYTES ? AVATAR_SIZE_MESSAGE : null
    if (description) {
      addToast({ type: "error", title: "Couldn't upload avatar", description })
      return
    }
    setProfileWrite("upload")
    setAvatarError(false)
    const formData = new FormData()
    formData.append("file", file)
    try {
      const res = await api.post("/auth/api/v1/users/me/avatar", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      })
      if (session.aborted) return
      acceptProfile(parseApiResponse<UserDto>(res.data))
      // Refresh the access token so the JWT profilePictureUrl claim updates
      // immediately — new comments then carry the correct avatar URL.
      try {
        const refreshed = await refreshAccessToken()
        if (session.aborted) return
        useAuthStore.getState().applyRefresh(refreshed)
      } catch {
        /* non-fatal — JWT self-updates on next scheduled refresh */
      }
      if (session.aborted) return
      addToast({ type: "success", title: "Avatar updated" })
    } catch (error: unknown) {
      if (session.aborted) return
      const status = typeof error === "object" && error !== null && "response" in error
        ? (error as { response?: { status?: number } }).response?.status : undefined
      addToast({
        type: "error", title: "Couldn't upload avatar",
        description: status === 413 ? AVATAR_SIZE_MESSAGE : status === 415 ? AVATAR_TYPE_MESSAGE : undefined,
      })
    } finally {
      setProfileWrite(null)
    }
  }

  const saveProfile = async (action: "remove" | "save"): Promise<void> => {
    if (profileBusy || !user) return
    const session = sessionSignal()
    const remove = action === "remove"
    const names = remove ? null : profileSchema.safeParse(profileForm)
    if (names && !names.success) {
      const errors = z.flattenError(names.error).fieldErrors
      setProfileErrors({ firstName: errors.firstName?.[0], lastName: errors.lastName?.[0] })
      return
    }
    if (!remove) setProfileErrors({})
    setProfileWrite(action)
    try {
      // Preserve untouched fields from the latest read. The server compares all three
      // again under the write lock in case another tab changes them during this request.
      const latest = parseApiResponse<UserDto>((await api.get("/auth/api/v1/users/me")).data)
      if (session.aborted) return
      if (latest.id !== user.id) throw new Error("Profile does not match the current account")
      if (remove && latest.profilePictureUrl !== user.profilePictureUrl) {
        acceptProfile(latest)
        addToast({ type: "error", title: "Photo changed", description: "Review your current photo before removing it." })
        return
      }
      const res = await api.put("/auth/api/v1/users/me", {
        firstName: names && draft.firstName !== undefined ? names.data.firstName : latest.firstName,
        lastName: names && draft.lastName !== undefined ? names.data.lastName : latest.lastName,
        profilePictureUrl: remove ? null : latest.profilePictureUrl ?? null,
        expectedProfile: {
          firstName: latest.firstName, lastName: latest.lastName, profilePictureUrl: latest.profilePictureUrl ?? null,
        },
      })
      if (session.aborted) return
      acceptProfile(parseApiResponse<UserDto>(res.data))
      if (!remove) {
        setDraft((current) => ({
          firstName: current.firstName === draft.firstName ? undefined : current.firstName,
          lastName: current.lastName === draft.lastName ? undefined : current.lastName,
        }))
      }
      addToast({ type: "success", title: remove ? "Avatar removed" : "Profile updated" })
    } catch (error: unknown) {
      if (session.aborted) return
      const response = (error as { response?: { status?: number } } | null)?.response
      if (response?.status === 409) {
        addToast({ type: "error", title: "Profile changed", description: "Review your profile before trying again. Your draft is still here." })
        await loadProfile()
        return
      }
      addToast({ type: "error", title: remove ? "Couldn't remove avatar" : "Couldn't update profile" })
    } finally {
      setProfileWrite(null)
    }
  }

  const handlePasswordChanged = (notificationFailed: boolean): void => {
    // The password change revokes all refresh tokens, including this browser's session.
    useAuthStore.getState().clearAuth()
    clearCsrfToken()
    addToast({
      type: notificationFailed ? "warning" : "success",
      title: "Password changed",
      description: notificationFailed
        ? "We couldn't send the confirmation email. Sign in with your new password."
        : "Sign in with your new password.",
    })
    router.replace("/auth/login")
  }

  const handleEmailChanged = (email: string, notificationFailed: boolean): void => {
    profileRevision.current++
    if (!user) setChangedEmail(email)
    setUser((previous) => previous ? { ...previous, email, isEmailVerified: false, emailVerifiedAt: null } : previous)
    updateUser({ email })
    addToast({
      type: notificationFailed ? "warning" : "success",
      title: "Email changed",
      description: notificationFailed
        ? "We couldn't send the verification email. Select “Send link again” to retry."
        : "Check your new inbox for the verification link.",
    })
    void loadProfile()
  }

  const handleVerifyEmail = async (): Promise<void> => {
    if (verifyingEmail) return
    const session = sessionSignal()
    setVerifyingEmail(true)
    try {
      const { data } = await api.post<{ alreadyVerified?: boolean }>("/auth/api/v1/users/me/verify-email", {})
      if (session.aborted) return
      if (data?.alreadyVerified) {
        addToast({ type: "success", title: "Email already verified" })
      } else {
        addToast({
          type: "success",
          title: "Verification email sent",
          description: "Open the verification link from your email to finish.",
        })
      }
      void loadProfile()
    } catch (error) {
      if (session.aborted) return
      if (getResponseStatus(error) === 409) {
        addToast({ type: "info", title: "Email verification changed", description: "Check your profile or the latest link in your inbox." })
        void loadProfile()
      } else {
        addToast({ type: "error", title: "Couldn't send verification email" })
      }
    } finally {
      setVerifyingEmail(false)
    }
  }

  const handleRevokeSession = async (tokenId: string): Promise<void> => {
    if (revokingSessionId || revokingAll || deletingAccount) return
    const session = sessionSignal()
    setRevokingSessionId(tokenId)
    try {
      await api.delete(`/auth/api/v1/users/me/sessions/${tokenId}`)
      if (session.aborted) return
      addToast({ type: "success", title: "Session revoked" })
      loadSessions()
      loadSecurity()
    } catch {
      if (!session.aborted) addToast({ type: "error", title: "Couldn't revoke session" })
    } finally {
      setRevokingSessionId(null)
    }
  }

  const handleRevokeAllSessions = async (): Promise<void> => {
    if (!revokeAllPassword.trim() || revokingAll || revokingSessionId || deletingAccount) return
    const session = sessionSignal()
    setRevokingAll(true)
    try {
      await api.post("/auth/api/v1/users/me/sessions/revoke-all", { password: revokeAllPassword })
      if (session.aborted) return
      setRevokeAllPassword("")
      useAuthStore.getState().clearAuth()
      clearCsrfToken()
      addToast({ type: "success", title: "All sessions revoked" })
      router.replace("/auth/login")
    } catch {
      if (!session.aborted) addToast({ type: "error", title: "Couldn't revoke sessions" })
    } finally {
      setRevokingAll(false)
    }
  }

  const handleDeleteAccount = async (): Promise<void> => {
    if (!deletePassword.trim() || deletingAccount || revokingAll || revokingSessionId) return
    const session = sessionSignal()
    setDeletingAccount(true)
    try {
      await api.delete("/auth/api/v1/users/me", { data: { password: deletePassword } })
      if (session.aborted) return
      useAuthStore.getState().clearAuth()
      clearCsrfToken()
      addToast({ type: "success", title: "Account deleted" })
      router.push("/auth/login")
    } catch {
      if (!session.aborted) addToast({ type: "error", title: "Couldn't delete account" })
    } finally {
      setDeletingAccount(false)
    }
  }

  const sendInvite = async (by: "email" | "id", value: string) => {
    if (invites.current[by]) return
    const session = sessionSignal()
    const busy = (pending: boolean) => {
      invites.current = { ...invites.current, [by]: pending }
      setSending(invites.current)
    }
    busy(true)
    try {
      if (by === "email") {
        await api.post("/auth/api/v1/friendships/requests/by-email", { email: value })
        if (session.aborted) return
        setFriendEmailInput(current => current === friendEmailInput ? "" : current)
        addToast({
          type: "success",
          title: "Invite sent",
          description: "If that email can receive friend requests, the request is on its way.",
        })
      } else {
        await api.post("/friendships/requests", { friendId: value })
        if (session.aborted) return
        setFriendIdInput(current => current === friendIdInput ? "" : current)
        addToast({ type: "success", title: "Request sent" })
      }
      void loadFriends()
    } catch (error: unknown) {
      if (session.aborted) return
      const title = by === "email" ? "Couldn't send invite" : "Couldn't send request"
      addToast({ type: "error", title, description: getApiErrorMessage(error) || title })
    } finally {
      busy(false)
    }
  }

  const handleSendFriendRequest = async (): Promise<void> => {
    const normalizedEmail = friendEmailInput.trim().toLowerCase()
    if (!normalizedEmail) return
    if (normalizedEmail.length > 255) {
      addToast({ type: "error", title: "Invalid email", description: "At most 255 characters" })
      return
    }
    if (!isEmail(normalizedEmail)) {
      addToast({ type: "error", title: "Invalid email", description: "Enter your friend's account email." })
      return
    }
    await sendInvite("email", normalizedEmail)
  }

  const handleSendFriendRequestById = async (): Promise<void> => {
    const normalizedId = friendIdInput.trim()
    if (!normalizedId) return
    if (!isGuid(normalizedId)) {
      addToast({
        type: "error",
        title: "Invalid user ID",
        description: "Use a GUID like 00000000-0000-0000-0000-000000000000",
      })
      return
    }
    await sendInvite("id", normalizedId)
  }

  const handleCopyUserId = async (): Promise<void> => {
    if (!user?.id) return
    const session = sessionSignal()
    try {
      await navigator.clipboard.writeText(user.id)
      if (!session.aborted) addToast({ type: "success", title: "User ID copied" })
    } catch {
      if (!session.aborted) addToast({
        type: "error", title: "Couldn't copy user ID", description: "Select the ID and copy it manually.",
      })
    }
  }

  const handleFriendRequest = async (friendshipId: string, decision: FriendDecision): Promise<void> => {
    const states = decisions.current
    if (states.has(friendshipId)) return
    const session = sessionSignal()
    states.set(friendshipId, decision)
    setRequestStates(new Map(states))
    try {
      await api.post(`/friendships/requests/${friendshipId}/${decision}`)
      if (session.aborted) return
      states.set(friendshipId, "resolved")
      if (decision === "accept") invalidateFriends()
      addToast({ type: "success", title: decision === "accept" ? "Friend added" : "Request rejected" })
      void loadFriends()
    } catch {
      if (!session.aborted) addToast({ type: "error", title: `Couldn't ${decision} request` })
    } finally {
      if (states.get(friendshipId) !== "resolved") states.delete(friendshipId)
      setRequestStates(new Map(states))
    }
  }

  const blocks = useContactBlocks(unblocked => {
    invalidateFriends()
    addToast({ type: "success", title: unblocked ? "Contact unblocked" : "Contact blocked" })
    void loadFriends()
  })

  const handleRemoveFriend = async (friendId: string): Promise<void> => {
    if (removing.current.has(friendId)) return
    removing.current.add(friendId)
    setRemovingIds(new Set(removing.current))
    const session = sessionSignal()
    try {
      await api.delete(`/friendships/${friendId}`)
      if (session.aborted) return
      addToast({ type: "success", title: "Friend removed" })
      invalidateFriends()
      loadFriends()
    } catch {
      if (!session.aborted) addToast({ type: "error", title: "Couldn't remove friend" })
    } finally {
      removing.current.delete(friendId)
      if (!session.aborted) setRemovingIds(new Set(removing.current))
    }
  }

  const handleLoadUserDetail = async (userId: string): Promise<void> => {
    const session = sessionSignal()
    const read = ++detailRead.current
    const current = () => read === detailRead.current && !session.aborted
    try {
      const res = await api.get(`/auth/api/v1/users/${userId}`)
      if (current()) setSelectedUser(parseApiResponse<UserDetailDto>(res.data))
    } catch {
      if (current()) addToast({ type: "error", title: "Couldn't load user" })
    }
  }

  /* ---------------- Arrival ---------------- */

  // The identity card lands first and its contents follow it in reading order — the
  // photo, the name, the address, the pills, then the figures. Each part that shows the
  // account waits for it: arriving as "Your profile", "U" and "2FA off" and then changing
  // would be a second, unasked-for entrance. The rail comes in beside the card, and the
  // sections below arrive as they scroll into view.
  const heroReady = profileReady && securityReady
  const avatarIn = useEnter("chip", { at: 90, ready: profileReady })
  const nameIn = useEnter("text", { at: 140, ready: profileReady })
  const emailIn = useEnter("text", { at: 190, ready: profileReady })
  const pillsIn = useEnterEach("chip", { at: 240, ready: heroReady })
  const railItemsIn = useEnterEach("row", { at: 200 })

  /* ---------------- Render ---------------- */

  return (
    <div className="min-w-0 overflow-x-clip pb-24">
      {blocks.dialog}
      {/* ============ IDENTITY HEADER ============ */}
      <Enter
        as="section"
        tier="hero"
        id="profile-header"
        className={cn(CARD, "overflow-hidden")}
      >
        <div className="p-4 sm:p-6 lg:p-7">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3 sm:gap-x-5 sm:gap-y-4 lg:grid-cols-[auto_minmax(0,1fr)_auto]">
            <div
              className={cn("relative sm:row-span-2", avatarIn.className)}
              style={avatarIn.style}
              onDragOver={(e) => {
                e.preventDefault()
                setAvatarDragOver(true)
              }}
              onDragLeave={() => setAvatarDragOver(false)}
              onDrop={(e) => {
                e.preventDefault()
                setAvatarDragOver(false)
                const file = e.dataTransfer.files[0]
                if (file) handleAvatarUpload(file)
              }}
            >
              <label
                className={cn(
                  "group relative block h-16 w-16 cursor-pointer rounded-xl transition-[transform,box-shadow] duration-base focus-within:ring-2 focus-within:ring-focus focus-within:ring-offset-2 motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-95 motion-reduce:transition-none sm:h-24 sm:w-24",
                  avatarDragOver && "ring-2 ring-ink ring-offset-2"
                )}
              >
                <Avatar
                  src={user?.profilePictureUrl}
                  firstName={user?.firstName}
                  lastName={user?.lastName}
                  email={user?.email}
                  size={96}
                  className="!h-full !w-full rounded-xl max-sm:[&>span]:!text-title"
                />
                <span
                  className={cn(
                    "absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full border border-line bg-paper text-ink shadow-sm transition-[color,background-color,transform] duration-base group-hover:bg-ink group-hover:text-paper motion-safe:group-hover:scale-110 motion-reduce:transition-none sm:h-8 sm:w-8",
                    avatarUploading && "bg-paper-sunken"
                  )}
                >
                  {avatarUploading ? (
                    <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden />
                  ) : (
                    <Camera className="h-4 w-4" aria-hidden />
                  )}
                </span>
                <input
                  type="file"
                  className="sr-only"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label="Upload profile photo"
                  disabled={profileBusy}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) handleAvatarUpload(file)
                    e.currentTarget.value = ""
                  }}
                />
              </label>
            </div>

            <div className="min-w-0 sm:self-end">
              <h1
                className={cn("line-clamp-2 text-title-sm font-bold leading-tight tracking-tight text-ink [overflow-wrap:anywhere] sm:text-title md:text-display-sm", nameIn.className)}
                title={displayName}
                style={nameIn.style}
              >
                {displayName}
              </h1>
              <p title={currentEmail || undefined} className={cn("mt-1 line-clamp-2 text-caption font-medium text-ink-muted [overflow-wrap:anywhere] sm:text-body-sm", emailIn.className)} style={emailIn.style}>
                {currentEmail || "—"}
              </p>
            </div>
            <div className={cn("col-span-2 flex flex-wrap items-center gap-x-4 gap-y-2 sm:col-span-1 sm:col-start-2 sm:row-start-2 sm:self-start", pillsIn.className)} style={pillsIn.style}>
                <StatusPill active={isEmailVerified === true}>
                  {isEmailVerified === null ? "Email status unknown" : isEmailVerified ? "Verified email" : "Email pending"}
                </StatusPill>
                <StatusPill active={!!security?.twoFactorEnabled}>
                  {security?.twoFactorEnabled === undefined ? "2FA unknown" : security.twoFactorEnabled ? "2FA enabled" : "2FA off"}
                </StatusPill>
                {isAdmin && <StatusPill active>Admin</StatusPill>}
            </div>
            <nav aria-label="Contact shortcuts" className="col-span-2 grid gap-2 min-[380px]:grid-cols-[auto_1fr] lg:col-span-1 lg:col-start-3 lg:row-span-2 lg:row-start-1">
              <button type="button" className="group flex min-h-11 items-center justify-center gap-2 rounded-lg border border-line px-3 text-body-sm font-semibold text-ink transition-[background-color,border-color,transform] duration-fast hover:border-line-strong hover:bg-paper-sunken motion-safe:active:scale-[.98] motion-reduce:transition-none"
                aria-controls="friends"
                onClick={() => goToSection("friends")}>
                <UsersIcon size={17} aria-hidden className="motion-safe:transition-transform motion-safe:duration-base motion-safe:group-hover:-translate-y-0.5" /> Manage friends
              </button>
              <Link href="/chats" prefetch={false}
                className="group flex min-h-11 items-center justify-center gap-2 rounded-lg bg-ink px-3 text-body-sm font-semibold text-paper transition-[background-color,box-shadow,transform] duration-fast hover:bg-accent hover:shadow-sm motion-safe:active:scale-[.98] motion-reduce:transition-none">
                <MessageCircle size={17} aria-hidden className="motion-safe:transition-transform motion-safe:duration-base motion-safe:group-hover:-translate-y-0.5" /> Open chats
              </Link>
            </nav>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:mt-6 sm:grid-cols-4">
            <MetricTile at={300} index={0} ready={heroReady} label="Active sessions" value={sessionsCount ?? "—"} />
            <MetricTile at={300} index={1} ready={heroReady} label="Member since" value={formatDateShort(user?.createdAt)} />
            <MetricTile at={300} index={2} ready={heroReady} label="Last login" value={formatDateShort(user?.lastLoginAt)} />
            <MetricTile at={300} index={3} ready={heroReady} label="Role" value={roles.length ? roles.join(", ") : "User"} />
          </dl>
        </div>
      </Enter>

      <div className="mt-4 grid min-w-0 grid-cols-1 gap-6 sm:mt-6 lg:grid-cols-[252px_minmax(0,1fr)] lg:gap-7">
        {/* ============ RAIL ============ */}
        <div className="min-w-0 lg:sticky lg:top-[var(--bar-clearance)] lg:self-start">
          <Enter
            as="nav"
            tier="panel"
            at={150}
            aria-label="Profile sections"
            className={cn(CARD, "p-1.5")}
          >
            <ul
              ref={railRef}
              className={cn("flex scroll-mt-[calc(var(--bar-clearance)+0.75rem)] flex-wrap gap-1 p-0.5 lg:flex-col lg:flex-nowrap", railItemsIn.className)}
              style={railItemsIn.style}
            >
              {availableSections.map((section) => {
                const Icon = section.icon
                const badge = sectionBadges[section.id]
                const isActive = activeSection === section.id
                return (
                  <li key={section.id} className="min-w-0 flex-[1_1_30%] min-[560px]:flex-1 lg:flex-none">
                    <motion.button
                      type="button"
                      aria-controls={section.id}
                      onClick={() => goToSection(section.id)}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                      transition={TWEEN_FAST}
                      aria-current={isActive ? "true" : undefined}
                      className={cn(
                        "group relative flex min-h-11 w-full flex-col items-center justify-center gap-1 rounded-lg border border-transparent p-2 transition-colors duration-fast motion-reduce:transition-none lg:flex-row lg:justify-start lg:gap-3 lg:p-2.5 lg:text-left",
                        !isActive && "hover:bg-paper-sunken"
                      )}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="rail-active-pill"
                          className="pointer-events-none absolute inset-0 rounded-lg border border-line bg-paper-sunken"
                          transition={
                            prefersReducedMotion
                              ? { duration: 0 }
                              : { type: "spring", stiffness: 420, damping: 34 }
                          }
                          aria-hidden
                        />
                      )}
                      <span
                        className={cn(
                          "relative z-10 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-md border transition-[color,background-color,border-color,transform] duration-base motion-reduce:transition-none lg:h-9 lg:w-9",
                          isActive
                            ? "border-transparent text-ink lg:border-line lg:bg-paper"
                            : "border-transparent text-ink-muted motion-safe:group-hover:-translate-y-0.5"
                        )}
                      >
                        <Icon className="h-4 w-4" strokeWidth={2.4} aria-hidden />
                      </span>
                      <span className="relative z-10 min-w-0 lg:flex-1">
                        <span
                          className={cn(
                            "block text-caption font-bold tracking-tight lg:text-body-sm",
                            isActive ? "text-ink underline underline-offset-4 lg:no-underline" : "text-ink-muted group-hover:text-ink"
                          )}
                        >
                          {section.label}
                        </span>
                        <span className="hidden truncate text-caption font-medium text-ink-muted lg:block">
                          {section.description}
                        </span>
                      </span>
                      {badge !== undefined && badge !== null && (
                        // A count arrives when its section's data does, usually after
                        // the rail: it pops in as a chip, never just appears.
                        <Enter
                          as="span"
                          tier="chip"
                          at={420}
                          className={cn(
                            "relative z-10 hidden flex-shrink-0 rounded-full px-2 py-1 text-caption font-bold tabular-nums lg:block",
                            isActive
                              ? "border border-line bg-paper text-ink-subtle"
                              : "bg-gray-100 text-ink-subtle"
                          )}
                        >
                          {badge}
                        </Enter>
                      )}
                    </motion.button>
                  </li>
                )
              })}
            </ul>
          </Enter>

          <Enter tier="panel" at={290} ready={heroReady} className={cn(CARD, "mt-4 hidden p-5 lg:block")}>
            <p className={LABEL}>Account health</p>
            <div className="mt-3">
              <p className="text-body-sm font-semibold text-ink">
                {completedChecks === null ? "Checks unavailable" : `${completedChecks} of 2 checks complete`}
              </p>
              <div
                {...(completedChecks === null ? { "aria-hidden": true } : {
                  role: "meter", "aria-label": "Account checks completed",
                  "aria-valuenow": completedChecks, "aria-valuemin": 0, "aria-valuemax": 2,
                })}
                className="mt-2 grid grid-cols-2 gap-1"
              >
                {[0, 1].map(index => (
                  <span key={index} className="h-1.5 overflow-hidden rounded-full bg-paper-sunken">
                    <span className={cn("block h-full origin-left rounded-full bg-ink transition-transform duration-base ease-emphasized motion-reduce:transition-none",
                      completedChecks !== null && completedChecks > index ? "scale-x-100" : "scale-x-0")} />
                  </span>
                ))}
              </div>
            </div>
            <EnterEach as="ul" tier="text" at={400} ready={heroReady} className="mt-4 space-y-2.5">
              <li className="flex items-center gap-2.5 text-caption font-bold text-ink-muted">
                {isEmailVerified ? <Check className="h-4 w-4 text-ink" aria-hidden /> : <Mail className="h-4 w-4 text-ink-subtle" aria-hidden />}
                Email {isEmailVerified === null ? "status unknown" : isEmailVerified ? "verified" : "pending"}
              </li>
              <li className="flex items-center gap-2.5 text-caption font-bold text-ink-muted">
                <Fingerprint
                  className={cn(
                    "h-4 w-4",
                    security?.twoFactorEnabled ? "text-ink" : "text-ink-subtle"
                  )}
                  aria-hidden
                />
                Two-factor · {security?.twoFactorEnabled === undefined ? "unknown" : security.twoFactorEnabled ? "on" : "off"}
              </li>
              <li className="flex items-center gap-2.5 text-caption font-bold text-ink-muted">
                <Monitor className="h-4 w-4 text-ink-subtle" aria-hidden />
                {sessionsCount ?? "—"} active {sessionsCount === 1 ? "session" : "sessions"}
              </li>
            </EnterEach>
          </Enter>
        </div>

        {/* ============ CONTENT ============ */}
        {/* Each section arrives as it scrolls into view: its heading line by line, then
            each card as the reader reaches it (`SectionCard`). The ones on the first
            screen arrive on the page's timeline, after the identity card. */}
        <div className="flex min-w-0 flex-col gap-9 sm:gap-11">
          {/* ---------- PROFILE ---------- */}
          <EnterInView as="section" at={260} id="profile" ref={setSectionRef("profile")} tabIndex={-1} aria-labelledby="section-profile" className={SECTION}>
            <SectionHeading id="section-profile" index="01" title="Profile" description="Your name, avatar and account details." onReturn={() => returnToSections("profile")} />
            <div className="flex flex-col gap-4">
              <SectionCard
                icon={IdCard}
                title="Profile details"
                description="Keep the name your friends see current."
                action={
                  <RefreshButton loading={loadingProfile} disabled={profileBusy} refresh={loadProfile} />
                }
              >
                <SkeletonSwap loading={!profileReady} skeleton={<LoadingRows count={2} />}>
                  <Enter tier="row" at={CARD_BODY_AT}>
                    <form
                      aria-busy={loadingProfile || profileWrite === "save"}
                      onSubmit={event => {
                        event.preventDefault()
                        void saveProfile("save")
                      }}
                      className="grid gap-4 sm:grid-cols-2"
                    >
                      <FieldGroup label="First name" error={profileErrors.firstName}>
                        {(field) => (
                        <Input
                          {...field}
                          ref={firstNameRef}
                          value={profileForm.firstName}
                          onChange={(e) => setDraft((s) => ({ ...s, firstName: e.target.value }))}
                          maxLength={100}
                          showCount
                        />
                        )}
                      </FieldGroup>
                      <FieldGroup label="Last name" error={profileErrors.lastName}>
                        {(field) => (
                        <Input
                          {...field}
                          value={profileForm.lastName}
                          onChange={(e) => setDraft((s) => ({ ...s, lastName: e.target.value }))}
                          maxLength={100}
                          showCount
                        />
                        )}
                      </FieldGroup>
                      <div className="grid gap-2 min-[360px]:grid-cols-2 sm:col-span-2 sm:flex sm:justify-end">
                        <Button type="button" variant="ghost" className="px-3"
                          disabled={profileBusy || (!profileErrors.firstName && !profileErrors.lastName && draft.firstName === undefined && draft.lastName === undefined)}
                          onClick={() => {
                            setDraft({})
                            setProfileErrors({})
                            firstNameRef.current?.focus()
                          }}>
                          Reset names
                        </Button>
                        <Button type="submit" disabled={!user || profileBusy} loading={profileWrite === "save"} className="px-3">
                          Save changes
                        </Button>
                      </div>
                    </form>

                    <div className="my-5 h-px bg-line" />

                    <div
                      className="flex flex-wrap items-center gap-3"
                      onDragOver={(e) => {
                        e.preventDefault()
                        setAvatarDragOver(true)
                      }}
                      onDragLeave={() => setAvatarDragOver(false)}
                      onDrop={(e) => {
                        e.preventDefault()
                        setAvatarDragOver(false)
                        const file = e.dataTransfer.files[0]
                        if (file) handleAvatarUpload(file)
                      }}
                    >
                      <div className="relative flex h-14 w-14 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-paper">
                        {resolvedAvatarUrl && !avatarError ? (
                          <Image
                            src={resolvedAvatarUrl}
                            alt="Profile"
                            fill
                            className="object-cover"
                            onError={() => setAvatarError(true)}
                            sizes="56px"
                            unoptimized
                          />
                        ) : (
                          <span className="text-title-sm font-bold text-ink">{initials}</span>
                        )}
                        {avatarUploading && (
                          <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-paper/80">
                            <Loader2 className="h-5 w-5 text-ink-muted motion-safe:animate-spin" aria-hidden />
                          </div>
                        )}
                      </div>

                      <label
                        className={cn(
                          "group flex min-w-0 flex-1 basis-36 cursor-pointer select-none items-center gap-3 rounded-lg border border-dashed p-3 transition-[color,background-color,border-color,transform] duration-base focus-within:ring-2 focus-within:ring-focus focus-within:ring-offset-2 motion-safe:active:scale-[.99] motion-reduce:transition-none",
                          avatarDragOver
                            ? "border-ink bg-ink/[0.04]"
                            : "border-line hover:border-line-strong hover:bg-paper-sunken",
                          profileBusy && "pointer-events-none opacity-60"
                        )}
                      >
                        <span
                          className={cn(
                            "hidden h-8 w-8 flex-shrink-0 items-center justify-center rounded-md border transition-[color,background-color,border-color,transform] duration-base motion-safe:group-hover:-translate-y-0.5 motion-reduce:transition-none sm:flex",
                            avatarDragOver
                              ? "border-ink bg-ink text-paper"
                              : "border-line bg-paper text-ink-subtle"
                          )}
                        >
                          {avatarDragOver ? <Upload className="h-4 w-4" aria-hidden /> : <Camera className="h-4 w-4" aria-hidden />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-caption font-bold text-ink">
                            {avatarDragOver ? "Drop to upload" : "Click or drag a photo to upload"}
                          </span>
                          <span className="mt-0.5 block text-caption font-semibold text-ink-muted">
                            JPG, PNG, WEBP · max 5 MB
                          </span>
                        </span>
                        <input
                          type="file"
                          className="sr-only"
                          accept="image/jpeg,image/png,image/webp"
                          aria-label="Upload profile photo"
                          disabled={profileBusy}
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            if (file) handleAvatarUpload(file)
                            e.currentTarget.value = ""
                          }}
                        />
                      </label>

                      {user?.profilePictureUrl && (
                        <Button variant="secondary" size="sm" className="min-h-11 max-sm:w-full" onClick={() => saveProfile("remove")} disabled={profileBusy} loading={profileWrite === "remove"}>
                          Remove
                        </Button>
                      )}
                    </div>
                  </Enter>
                </SkeletonSwap>
              </SectionCard>

              <SectionCard icon={BadgeCheck} title="Account" description="Your sign-in address, access and account ID." at={220}>
                <dl className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                  <MetricTile index={0} ready={profileReady} label="Email" value={currentEmail || "—"} />
                  <MetricTile index={1} ready={profileReady} label="Verified" value={isEmailVerified === null ? "—" : isEmailVerified ? "Yes" : "No"} />
                  <MetricTile index={2} ready={profileReady} label="Last login" value={formatDate(user?.lastLoginAt)} />
                  <MetricTile index={3} ready={profileReady} label="Roles" value={roles.length ? roles.join(", ") : "User"} />
                </dl>
                <Enter
                  tier="row"
                  at={CARD_BODY_AT + 160}
                  ready={profileReady}
                  className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-paper-sunken/80 p-3 sm:px-4"
                >
                  <div className="min-w-0">
                    <span className={LABEL}>User ID</span>
                    <span className="mt-1.5 block select-all [overflow-wrap:anywhere] font-mono text-caption font-bold text-ink-muted">
                      {user?.id || "—"}
                    </span>
                  </div>
                  <Button variant="secondary" size="sm" onClick={handleCopyUserId} disabled={!user?.id} className="min-h-11 shrink-0 max-sm:w-full">
                    <Copy className="h-4 w-4" aria-hidden />
                    Copy
                  </Button>
                </Enter>
              </SectionCard>
            </div>
          </EnterInView>

          {/* ---------- FRIENDS ---------- */}
          <EnterInView as="section" at={400} id="friends" ref={setSectionRef("friends")} tabIndex={-1} aria-labelledby="section-friends" className={SECTION}>
            <SectionHeading id="section-friends" index="02" title="Friends" description="Share tasks, start a chat or review requests." onReturn={() => returnToSections("friends")} />
            <div className="flex flex-col gap-4">
              <SectionCard icon={UserPlus} title="Add a friend" description="Use a one-time QR code, email or User ID.">
                <Link href="/connect" prefetch={false}
                  className="group mb-5 flex min-h-12 items-center gap-3 rounded-lg border border-line bg-paper-sunken px-4 text-body-sm font-semibold text-ink transition-[background-color,border-color,transform] duration-fast hover:border-line-strong hover:bg-accent-surface motion-safe:active:scale-[.99] motion-reduce:transition-none">
                  <QrCode size={20} aria-hidden /> My friend code <ArrowRight className="ml-auto transition-transform duration-base motion-safe:group-hover:translate-x-1 motion-reduce:transition-none" size={16} aria-hidden />
                </Link>
                <Enter tier="row" at={CARD_BODY_AT} className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))]">
                  <FieldGroup label="By email">
                    {(field) => (
                    <div className="flex flex-col gap-2 min-[380px]:flex-row">
                      <Input
                        {...field}
                        type="email"
                        autoComplete="off"
                        placeholder="friend@planora.app"
                        className="min-w-0"
                        value={friendEmailInput}
                        onChange={(e) => setFriendEmailInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.repeat && !e.nativeEvent.isComposing) void handleSendFriendRequest()
                        }}
                      />
                      <Button loading={sending.email} onClick={handleSendFriendRequest}>
                        <Send className="h-4 w-4" aria-hidden />
                        Send
                      </Button>
                    </div>
                    )}
                  </FieldGroup>
                  <FieldGroup label="By user ID">
                    {(field) => (
                    <div className="flex flex-col gap-2 min-[380px]:flex-row">
                      <Input
                        {...field}
                        autoComplete="off"
                        placeholder="Paste user ID"
                        value={friendIdInput}
                        onChange={(e) => setFriendIdInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.repeat && !e.nativeEvent.isComposing) void handleSendFriendRequestById()
                        }}
                        className="min-w-0 font-mono text-caption"
                      />
                      <Button variant="secondary" loading={sending.id} onClick={handleSendFriendRequestById}>
                        Add
                      </Button>
                    </div>
                    )}
                  </FieldGroup>
                </Enter>
              </SectionCard>

              {friendsFailed && (
                <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-4">
                  <p className="text-caption font-semibold text-ink-muted">Couldn’t refresh all friends and requests.</p>
                  <Button size="sm" className="min-h-11 max-sm:w-full" variant="secondary" loading={loadingFriends} onClick={() => void loadFriends()}>
                    Retry friends
                  </Button>
                </div>
              )}
              <ContactDirectory friends={friends} incoming={incomingRequests} outgoing={outgoingRequests} changePage={loadFriends}>
              {({ friends, incoming: incomingRequests, outgoing: outgoingRequests, changePage, showIncoming, showOutgoing, showFriends }) => (
                <>
              {(showIncoming || showOutgoing) && <div className="grid items-start gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
                {showIncoming && <SectionCard
                  icon={ArrowLeft}
                  title="Incoming"
                  description="Awaiting your decision."
                  at={220}
                  index={0}
                  action={
                    <Enter
                      as="span"
                      tier="chip"
                      at={CARD_BODY_AT}
                      ready={friendsReady}
                      className="rounded-full bg-paper-sunken px-2.5 py-1 text-caption font-bold tabular-nums text-ink-muted"
                    >
                      {incomingRequests?.length ?? "—"}
                    </Enter>
                  }
                >
                  <SkeletonSwap loading={!friendsReady} skeleton={<LoadingRows count={1} />}>
                    {!incomingRequests ? (
                      <EmptyState icon={ArrowLeft} title="Incoming requests unavailable" />
                    ) : incomingRequests.length ? (
                      <EnterEach as="ul" tier="row" at={CARD_BODY_AT} className="space-y-2.5">
                        {incomingRequests.map((request) => (
                          <li
                            key={request.friendshipId}
                            className={cn(ACTION_ROW, "flex flex-wrap items-center gap-3")}
                          >
                            <Avatar
                              src={request.profilePictureUrl}
                              firstName={request.firstName}
                              lastName={request.lastName}
                              email={request.email}
                              size={38}
                              className="flex-shrink-0 rounded-full"
                            />
                            <div className="min-w-0 flex-[1_1_10rem] [overflow-wrap:anywhere]">
                              <p className="text-body-sm font-bold text-ink">
                                {personName(request)}
                              </p>
                              <p className="mt-0.5 text-caption font-medium text-ink-muted">{request.email}</p>
                            </div>
                            <div className="ml-auto flex items-center gap-2">
                            <Button
                              size="icon"
                              className="rounded-full"
                              title="Accept request"
                              disabled={requestStates.has(request.friendshipId) || blocks.pendingId === request.userId}
                              loading={requestStates.get(request.friendshipId) === "accept"}
                              aria-label={`Accept request from ${personName(request)}`}
                              onClick={() => handleFriendRequest(request.friendshipId, "accept")}
                            >
                              <Check className="h-4 w-4" aria-hidden />
                            </Button>
                            <Button
                              size="icon"
                              className="rounded-full"
                              variant="secondary"
                              title="Reject request"
                              disabled={requestStates.has(request.friendshipId) || blocks.pendingId === request.userId}
                              loading={requestStates.get(request.friendshipId) === "reject"}
                              aria-label={`Reject request from ${personName(request)}`}
                              onClick={() => handleFriendRequest(request.friendshipId, "reject")}
                            >
                              <X className="h-4 w-4" aria-hidden />
                            </Button>
                            {blocks.block(request.userId, personName(request), requestStates.has(request.friendshipId))}
                            </div>
                          </li>
                        ))}
                      </EnterEach>
                    ) : (
                      <EmptyState icon={UserPlus} title="No incoming requests" />
                    )}
                  </SkeletonSwap>
                </SectionCard>}

                {showOutgoing && <SectionCard
                  icon={ArrowRight}
                  title="Outgoing"
                  description="Waiting for a response."
                  at={220}
                  index={1}
                  action={
                    <Enter
                      as="span"
                      tier="chip"
                      at={CARD_BODY_AT}
                      ready={friendsReady}
                      className="rounded-full bg-paper-sunken px-2.5 py-1 text-caption font-bold tabular-nums text-ink-muted"
                    >
                      {outgoingRequests?.length ?? "—"}
                    </Enter>
                  }
                >
                  <SkeletonSwap loading={!friendsReady} skeleton={<LoadingRows count={1} />}>
                    {!outgoingRequests ? (
                      <EmptyState icon={Send} title="Outgoing requests unavailable" />
                    ) : outgoingRequests.length ? (
                      <EnterEach as="ul" tier="row" at={CARD_BODY_AT} className="space-y-2.5">
                        {outgoingRequests.map((request) => (
                          <li
                            key={request.friendshipId}
                            className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-3"
                          >
                            <Avatar
                              src={request.profilePictureUrl}
                              firstName={request.firstName}
                              lastName={request.lastName}
                              email={request.email}
                              size={38}
                              className="flex-shrink-0 rounded-full opacity-70"
                            />
                            <div className="min-w-0 flex-[1_1_10rem] [overflow-wrap:anywhere]">
                              <p className="text-body-sm font-bold text-ink">
                                {personName(request)}
                              </p>
                              <p className="mt-0.5 text-caption font-medium text-ink-muted">{request.email}</p>
                            </div>
                            <span className="ml-auto rounded-full bg-paper-sunken px-2.5 py-1 text-caption font-semibold text-ink-muted">
                              Pending
                            </span>
                          </li>
                        ))}
                      </EnterEach>
                    ) : (
                      <EmptyState icon={Send} title="No outgoing requests" />
                    )}
                  </SkeletonSwap>
                </SectionCard>}
              </div>}

              {showFriends && <SectionCard
                icon={UsersIcon}
                title="Friends"
                description="Open a private conversation."
                at={290}
                action={
                  <Enter
                    as="span"
                    tier="chip"
                    at={CARD_BODY_AT}
                    ready={friendsReady}
                    className="rounded-full bg-paper-sunken px-2.5 py-1 text-caption font-bold tabular-nums text-ink-muted"
                  >
                    {friends?.totalCount ?? "—"}
                  </Enter>
                }
              >
                <SkeletonSwap loading={loadingFriends || !friendsReady} skeleton={<LoadingRows count={3} />}>
                  {!friends ? (
                    <EmptyState icon={UsersIcon} title="Friends unavailable" />
                  ) : friends.items.length ? (
                    <>
                      <EnterEach as="ul" tier="row" at={CARD_BODY_AT} className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))]">
                        {friends.items.map((friend) => (
                          <li
                            key={friend.id}
                            className={cn(ACTION_ROW, "flex flex-wrap items-center gap-2 hover:shadow-sm")}
                          >
                            <Link prefetch={false} href={"/chats?friendId=" + encodeURIComponent(friend.id)}
                              aria-label={`Message ${personName(friend)}`}
                              className="group flex min-h-11 min-w-0 flex-[1_1_14rem] items-center gap-2.5 rounded-lg transition-colors duration-fast active:bg-paper-sunken motion-reduce:transition-none">
                            <Avatar
                              src={friend.profilePictureUrl}
                              firstName={friend.firstName}
                              lastName={friend.lastName}
                              email={friend.email}
                              size={40}
                              className="flex-shrink-0 rounded-full"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-body-sm font-bold text-ink [overflow-wrap:anywhere]">
                                {personName(friend)}
                              </p>
                              <p className="mt-0.5 text-caption font-medium text-ink-muted">
                                Friends since {formatDateShort(friend.friendsSince)}
                              </p>
                            </div>
                              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper-sunken text-accent transition-colors duration-base group-hover:bg-ink group-hover:text-paper group-focus-visible:bg-ink group-focus-visible:text-paper motion-reduce:transition-none">
                                <MessageCircle size={18} aria-hidden className="motion-safe:transition-transform motion-safe:duration-base motion-safe:group-hover:-translate-y-0.5" />
                              </span>
                            </Link>
                            <div className="ml-auto flex items-center gap-1">
                            <Button
                              size="icon"
                              variant="ghost"
                              className="rounded-full text-ink-muted hover:text-alert"
                              title="Remove friend"
                              disabled={blocks.pendingId === friend.id}
                              loading={removingIds.has(friend.id)}
                              aria-label={`Remove ${personName(friend)}`}
                              onClick={() => handleRemoveFriend(friend.id)}
                            >
                              <UserX className="h-4 w-4" aria-hidden />
                            </Button>
                            {blocks.block(friend.id, personName(friend), removingIds.has(friend.id))}
                            </div>
                          </li>
                        ))}
                      </EnterEach>
                      <Pager
                        order={friends.items.length}
                        previousDisabled={!friends?.hasPreviousPage}
                        nextDisabled={!friends?.hasNextPage}
                        onPrevious={() => {
                          if (!friends?.hasPreviousPage) return
                          changePage(friends.pageNumber - 1)
                        }}
                        onNext={() => {
                          if (!friends?.hasNextPage) return
                          changePage(friends.pageNumber + 1)
                        }}
                        label={`Page ${friends.pageNumber} of ${friends.totalPages || 1} · ${friends.totalCount} ${friends.totalCount === 1 ? "friend" : "friends"}`}
                      />
                    </>
                  ) : (
                    <EmptyState icon={UsersIcon} title="No friends yet" description="Accepted friends will appear here." />
                  )}
                </SkeletonSwap>
              </SectionCard>}
                </>
              )}
              </ContactDirectory>
              {blocks.panel}
            </div>
          </EnterInView>

          {/* ---------- SECURITY ---------- */}
          <EnterInView as="section" at={540} id="security" ref={setSectionRef("security")} tabIndex={-1} aria-labelledby="section-security" className={SECTION}>
            <SectionHeading id="section-security" index="03" title="Security" description="Password, two-factor, sessions and account removal." onReturn={() => returnToSections("security")} />
            <div className="flex flex-col gap-4">
              <SectionCard
                icon={ShieldCheck}
                title="Overview"
                description="Current account protection at a glance."
                action={
                  <RefreshButton loading={loadingSecurity} refresh={() => loadSecurity()} />
                }
              >
                <SkeletonSwap loading={!securityReady} skeleton={<LoadingRows count={2} />}>
                  <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-3">
                    <MetricTile
                      index={0}
                      label="Two-factor"
                      value={security?.twoFactorEnabled === undefined ? "Unknown" : security.twoFactorEnabled ? "Enabled" : "Disabled"}
                      active={!!security?.twoFactorEnabled}
                    />
                    <MetricTile index={1} label="Active sessions" value={sessionsCount ?? "—"} />
                    <MetricTile
                      index={2}
                      label="Failed attempts"
                      value={security?.failedLoginAttempts ?? "—"}
                      active={security?.failedLoginAttempts === 0}
                    />
                    <MetricTile index={3} label="Locked until" value={formatDate(security?.lockedUntil)} />
                    <MetricTile index={4} label="Password changed" value={formatDateShort(security?.lastPasswordChange)} />
                    <MetricTile index={5} label="Email changed" value={formatDateShort(security?.lastEmailChange)} />
                  </dl>
                </SkeletonSwap>
              </SectionCard>

              <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr))]">
                <SectionCard icon={KeyRound} title="Password" description="Changing your password signs you out on all devices." at={220} index={0}>
                  <Enter tier="row" at={CARD_BODY_AT} className="flex flex-1 flex-col">
                    <ChangePasswordForm onChanged={handlePasswordChanged} />
                  </Enter>
                </SectionCard>

                <SectionCard icon={Mail} title="Email" description="Change the address, or verify the one you have." at={220} index={1}>
                  <Enter tier="row" at={CARD_BODY_AT} className="flex flex-1 flex-col">
                    <ChangeEmailForm
                      currentEmail={currentEmail}
                      verified={isEmailVerified}
                      onChanged={handleEmailChanged}
                      onResend={handleVerifyEmail}
                      resending={verifyingEmail}
                    />
                  </Enter>
                </SectionCard>
              </div>

              <SectionCard icon={Fingerprint} title="Two-factor authentication" description="Authenticator-based login protection." at={290}>
                {securityOwner && (
                  <TwoFactorControls
                    key={securityOwner}
                    enabled={security?.twoFactorEnabled}
                    loading={loadingSecurity || !securityReady}
                    refresh={loadSecurity}
                  />
                )}
              </SectionCard>

              <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr))]">
                <SectionCard icon={LogOut} title="Session control" description="Sign out everywhere." at={360} index={0}>
                  <Enter tier="row" at={CARD_BODY_AT} className="flex flex-1 flex-col">
                    <p className="text-caption font-semibold leading-relaxed text-ink-muted">
                      This includes the device you&apos;re using now.
                    </p>
                    <div className="mt-auto flex flex-col gap-3 pt-4">
                      <Input
                        type="password"
                        placeholder="Your password"
                        aria-label="Your password, to sign out everywhere"
                        autoComplete="current-password"
                        disabled={revokingAll}
                        value={revokeAllPassword}
                        onChange={(e) => setRevokeAllPassword(e.target.value)}
                      />
                      <Button variant="secondary" onClick={handleRevokeAllSessions} loading={revokingAll} disabled={!revokeAllPassword.trim() || deletingAccount || !!revokingSessionId}>
                        Revoke all
                      </Button>
                    </div>
                  </Enter>
                </SectionCard>

                <SectionCard icon={Trash2} title="Delete account" description="Permanent and irreversible." at={360} index={1}>
                  <Enter tier="row" at={CARD_BODY_AT} className="flex flex-1 flex-col">
                    <p className="text-caption font-semibold leading-relaxed text-ink-muted">
                      Erases your profile, tasks and shares. This cannot be undone.
                    </p>
                    <div className="mt-auto flex flex-col gap-3 pt-4">
                      <Input
                        type="password"
                        placeholder="Confirm with password"
                        aria-label="Your password, to delete your account"
                        autoComplete="current-password"
                        value={deletePassword}
                        onChange={(e) => setDeletePassword(e.target.value)}
                      />
                      <Button variant="destructive" onClick={handleDeleteAccount} loading={deletingAccount} disabled={!deletePassword.trim() || revokingAll || !!revokingSessionId}>
                        Delete
                      </Button>
                    </div>
                  </Enter>
                </SectionCard>
              </div>
            </div>
          </EnterInView>

          {/* ---------- SESSIONS ---------- */}
          <EnterInView as="section" at={680} id="sessions" ref={setSectionRef("sessions")} tabIndex={-1} aria-labelledby="section-sessions" className={SECTION}>
            <SectionHeading id="section-sessions" index="04" title="Sessions" description="Devices currently signed in to your account." onReturn={() => returnToSections("sessions")} />
            <SectionCard
              icon={Monitor}
              title="Active sessions"
              description="Revoke any device you don't recognise."
              action={
                <RefreshButton loading={loadingSessions} refresh={loadSessions} />
              }
            >
              <SkeletonSwap loading={loadingSessions || !loaded.has("sessions")} skeleton={<LoadingRows count={3} />}>
                {sessions === null ? (
                  <EmptyState icon={Monitor} title="Couldn't load sessions" description="Refresh to check your signed-in devices." />
                ) : sessions.length ? (
                  <EnterEach as="ul" tier="row" at={CARD_BODY_AT} className="space-y-2.5">
                    {sessions.map((session) => {
                      const mobile = /iphone|android|mobile|ios/i.test(`${session.deviceName} ${session.browser}`)
                      const DeviceIcon = mobile ? Smartphone : Monitor
                      return (
                        <li
                          key={session.id}
                          className={cn(
                            "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-lg border p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:p-4",
                            session.isCurrent
                              ? "border-line border-l-[3px] border-l-ink bg-paper-sunken"
                              : "border-line transition-[border-color,background-color] duration-fast hover:border-line-strong focus-within:border-line-strong focus-within:bg-paper-sunken/50 motion-reduce:transition-none"
                          )}
                        >
                          <span
                            className={cn(
                              "flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md",
                              session.isCurrent
                                ? "bg-ink text-paper"
                                : "bg-paper-sunken text-ink-muted"
                            )}
                          >
                            <DeviceIcon className="h-4 w-4" aria-hidden />
                          </span>
                          <div className="min-w-0 [overflow-wrap:anywhere]">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-body-sm font-bold text-ink">
                                {[session.deviceName, session.browser].filter(Boolean).join(" · ") || "Device"}
                              </span>
                              {session.isCurrent && (
                                <span className="text-caption font-bold uppercase tracking-wider text-ink-muted">
                                  This device
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-caption font-medium leading-relaxed tabular-nums text-ink-muted">
                              {session.ipAddress || "—"} · {session.location || "Unknown"} · {formatDate(session.lastActivityAt || session.createdAt)}
                            </p>
                          </div>
                          {session.isCurrent ? (
                            <span className="ml-auto flex-shrink-0 rounded-full bg-paper px-2.5 py-1 text-caption font-bold text-ink-muted max-sm:hidden">Active</span>
                          ) : (
                            <Button size="sm" variant="secondary" className="min-h-11 max-sm:col-span-2" loading={revokingSessionId === session.id} disabled={revokingAll || deletingAccount || !!revokingSessionId} onClick={() => handleRevokeSession(session.id)}>
                              Revoke
                            </Button>
                          )}
                        </li>
                      )
                    })}
                  </EnterEach>
                ) : (
                  <EmptyState icon={Monitor} title="No active sessions" description="New sessions will appear here after sign-in." />
                )}
              </SkeletonSwap>
            </SectionCard>
          </EnterInView>

          {/* ---------- HISTORY ---------- */}
          <EnterInView as="section" at={820} id="history" ref={setSectionRef("history")} tabIndex={-1} aria-labelledby="section-history" className={SECTION}>
            <SectionHeading id="section-history" index="05" title="History" description="Recent authentication activity." onReturn={() => returnToSections("history")} />
            <SectionCard
              icon={HistoryIcon}
              title="Sign-in events"
              description="Newest first."
              action={
                <div className="flex flex-wrap items-center gap-1">
                  {!!history?.totalCount && newestEvent && (
                    <Button type="button" className="min-h-11" size="sm" variant="ghost" disabled={loadingHistory}
                      onClick={() => setClearThrough(newestEvent)}>
                      Clear history
                    </Button>
                  )}
                  <RefreshButton loading={loadingHistory} refresh={() => loadHistory()} />
                </div>
              }
            >
              <ConfirmDialog
                isOpen={!!clearThrough}
                title="Clear sign-in history?"
                description="This removes earlier sign-ins from your profile on all devices. Security records are retained. Your current sessions stay signed in."
                confirmText="Clear history"
                onClose={() => setClearThrough(undefined)}
                onConfirm={() => { if (clearThrough) void loadHistory(1, clearThrough) }}
              />
              <SkeletonSwap loading={!loaded.has("history") || (loadingHistory && !history)} skeleton={<LoadingRows count={4} />}>
                {history === null ? (
                  <EmptyState icon={HistoryIcon} title="Couldn't load history" description="Refresh to check your sign-in events." />
                ) : history.items.length ? (
                  <>
                    <EnterEach as="ul" tier="row" at={CARD_BODY_AT} className="divide-y divide-line">
                      {history.items.map((entry) => (
                        <li
                          key={entry.id}
                          className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5 py-4 first:pt-0 last:pb-0 [overflow-wrap:anywhere]"
                        >
                          <div className="text-body-sm font-bold tabular-nums text-ink">
                            {formatDate(entry.loginAt)}
                          </div>
                          <span className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-semibold",
                            entry.isSuccessful ? "bg-paper-sunken text-ink-muted" : "bg-alert-surface text-alert")}>
                            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
                            {entry.isSuccessful ? "Success" : "Failed"}
                          </span>
                          <p className="col-span-2 text-caption font-medium leading-relaxed tabular-nums text-ink-muted">
                            {[entry.browser, entry.device].filter(Boolean).join(" · ") || entry.userAgent} · {entry.location || "Unknown"} · {entry.ipAddress}
                          </p>
                          {!entry.isSuccessful && entry.failureReason && (
                            <p className="col-span-2 text-caption font-semibold text-ink">
                              Reason: {entry.failureReason}
                            </p>
                          )}
                        </li>
                      ))}
                    </EnterEach>
                    {history.totalPages > 1 && (
                      <Pager
                        order={history.items.length}
                        previousDisabled={loadingHistory || !history.hasPreviousPage}
                        nextDisabled={loadingHistory || !history.hasNextPage}
                        onPrevious={() => {
                          if (!history?.hasPreviousPage) return
                          loadHistory(history.pageNumber - 1)
                        }}
                        onNext={() => {
                          if (!history?.hasNextPage) return
                          loadHistory(history.pageNumber + 1)
                        }}
                        label={`Page ${history.pageNumber} of ${history.totalPages || 1} · ${history.totalCount} events`}
                      />
                    )}
                  </>
                ) : (
                  <EmptyState icon={HistoryIcon} title="No login history" description="Authentication events will appear here." />
                )}
              </SkeletonSwap>
            </SectionCard>
          </EnterInView>

          {/* ---------- ADMIN (role-gated) ---------- */}
          {isAdmin && (
            <EnterInView as="section" at={960} id="admin" ref={setSectionRef("admin")} tabIndex={-1} aria-labelledby="section-admin" className={SECTION}>
              <SectionHeading id="section-admin" index="06" title="Admin" description="Platform statistics and user operations." onReturn={() => returnToSections("admin")} />
              <div className="flex flex-col gap-4">
                <SectionCard
                  icon={Activity}
                  title="Statistics"
                  description="Live account totals."
                  action={
                    <RefreshButton loading={loadingAdmin} refresh={() => loadAdmin()} />
                  }
                >
                  <SkeletonSwap loading={!adminStats && (!adminFailed || loadingAdmin)} skeleton={<LoadingRows count={2} />}>
                    {adminStats ? (
                      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
                        <MetricTile index={0} label="Total users" value={adminStats.totalUsers} />
                        <MetricTile index={1} label="Active users" value={adminStats.activeUsers} />
                        <MetricTile index={2} label="Locked users" value={adminStats.lockedUsers} active={!adminStats.lockedUsers} />
                        <MetricTile index={3} label="2FA users" value={adminStats.usersWithTwoFactor} />
                        <MetricTile index={4} label="New today" value={adminStats.newUsersToday} />
                        <MetricTile index={5} label="This week" value={adminStats.newUsersThisWeek} />
                        <MetricTile index={6} label="This month" value={adminStats.newUsersThisMonth} />
                        <MetricTile index={7} label="Updated" value={formatDateShort(adminStats.lastUpdated)} />
                      </dl>
                    ) : <p className={LABEL}>Statistics unavailable</p>}
                  </SkeletonSwap>
                </SectionCard>

                <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,1fr)]">
                  <SectionCard icon={Search} title="User management" description="Search and filter accounts." at={220} index={0}>
                    <Enter tier="row" at={CARD_BODY_AT} className="grid gap-3 sm:grid-cols-2 [&_input]:min-w-0">
                      <Input
                        placeholder="Search name or email"
                        aria-label="Search users by name or email"
                        value={adminSearch}
                        onChange={(e) => setAdminSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") loadAdmin(1, adminFilters)
                        }}
                      />
                      <Input placeholder="Status" aria-label="Filter by status" value={adminStatus} onChange={(e) => setAdminStatus(e.target.value)} />
                      <Input
                        type="date"
                        aria-label="Created from"
                        value={adminCreatedFrom}
                        onChange={(e) => setAdminCreatedFrom(e.target.value)}
                      />
                      <Input
                        type="date"
                        aria-label="Created to"
                        value={adminCreatedTo}
                        onChange={(e) => setAdminCreatedTo(e.target.value)}
                      />
                    </Enter>
                    <Enter tier="row" at={CARD_BODY_AT + 60} className="mt-3">
                      <Button
                        variant="secondary"
                        className="max-sm:w-full"
                        onClick={() => loadAdmin(1, adminFilters)}
                      >
                        <Search className="h-4 w-4" aria-hidden />
                        Apply filters
                      </Button>
                    </Enter>

                    <SkeletonSwap className="mt-4" loading={loadingAdmin || !loaded.has("admin")} skeleton={<LoadingRows count={4} />}>
                      {adminUsers?.items?.length ? (
                        <>
                          <EnterEach as="ul" tier="row" at={CARD_BODY_AT + 120} className="space-y-2">
                            {adminUsers.items.map((adminUser) => (
                              <li
                                key={adminUser.id}
                                className={cn(ACTION_ROW, "flex flex-wrap items-center gap-3",
                                  selectedUser?.id === adminUser.id && "border-line-strong bg-paper-sunken")}
                              >
                                <Avatar
                                  firstName={adminUser.firstName}
                                  lastName={adminUser.lastName}
                                  email={adminUser.email}
                                  size={38}
                                  className="flex-shrink-0 rounded-full"
                                />
                                <div className="min-w-0 flex-[1_1_9rem] [overflow-wrap:anywhere]">
                                  <p className="text-body-sm font-bold text-ink">
                                    {personName(adminUser)}
                                  </p>
                                  <p className="mt-0.5 text-caption font-medium text-ink-muted">
                                    {adminUser.email} · {adminUser.status}
                                  </p>
                                </div>
                                <Button size="sm" variant="secondary" className="ml-auto min-h-11"
                                  aria-current={selectedUser?.id === adminUser.id ? "true" : undefined}
                                  onClick={() => handleLoadUserDetail(adminUser.id)}>
                                  View
                                </Button>
                              </li>
                            ))}
                          </EnterEach>
                          <Pager
                            order={adminUsers.items.length}
                            previousDisabled={!adminUsers.hasPreviousPage}
                            nextDisabled={!adminUsers.hasNextPage}
                            onPrevious={() => loadAdmin(adminUsers.pageNumber - 1)}
                            onNext={() => loadAdmin(adminUsers.pageNumber + 1)}
                            label={`Page ${adminUsers.pageNumber} of ${adminUsers.totalPages || 1}`}
                          />
                        </>
                      ) : adminFailed ? (
                        <EmptyState icon={RefreshCw} title="Couldn't load admin data" description="Use Refresh to try again." />
                      ) : (
                        <EmptyState icon={Search} title="No users found" />
                      )}
                    </SkeletonSwap>
                  </SectionCard>

                  <SectionCard icon={User} title="User detail" description="Selected account." at={220} index={1}
                    className="xl:sticky xl:top-[var(--bar-clearance)]">
                    {/* Keyed by the account: choosing another one brings its details in. */}
                    {selectedUser ? (
                      <Enter key={selectedUser.id} tier="row" at={CARD_BODY_AT} className="space-y-4">
                        <div className="flex items-center gap-3">
                          <Avatar
                            src={selectedUser.profilePictureUrl}
                            firstName={selectedUser.firstName}
                            lastName={selectedUser.lastName}
                            email={selectedUser.email}
                            size={48}
                            className="flex-shrink-0 rounded-full"
                          />
                          <div className="min-w-0">
                            <p className="text-body font-bold text-ink [overflow-wrap:anywhere]">
                              {selectedUser.fullName || personName(selectedUser)}
                            </p>
                            <p className="mt-0.5 text-body-sm font-medium text-ink-muted [overflow-wrap:anywhere]">
                              {selectedUser.email}
                            </p>
                          </div>
                        </div>
                        <EnterEach tier="row" at={CARD_BODY_AT + 60} className="grid gap-2.5">
                          <InfoTile label="Status" value={selectedUser.status} icon={Activity} />
                          <InfoTile
                            label="2FA"
                            value={selectedUser.twoFactorEnabled ? "Enabled" : "Disabled"}
                            icon={Fingerprint}
                          />
                          <InfoTile label="Locked until" value={formatDate(selectedUser.lockedUntil)} icon={Lock} />
                          <InfoTile label="Member since" value={formatDateShort(selectedUser.createdAt)} icon={CalendarDays} />
                        </EnterEach>
                      </Enter>
                    ) : (
                      <EmptyState icon={User} title="No user selected" description="Choose a user from the management list." />
                    )}
                  </SectionCard>
                </div>
              </div>
            </EnterInView>
          )}
        </div>
      </div>
    </div>
  )
}
