import * as React from "react"
import { cn } from "@/lib/utils"

// Task and category grids only need the frame. Keep the optional sections out of their initial bundles.
const Card = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      // `rounded-lg`: the scale's radius for cards. `rounded-xl` is for dialogs, sheets and
      // large panels, and a task card drawn at 20px sat beside 16px category cards.
      "rounded-lg border bg-paper text-ink",
      className
    )}
    {...props}
  />
))
Card.displayName = "Card"

const CardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("p-7 pt-0", className)} {...props} />
))
CardContent.displayName = "CardContent"

export { Card, CardContent }
