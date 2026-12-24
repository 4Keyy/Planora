import { cn } from "@/lib/utils"

const SKELETON_WIDTHS = ["w-3/4", "w-1/2", "w-2/3", "w-2/5"]

/** The shape of "Up next" while the first read is in flight. */
export function SkeletonRows() {
  return (
    <div aria-hidden="true" className="px-1 pt-3">
      <div className="skeleton mx-3 mb-3 h-3 w-16 rounded-sm" />
      {SKELETON_WIDTHS.map((width) => (
        <div key={width} className="flex items-center gap-3 px-3 py-2">
          <div className="skeleton h-8 w-8 flex-shrink-0 rounded-md" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className={cn("skeleton h-3 rounded-sm", width)} />
            <div className="skeleton h-2.5 w-1/4 rounded-sm" />
          </div>
        </div>
      ))}
    </div>
  )
}
