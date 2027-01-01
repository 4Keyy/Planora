"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { ArrowLeft, Check, QrCode, UserPlus, X } from "lucide-react"
import { AppShell } from "@/components/layout/app-shell"
import { Enter } from "@/components/animated/entrance"
import { Button } from "@/components/ui/button"
import { api, parseApiResponse, type ApiResponse } from "@/lib/api"
import { sessionSignal } from "@/lib/session-epoch"
import { UI_LOCALE } from "@/lib/datetime"

type Issued = { version: string; image: string; expiresAtUtc: string }
type Preview = { displayName: string; proof: string }

export default function Connect() {
  const [entry, setEntry] = useState<{ hash: string; version: number; dismissed?: boolean }>()
  useLayoutEffect(() => {
    function consume() {
      if (location.pathname !== "/connect") return
      const hash = window.location.hash
      if (hash || location.search) history.replaceState(history.state, "", "/connect")
      // Reusing a tab for the next scan can trigger only a hash change.
      // Effect replay after the fragment has been cleared keeps the current scan.
      setEntry(previous => !hash && previous ? previous : { hash, version: (previous?.version ?? 0) + 1 })
    }
    consume()
    window.addEventListener("hashchange", consume)
    return () => window.removeEventListener("hashchange", consume)
  }, [])

  if (!entry) return null
  return (
    <AppShell>
      <div className="mx-auto max-w-md text-ink">
        <Link href="/profile#friends" className="group -ml-3 inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-body-sm font-semibold text-ink transition-colors duration-fast hover:bg-paper-sunken active:bg-line">
          <ArrowLeft size={16} aria-hidden className="transition-transform duration-fast ease-emphasized motion-safe:group-hover:-translate-x-0.5" />
          Friends
        </Link>
        <Enter tier="panel" at={80}>
          <section aria-live="polite" className="mt-2 flex flex-col items-center gap-4 rounded-xl border border-line bg-paper p-4 text-center shadow-sm sm:mt-4 sm:gap-5 sm:p-8">
            {entry.hash ? (
              <Confirm key={entry.version} hash={entry.hash}
                dismiss={() => setEntry({ hash: "", version: entry.version, dismissed: true })} />
            ) : <Issue restoreFocus={entry.dismissed} />}
          </section>
        </Enter>
      </div>
    </AppShell>
  )
}

function Confirm({ hash, dismiss }: { hash: string; dismiss: () => void }) {
  const [preview, setPreview] = useState<Preview>()
  const [phase, setPhase] = useState<"loading" | "ready" | "sending" | "sent" | "failed">("loading")
  const code = hash.slice(1)
  const sending = useRef(false)
  useEffect(() => {
    if (!/^[\w-]{43}$/.test(code)) {
      setPhase("failed")
      return
    }
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, sessionSignal()])
    api.post<ApiResponse<Preview>>("/friendships/codes/preview", { code }, { signal })
      .then(({ data }) => {
        if (signal.aborted) return
        const value = parseApiResponse(data)
        if (!value || typeof value.displayName !== "string" || !value.displayName.trim()
          || typeof value.proof !== "string" || !value.proof) throw new Error("Missing preview")
        setPreview(value)
        setPhase("ready")
      }).catch(() => { if (!signal.aborted) setPhase("failed") })
    return () => controller.abort()
  }, [code])

  async function send() {
    if (!preview || sending.current) return
    sending.current = true
    setPhase("sending")
    const signal = sessionSignal()
    try {
      await api.post("/friendships/codes/send", { code, proof: preview.proof }, { signal })
      if (!signal.aborted) setPhase("sent")
    } catch {
      if (!signal.aborted) setPhase("failed")
    } finally { setPreview(undefined) }
  }
  return (
    <>
      <div className="relative flex w-full items-center justify-center">
        <div className="grid h-14 w-14 place-items-center rounded-full bg-paper-sunken" aria-hidden>
          {phase === "sent" ? <Check size={26} className="motion-safe:animate-fade-in" /> : <UserPlus size={26} />}
        </div>
        <div className="absolute right-0">
          <Button type="button" className="h-11 w-11 p-0" variant="ghost"
            aria-label={phase === "sent" || phase === "failed" ? "Close result" : "Cancel scan"}
            disabled={phase === "sending"} onClick={dismiss}>
            <X size={18} aria-hidden />
          </Button>
        </div>
      </div>
      <h1 className="w-full text-balance text-title font-bold tracking-tight [overflow-wrap:anywhere]">
        {phase === "failed" ? "Code unavailable" : phase === "sent" ? "Request sent"
          : phase === "loading" ? "Checking code…" : preview?.displayName}
      </h1>
      {phase !== "loading" && <p className="text-pretty text-body-sm text-ink-muted motion-safe:animate-fade-in">
        {phase === "failed" ? "Check your requests and verified account. To try again, scan a fresh code."
          : phase === "sent" ? "You’ll be friends once they accept."
            : "Check the name before sending. They’ll need to accept your request."}
      </p>}
      {preview && <Button className="w-full motion-safe:animate-fade-in" loading={phase === "sending"} disabled={phase !== "ready"} onClick={send}>Send friend request</Button>}
    </>
  )
}

