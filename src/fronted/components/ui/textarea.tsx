import * as React from "react"

import { cn } from "@/fronted/lib/utils"
import { fieldSurface } from "./controlStyles"

/** 多行输入沿用标准输入框外观，允许页面指定高度。 */
const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        fieldSurface,
        "flex ui-body placeholder:text-muted-foreground min-h-20 py-2 scrollbar-thin",
        className
      )}
      ref={ref}
      {...props}
    />
  )
})
Textarea.displayName = "Textarea"

export { Textarea }
