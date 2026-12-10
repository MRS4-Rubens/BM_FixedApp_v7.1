'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Start the existing entrance animation when the server-rendered steps enter view. */
export function HowItWorksList({ children }: { children: ReactNode }) {
  const listRef = useRef<HTMLOListElement>(null)
  const [pulse, setPulse] = useState(false)

  useEffect(() => {
    const list = listRef.current
    if (!list || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      setPulse(true)
    }, { threshold: 0.25 })
    observer.observe(list)
    return () => observer.disconnect()
  }, [])

  return (
    <ol ref={listRef} role="list" data-pulse={pulse ? '' : undefined}
      className="group/how-steps grid gap-5 sm:grid-cols-2 sm:gap-7 lg:grid-cols-4 lg:gap-5">
      {children}
    </ol>
  )
}