function Issue({ restoreFocus }: { restoreFocus?: boolean }) {
  // Keep the version for a repeat revocation even when the image can no longer be trusted.
  const [pass, setPass] = useState<Omit<Issued, "image"> & { image?: string }>()
  const [busy, setBusy] = useState<"issue" | "revoke" | null>(null)
  const [notice, setNotice] = useState("")
  const pending = useRef(false)
  const issueButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (restoreFocus) issueButton.current?.focus()
  }, [restoreFocus])
  useEffect(() => {
    if (!pass) return
    const expires = Date.parse(pass.expiresAtUtc)
    const expire = () => {
      if (Date.now() < expires) return
      setPass(undefined)
      setNotice("Code expired")
    }
    const timeout = setTimeout(expire, Math.max(0, expires - Date.now()))
    window.addEventListener("pageshow", expire)
    document.addEventListener("visibilitychange", expire)
    return () => {
      clearTimeout(timeout)
      window.removeEventListener("pageshow", expire)
      document.removeEventListener("visibilitychange", expire)
    }
  }, [pass])

  async function change(revoke: boolean) {
    if (pending.current || (revoke && !pass)) return
    pending.current = true
    setBusy(revoke ? "revoke" : "issue")
    setNotice("")
    const signal = sessionSignal()
    try {
      if (revoke && pass) {
        setPass({ version: pass.version, expiresAtUtc: pass.expiresAtUtc })
        await api.post("/friendships/codes/revoke", { version: pass.version }, { signal })
        if (!signal.aborted) {
          setPass(undefined)
          setNotice("This code is no longer active.")
        }
      } else {
        const { data } = await api.post<ApiResponse<Issued>>("/friendships/codes", {}, { signal })
        if (signal.aborted) return
        const issued = parseApiResponse(data)
        if (!issued || !/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(issued.image)
          || !issued.version || !(Date.parse(issued.expiresAtUtc) > Date.now())) throw new Error("Invalid code")
        setNotice("")
        setPass(issued)
      }
    } catch {
      if (!signal.aborted) {
        // The server might already have replaced this version when the response was lost.
        if (!revoke) setPass(undefined)
        setNotice(revoke ? "Couldn’t confirm revocation. Retry or replace the code before sharing."
          : pass ? "Couldn’t confirm the replacement. Create a fresh code before sharing."
            : "Couldn’t create a code. Check your verified email and connection.")
      }
    } finally {
      pending.current = false
      setBusy(null)
    }
  }

  return (
    <>
      <h1 className="text-title font-bold tracking-tight">My friend code</h1>
      {/* Keep the scan area in place. A code being replaced or revoked must
          vanish immediately, even while the server is confirming the change. */}
      <div className="grid aspect-square w-full max-w-64 place-items-center rounded-lg border border-line bg-paper-sunken">
        {pass?.image && !busy ? (
          <Image unoptimized src={pass.image} alt="One-time friend request code" width={252} height={252}
            className="aspect-square h-auto w-full rounded-lg motion-safe:animate-fade-in" />
        ) : (
          <div className="grid justify-items-center gap-3 text-body-sm text-ink-muted">
            <QrCode size={72} strokeWidth={1.25} aria-hidden />
            {busy && <span role="status">{busy === "revoke" ? "Revoking code…" : "Creating code…"}</span>}
          </div>
        )}
      </div>
      {pass?.image ? (
        <>
          <p className="text-body-sm font-semibold tabular-nums">One request · Expires at <time dateTime={pass.expiresAtUtc}>{new Date(pass.expiresAtUtc).toLocaleTimeString(UI_LOCALE)}</time></p>
          <p className="text-pretty text-body-sm text-ink-muted">Have your friend sign in on their phone and scan with the camera. You still choose whether to accept.</p>
        </>
      ) : <p className="text-pretty text-body-sm text-ink-muted">Show a friend a one-time QR code for five minutes. A new code replaces your previous one.</p>}
      {notice && <p role="status" className="text-pretty text-body-sm font-semibold motion-safe:animate-fade-in">{notice}</p>}
      <div className="flex w-full flex-col gap-2 sm:flex-row sm:gap-3">
        <Button ref={issueButton} className="flex-auto" disabled={!!busy} loading={busy === "issue"} onClick={() => change(false)}>{pass ? "Replace code" : "Show my QR code"}</Button>
        {pass && <Button className="flex-auto" variant="outline" disabled={!!busy} loading={busy === "revoke"} onClick={() => change(true)}>
          {pass.image || busy === "revoke" ? "Revoke code" : "Retry revocation"}
        </Button>}
      </div>
    </>
  )
}
