import * as React from "react"

import { cn } from "@/fronted/lib/utils"
import { fieldSurface } from "./controlStyles"

/** 单行输入保留文件选择及调用方传入的原生属性。 */
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          fieldSurface,
          "flex ui-body placeholder:text-muted-foreground h-9 py-1.5 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
