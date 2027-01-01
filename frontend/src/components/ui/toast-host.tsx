"use client"

import dynamic from "next/dynamic"

// Mount with the layout so the live region is present before the first notice.
// Keep server rendering and let the browser load the animation code separately.
export const Toaster = dynamic(() => import("./toast").then(mod => mod.Toaster))
