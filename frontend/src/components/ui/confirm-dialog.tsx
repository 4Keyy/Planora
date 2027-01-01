"use client"

import * as React from "react"
import { AlertTriangle, X } from "lucide-react"
import { Button } from "./button"
import type { ButtonProps } from "./button"
import { Overlay } from "./overlay"

interface ConfirmDialogProps {
    isOpen: boolean
    onClose: () => void
    /** Receives whether the "don't ask again" box was ticked (always false when no checkbox is shown). */
    onConfirm: (dontAskAgain: boolean) => void
    title: string
    description: string
    confirmText?: string
    cancelText?: string
    variant?: "danger" | "warning" | "info"
    /** When provided, renders a "don't show again" checkbox whose state is passed to onConfirm. */
    dontAskAgainLabel?: string
}

export function ConfirmDialog({
    isOpen,
    onClose,
    onConfirm,
    title,
    description,
    confirmText = "Confirm",
    cancelText = "Cancel",
    variant = "danger",
    dontAskAgainLabel,
}: ConfirmDialogProps) {

    // Local "don't ask again" state, reset every time the dialog (re)opens so a prior tick never leaks
    // into the next prompt.
    const [dontAskAgain, setDontAskAgain] = React.useState(false)
    React.useEffect(() => {
        if (isOpen) setDontAskAgain(false)
    }, [isOpen])

    const titleId = React.useId()
    const descId = React.useId()

    const stylesByVariant: Record<NonNullable<ConfirmDialogProps["variant"]>, {
        bg: string
        icon: string
        button: ButtonProps["variant"]
        border: string
    }> = {
        danger: {
            bg: "bg-alert-surface",
            icon: "text-alert",
            button: "destructive",
            border: "border-alert-surface",
        },
        warning: {
            bg: "bg-warn-surface",
            icon: "text-warn",
            button: "default",
            border: "border-warn-surface",
        },
        info: {
            bg: "bg-accent-surface",
            icon: "text-accent",
            button: "accent",
            border: "border-accent-surface",
        },
    }
    const variantStyles = stylesByVariant[variant]

    return (
        <Overlay
            open={isOpen}
            onClose={onClose}
            hideHeader
            labelledBy={titleId}
            describedBy={descId}
            className="max-w-sm border border-line p-4 sm:p-6"
        >
            <div className="flex items-center gap-3">
                <div className={`size-10 rounded-xl flex items-center justify-center shrink-0 ${variantStyles.bg} ${variantStyles.border} border`}>
                    <AlertTriangle className={`h-6 w-6 ${variantStyles.icon}`} />
                </div>
                <h3 id={titleId} className="min-w-0 flex-1 text-title-sm font-bold leading-tight text-ink [overflow-wrap:anywhere]">{title}</h3>
                <button type="button" onClick={onClose} aria-label="Close"
                    className="flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors duration-fast hover:bg-paper-sunken hover:text-ink active:bg-line">
                    <X className="h-4 w-4" />
                </button>
            </div>

            <p id={descId} className="mt-4 text-body-sm leading-relaxed text-ink-muted [overflow-wrap:anywhere]">{description}</p>

            {dontAskAgainLabel && (
                <label className="mt-3 flex min-h-11 cursor-pointer select-none items-center gap-2.5 rounded-md transition-colors duration-fast hover:bg-paper-sunken">
                    <input
                        type="checkbox"
                        checked={dontAskAgain}
                        onChange={(e) => setDontAskAgain(e.target.checked)}
                        className="h-4 w-4 rounded border-line-strong text-ink cursor-pointer"
                    />
                    <span className="text-body-sm text-ink-muted">{dontAskAgainLabel}</span>
                </label>
            )}

            <div className={`flex flex-col gap-2 min-[380px]:flex-row ${dontAskAgainLabel ? "mt-3" : "mt-6"}`}>
                <Button variant="secondary" type="button" className="h-auto min-h-11 flex-1 whitespace-normal rounded-xl px-3 py-2" onClick={onClose}>
                    {cancelText}
                </Button>
                <Button
                    variant={variantStyles.button}
                    type="button"
                    className="h-auto min-h-11 flex-1 whitespace-normal rounded-xl px-3 py-2 font-bold"
                    onClick={() => {
                        onConfirm(dontAskAgain)
                        onClose()
                    }}
                >
                    {confirmText}
                </Button>
            </div>
        </Overlay>
    )
}
