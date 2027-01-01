"use client"

import { CommentAuthor, isDot } from "./comment-author"
import { useEffect, useRef, useState } from "react"
import { Pencil, Trash2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Avatar } from "@/components/ui/avatar"
import { addComment, updateComment, deleteComment } from "@/lib/api"
import { getApiErrorMessage } from "@/lib/api"
import { useCommentPages } from "@/hooks/use-comment-pages"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/datetime"
import { COMMENT_MAX, TASK_DESCRIPTION_MAX } from "@/lib/limits"

function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diff / 60_000)
  if (m < 1) return "just now"
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return formatDate(iso)
}

interface TaskCommentsProps {
  todoId: string
  isOwner: boolean
  canComment: boolean
  refreshKey?: number
}

export function TaskComments(props: TaskCommentsProps) {
  return <CommentThread key={props.todoId} {...props} />
}

function CommentThread({ todoId, isOwner, canComment, refreshKey }: TaskCommentsProps) {
  const { items: comments, totalCount, setTimeline, addPosted, remove, loading, initialReadFailed, pending, hasMore, reload, loadMore } =
    useCommentPages(todoId)
  const [submitting, setSubmitting] = useState(false)
  const [newContent, setNewContent] = useState("")
  const [draft, setDraft] = useState<{ id: string; content: string } | null>(null)
  const editingId = draft?.id
  const editContent = draft?.content ?? ""
  const [error, setError] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void reload()
  }, [reload, refreshKey])

  useEffect(() => {
    if (!loading) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" })
    }
  }, [loading, comments.length])

  const genesis = comments.find((c) => c.isGenesisComment)
  const stream = comments.filter((c) => !c.isGenesisComment)

  const handleSubmit = async () => {
    const content = newContent.trim()
    if (!content || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const comment = await addComment(todoId, content)
      addPosted(comment)
      setNewContent("")
    } catch (e) {
      setError(getApiErrorMessage(e))
    } finally {
      setSubmitting(false)
    }
  }

  const handleEditSave = async (id: string) => {
    const content = editContent.trim()
    if (!content || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const updated = await updateComment(todoId, id, content)
      setTimeline(prev => ({ ...prev, items: prev.items.map(c => c.id === id ? updated : c) }))
      // An earlier save must not close a newer edit, even on the same row.
      setDraft(current => current === draft ? null : current)
    } catch (e) {
      setError(getApiErrorMessage(e))
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    setError(null)
    try {
      await deleteComment(todoId, id)
      remove(id)
    } catch (e) {
      setError(getApiErrorMessage(e))
    }
  }

  const streamCount = totalCount - (genesis ? 1 : 0)

  return (
    <div className="flex flex-col gap-3 pt-1">

      {/* ── Genesis Card (pinned description) ──────────────────────────── */}
      {loading ? null : genesis ? (
        <div className="rounded-lg border border-line bg-paper-sunken p-4">
          {/* Header */}
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              {/* Author avatar — falls back to initials if no photo */}
              <Avatar
                src={genesis.authorAvatarUrl}
                firstName={genesis.authorName}
                size={28}
                className="rounded-md flex-shrink-0"
              />
              <div>
                <p className="text-caption font-semibold uppercase leading-none tracking-wider text-ink-muted">
                  Description
                </p>
                {genesis.authorName && (
                  <p className="text-caption text-accent font-medium mt-0.5 leading-none">
                    by {genesis.authorName}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {genesis.isEdited && (
                <span className="text-caption text-ink-muted italic">edited</span>
              )}
              <span className="text-caption text-ink-muted">{formatRelative(genesis.createdAt)}</span>
              {isOwner && editingId !== genesis.id && (
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setDraft({ id: genesis.id, content: genesis.content })}
                    className="touch-target text-ink-subtle hover:text-accent transition-colors p-0.5 rounded"
                    aria-label="Edit description"
                    title="Edit description"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    onClick={() => handleDelete(genesis.id)}
                    className="touch-target text-ink-subtle hover:text-alert transition-colors p-0.5 rounded"
                    aria-label="Delete description"
                    title="Delete description"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Body */}
          {editingId === genesis.id ? (
            <div className="flex flex-col gap-2">
              <Textarea
                value={editContent}
                onChange={(e) => setDraft({ id: genesis.id, content: e.target.value })}
                className="text-body-sm min-h-[80px] resize-none bg-paper/70 border-line-strong rounded-lg leading-relaxed"
                maxLength={TASK_DESCRIPTION_MAX}
                // eslint-disable-next-line jsx-a11y/no-autofocus -- the edit box replaces the text the person chose to edit, and focus follows it
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleEditSave(genesis.id)
                  if (e.key === "Escape") setDraft(null)
                }}
              />
              <div className="flex items-center justify-between gap-2">
                <span className={cn(
                  "text-caption",
                  editContent.length > TASK_DESCRIPTION_MAX * 0.85 ? "text-warn" : "text-ink-subtle"
                )}>
                  {editContent.length}/{TASK_DESCRIPTION_MAX}
                </span>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    onClick={() => handleEditSave(genesis.id)}
                    disabled={submitting}
                  >
                    Save
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDraft(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-body-sm text-ink-muted whitespace-pre-wrap break-words leading-relaxed">
              {genesis.content}
            </p>
          )}
        </div>
      ) : null}

      {/* ── Discussion Stream ───────────────────────────────────────────── */}
      <div className="flex items-center justify-between">
        <p className="text-caption font-semibold uppercase tracking-wider text-ink-muted">
          Task {streamCount > 0 && `· ${streamCount}`}
        </p>
      </div>

      {loading ? (
        <p className="text-caption text-ink-muted">Loading…</p>
      ) : (
        <div className="flex flex-col gap-2 max-h-64 overflow-y-auto pr-1">
          {initialReadFailed && (
            <div className="flex items-center gap-2 text-caption">
              <span role="status">Couldn’t load messages.</span>
              <button type="button" disabled={pending} className="text-accent hover:underline" onClick={() => void reload()}>
                Retry
              </button>
            </div>
          )}
          {!initialReadFailed && stream.length === 0 && (
            <p className="text-caption text-ink-muted italic">No messages yet.</p>
          )}

          {stream.map((c) => {
            if (c.isSystemComment) {
              return (
                <div key={c.id} className="flex flex-col items-center gap-0.5 py-1">
                  <div className="flex items-center gap-2 w-full">
                    <div className="flex-1 h-px bg-gray-100" />
                    <span className="text-caption text-ink-muted text-center px-2 shrink-0">{c.content}</span>
                    <div className="flex-1 h-px bg-gray-100" />
                  </div>
                  <span className="text-caption text-ink-muted">{formatRelative(c.createdAt)}</span>
                </div>
              )
            }

            return (
              <div key={c.id} className="group flex gap-2 rounded-lg bg-gray-50 px-3 py-2.5">
                {/* Avatar column */}
                <div className="flex-shrink-0 pt-0.5">
                  <Avatar
                    src={isDot(c) ? null : c.authorAvatarUrl}
                    firstName={isDot(c) ? "Dot" : c.authorName}
                    size={22}
                    className="rounded-full"
                  />
                </div>

                {/* Content column */}
                <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 text-caption font-semibold text-gray-800"><CommentAuthor comment={c} /></span>
                  <span className="text-caption text-ink-muted shrink-0">
                    {formatRelative(c.createdAt)}
                    {c.isEdited && " · edited"}
                  </span>
                </div>

                {editingId === c.id ? (
                  <div className="flex flex-col gap-1 mt-1">
                    <Textarea
                      value={editContent}
                      onChange={(e) => setDraft({ id: c.id, content: e.target.value })}
                      className="text-caption min-h-[60px] resize-none"
                      maxLength={COMMENT_MAX}
                      // eslint-disable-next-line jsx-a11y/no-autofocus -- the edit box replaces the text the person chose to edit, and focus follows it
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleEditSave(c.id)
                        if (e.key === "Escape") setDraft(null)
                      }}
                    />
                    <div className="flex gap-1.5">
                      <Button size="sm" onClick={() => handleEditSave(c.id)} disabled={submitting}>
                        Save
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-caption text-gray-700 whitespace-pre-wrap break-words leading-relaxed">{c.content}</p>
                )}

                {(c.isOwn || isOwner) && editingId !== c.id && (
                  <div className="flex gap-1 mt-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                    {c.isOwn && !isDot(c) && (
                      <button
                        onClick={() => setDraft({ id: c.id, content: c.content })}
                        className="text-caption text-ink-muted hover:text-ink flex items-center gap-0.5"
                      >
                        <Pencil className="h-2.5 w-2.5" /> Edit
                      </button>
                    )}
                    <button
                      onClick={() => handleDelete(c.id)}
                      className="text-caption text-ink-muted hover:text-alert flex items-center gap-0.5"
                    >
                      <Trash2 className="h-2.5 w-2.5" /> Delete
                    </button>
                  </div>
                )}
                </div>{/* end content column */}
              </div>
            )
          })}

          {!initialReadFailed && hasMore && (
            <button
              type="button"
              onClick={loadMore}
              disabled={pending}
              className="text-caption text-accent hover:underline self-start"
            >
              Load more messages
            </button>
          )}
          <div ref={bottomRef} />
        </div>
      )}

      {error && <p className="text-caption text-alert">{error}</p>}

      {canComment && (
        <div className="flex flex-col gap-1">
          <Textarea
            placeholder="Add a message… (Ctrl+Enter to send)"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            className="text-caption min-h-[56px] resize-none"
            maxLength={COMMENT_MAX}
            disabled={submitting}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleSubmit()
            }}
          />
          <div className="flex items-center justify-between">
            <span className={cn("text-caption", newContent.length > COMMENT_MAX * 0.8 ? "text-warn" : "text-ink-subtle")}>
              {newContent.length}/{COMMENT_MAX}
            </span>
            <Button
              size="sm"
              className="h-7 text-caption"
              onClick={handleSubmit}
              disabled={submitting || !newContent.trim()}
            >
              <Send className="mr-1.5 h-3 w-3" />
              {submitting ? "Sending…" : "Send"}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
