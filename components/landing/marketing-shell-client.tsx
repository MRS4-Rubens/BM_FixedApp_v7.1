'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { SiteHeader } from '@/components/site-header'
import { useAuthModal } from '@/components/auth/auth-modal-context'
import { AuthTriggerButton } from '@/components/auth/trigger-button'

const LazyAuthenticationModal = dynamic(
  () => import('@/components/auth/auth-modal').then((m) => m.AuthenticationModal),
  { ssr: false },
)

interface MarketingShellClientProps {
  readonly children: ReactNode
  readonly footer: ReactNode
}

export function MarketingShellClient({ children, footer }: MarketingShellClientProps) {
  const { isOpen } = useAuthModal()
  const [hasOpened, setHasOpened] = useState(false)
  if (isOpen && !hasOpened) setHasOpened(true)
  const [scrolled, setScrolled] = useState(false)
  const [showStickyCta, setShowStickyCta] = useState(false)
  const topSentinelRef = useRef<HTMLDivElement>(null)
  const ctaSentinelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const observers: IntersectionObserver[] = []

    if (topSentinelRef.current) {
      const obs = new IntersectionObserver(
        ([entry]) => setScrolled(!entry.isIntersecting),
        { threshold: 0 },
      )
      obs.observe(topSentinelRef.current)
      observers.push(obs)
    }

    if (ctaSentinelRef.current) {
      const obs = new IntersectionObserver(
        ([entry]) => setShowStickyCta(!entry.isIntersecting),
        { threshold: 0 },
      )
      obs.observe(ctaSentinelRef.current)
      observers.push(obs)
    }

    return () => {
      for (const obs of observers) obs.disconnect()
    }
  }, [])

  return (
    <div className="relative flex min-h-screen flex-col">
      {/* Zero-scroll-listener sentinels at 20px and 600px from top */}
      <div ref={topSentinelRef} aria-hidden="true" className="pointer-events-none absolute top-0 left-0 h-5 w-px" />
      <div ref={ctaSentinelRef} aria-hidden="true" className="pointer-events-none absolute top-0 left-0 h-[600px] w-px" />

      <SiteHeader scrolled={scrolled} />
      <div className="flex-1">{children}</div>
      {footer}

      {/* STICKY MOBILE CTA */}
      <div
        className={`fixed bottom-0 inset-x-0 md:hidden flex justify-center bg-[#fcfaf6f2] backdrop-blur-md max-md:backdrop-blur-none border-t border-stone-200/40 p-4 transition-transform duration-500 z-40 ${
          showStickyCta ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <AuthTriggerButton
          mode="signup"
          className="block w-fit max-w-full min-h-11 px-4 py-2.5 text-center bg-indigo-700 hover:bg-indigo-800 text-white font-bold rounded-full shadow-sm transition-colors text-lg cursor-pointer"
        >
          Start free — no card needed →
        </AuthTriggerButton>
      </div>

      {/* Defer loading until first open, then preserve focus restoration and form state on close. */}
      {hasOpened && <LazyAuthenticationModal />}
    </div>
  )
}
