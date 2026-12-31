"use client"

import { suggestEmailDomain } from "@/lib/auth-flow"

/**
 * "Did you mean alex@gmail.com?" under an email field.
 *
 * A mistyped domain is the one sign-up mistake that fails silently: the account is
 * created, the verification and reset emails go to an address nobody reads, and the
 * person finds out weeks later. The fix is one tap, and the suggestion comes only from a
 * list of exact known typos (`suggestEmailDomain`), never from a guess.
 *
 * Callers pass the value as it was when the field lost focus, not on every keystroke —
 * "alex@gmai" is a typo only once the person has stopped typing.
 *
 * The suggestion can be longer than the field. Wrap the address as a unit first
 * and give the button real height so it can't steal a tap from the input above.
 */
export function EmailSuggestion({ email, onAccept }: { email: string; onAccept: (suggestion: string) => void }) {
  const suggestion = suggestEmailDomain(email)
  if (!suggestion) return null

  return (
    <p className="mt-1 flex animate-slide-up flex-wrap items-baseline gap-x-1 text-body-sm text-ink-muted">
      Did you mean{" "}
      <button
        type="button"
        onClick={() => onAccept(suggestion)}
        className="min-h-control min-w-0 rounded-sm text-left font-semibold text-ink underline decoration-line-strong underline-offset-4 transition-colors duration-fast [overflow-wrap:anywhere] hover:decoration-ink active:text-ink-muted"
      >
        {suggestion}<span aria-hidden="true">?</span>
      </button>
    </p>
  )
}
