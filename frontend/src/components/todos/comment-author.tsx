import { BadgeCheck } from "lucide-react"
import type { TodoComment } from "@/types/todo"

export function isDot(c: TodoComment) {
  return c.agent?.id === "planora.dot" && c.agent.verified === true &&
    c.agent.requestedById === c.authorId && !c.isSystemComment && !c.isGenesisComment
}

export function CommentAuthor({ comment }: { comment: TodoComment }) {
  if (!isDot(comment)) return <>{comment.authorName}</>
  return (
    <span className="inline-flex max-w-full items-center gap-1 align-middle">
      Dot
      <BadgeCheck role="img" aria-label="Verified Planora agent" size={15}
        className="shrink-0 text-positive" />
      <span className="truncate font-medium" title={comment.authorName}>
        (<bdi>{comment.authorName}</bdi>)
      </span>
    </span>
  )
}
