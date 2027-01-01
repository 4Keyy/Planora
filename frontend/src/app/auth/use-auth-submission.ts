"use client"

import { useEffect, useRef, useState } from "react"

/** Enter, a button click and code autofill can all submit before React disables the button. */
export function useAuthSubmission() {
  const [submitting, setSubmitting] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  function begin() {
    if (pending.current || !mounted.current) return false
    pending.current = true
    setSubmitting(true)
    return true
  }

  function finish() {
    pending.current = false
    if (mounted.current) setSubmitting(false)
  }

  return { submitting, begin, finish, isCurrent: () => mounted.current }
}
