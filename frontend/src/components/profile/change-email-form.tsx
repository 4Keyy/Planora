"use client"

import { useRef, useState, type FormEvent } from "react"
import { Check, Mail, MailWarning } from "lucide-react"
import { api } from "@/lib/api"
import { sessionSignal } from "@/lib/session-epoch"
import { getAccountChangeErrorKind, getAuthRequestMessage } from "@/lib/errors"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { PasswordInput } from "@/components/auth/password-input"
import { EmailSuggestion } from "@/components/auth/email-suggestion"
import { AuthBanner } from "@/components/auth/auth-chrome"
import { cn } from "@/lib/utils"

/**
 * Changing or re-verifying the email from the profile.
 *
 * The same honesty pass as the password form: labelled fields instead of placeholders that
 * disappear on the first keystroke, the button blocked while the request is in flight, the
 * domain-typo fix the sign-up form already offers, and each refusal on its field — "that
 * address is taken" on the address, "wrong password" on the password — instead of one
 * vanishing "Failed to change email" toast.
 */
type FieldErrors = Partial<Record<"newEmail" | "password", string>>

export function ChangeEmailForm({
  currentEmail,
  verified,
  onChanged,
  onResend,
  resending,
}: {
  currentEmail: string | null | undefined
  verified: boolean | null
  onChanged: (email: string, notificationFailed: boolean) => void
  onResend: () => void
  resending: boolean
}) {
  const [newEmail, setNewEmail] = useState("")
  const [blurredEmail, setBlurredEmail] = useState("")
  const [password, setPassword] = useState("")
  const [errors, setErrors] = useState<FieldErrors>({})
  const [banner, setBanner] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)
  // Both fields stay editable during the POST, including the domain suggestion.
  const edits = useRef({ email: 0, password: 0 })
  const editEmail = (value: string) => {
    edits.current.email++
    setNewEmail(value)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (lock.current) return
    setBanner(null)
    const email = newEmail.trim()
    const found: FieldErrors = {}
    if (email.length > 255) found.newEmail = "At most 255 characters"
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) found.newEmail = "Enter a valid email address"
    else if (email.toLowerCase() === (currentEmail ?? "").toLowerCase()) found.newEmail = "That is already your email"
    if (!password) found.password = "Enter your password to confirm"
    setErrors(found)
    const first = Object.keys(found)[0]
    if (first) {
      event.currentTarget.querySelector<HTMLInputElement>(`[data-field="${first}"]`)?.focus()
      return
    }

    const submitted = { ...edits.current }
    const session = sessionSignal()
    lock.current = true
    setSaving(true)
    try {
      const { data } = await api.post<{ notificationFailed?: boolean }>("/auth/api/v1/users/me/change-email", { newEmail: email, password })
      if (session.aborted) return
      if (edits.current.email === submitted.email) {
        setNewEmail("")
        setBlurredEmail("")
      }
      if (edits.current.password === submitted.password) setPassword("")
      onChanged(email, data?.notificationFailed === true)
    } catch (err: unknown) {
      if (session.aborted) return
      const kind = getAccountChangeErrorKind(err)
      if ((kind === "wrong-password" && edits.current.password !== submitted.password) ||
        ((kind === "email-taken" || kind === "invalid-email") && edits.current.email !== submitted.email)) {
        setBanner("Your email was not changed. Review your edits and try again.")
      } else if (kind === "wrong-password") {
        setErrors({ password: "That password isn't right." })
      } else if (kind === "email-taken" || kind === "invalid-email") {
        setErrors({ newEmail: kind === "email-taken" ? "Another account already uses this address." : "Enter a valid email address" })
      } else setBanner(getAuthRequestMessage(kind === "rate-limited" || kind === "network" ? kind : "unknown"))
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} aria-busy={saving} noValidate className="flex min-w-0 flex-1 flex-col">
      <div className="space-y-4 sm:space-y-5">
        <div
          className={cn(
            "flex flex-wrap items-center gap-3 rounded-lg border p-3 transition-colors duration-fast motion-reduce:transition-none",
            verified !== false ? "border-line bg-paper-sunken" : "border-warn/30 bg-warn-surface",
          )}
        >
          {verified === null ? (
            <Mail className="h-4 w-4 flex-shrink-0 text-ink-muted" aria-hidden="true" />
          ) : verified ? (
            <Check className="h-4 w-4 flex-shrink-0 text-ink" aria-hidden="true" />
          ) : (
            <MailWarning className="h-4 w-4 flex-shrink-0 text-warn" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-[1_1_10rem]">
            <span className="block text-body-sm font-semibold text-ink [overflow-wrap:anywhere]">{currentEmail || "—"}</span>
            <span className={cn("mt-0.5 block text-caption font-semibold", verified !== false ? "text-ink-muted" : "text-warn")}>
              {verified === null ? "Verification status unavailable" : verified ? "Verified" : "Not verified yet"}
            </span>
          </span>
          {verified === false && (
            <Button type="button" variant="outline" size="sm" onClick={onResend} loading={resending} className="min-h-11 flex-auto max-sm:w-full">
              Send link again
            </Button>
          )}
        </div>

        <Field label="New email" error={errors.newEmail}>
          {(field) => (
            <div>
              <Input
                {...field}
                type="email"
                data-field="newEmail"
                inputMode="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={newEmail}
                onChange={(e) => editEmail(e.target.value)}
                onBlur={(e) => setBlurredEmail(e.target.value)}
              />
              <EmailSuggestion
                email={blurredEmail}
                onAccept={(s) => {
                  editEmail(s)
                  setBlurredEmail(s)
                }}
              />
            </div>
          )}
        </Field>
        <Field label="Password" hint="To confirm it's you." error={errors.password}>
          {(field) => (
            <PasswordInput
              {...field}
              data-field="password"
              value={password}
              onChange={(e) => {
                edits.current.password++
                setPassword(e.target.value)
              }}
              capsLockHint
              autoComplete="current-password"
            />
          )}
        </Field>
        <AuthBanner message={banner} />
      </div>
      <div className="mt-auto pt-5 sm:pt-6">
        <Button type="submit" loading={saving} className="w-full">
          Change email
        </Button>
      </div>
    </form>
  )
}
