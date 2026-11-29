'use client'

import { useState, useEffect, useRef, useCallback, useId } from 'react'
import { useModalFocus } from '@/lib/hooks/use-modal-focus'
import type { BusinessProfileInput } from '@/lib/validations/business'
import { useRouter } from 'next/navigation'
import { 
  Sparkles, 
  Check, 
  X, 
  ArrowRight, 
  ArrowLeft, 
  ShieldCheck, 
  Zap, 
  RotateCcw,
  PartyPopper
} from 'lucide-react'

type TourTarget = keyof BusinessProfileInput | 'bank_details' | 'save_profile'

interface TourStep {
  target: TourTarget
  title: string
  description: string
  placement: 'top' | 'bottom'
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    target: 'legal_name',
    title: 'Legal Name',
    description: 'Enter your registered business name as it appears on your GST or PAN records. This name appears on your invoices.',
    placement: 'bottom',
  },
  {
    target: 'gstin',
    title: 'GSTIN',
    description: 'Enter your 15-character GSTIN. Your PAN and registered state fill in automatically.',
    placement: 'bottom',
  },
  {
    target: 'registration_type',
    title: 'GST Registration Type',
    description: 'Choose Regular or Composition Scheme to match your GST registration.',
    placement: 'bottom',
  },
  {
    target: 'email',
    title: 'Business E-mail',
    description: 'Add a contact email for your business, if you have one.',
    placement: 'top',
  },
  {
    target: 'phone',
    title: 'Primary Phone',
    description: 'Enter a business contact number to save your profile. Customers can use this number to reach you.',
    placement: 'top',
  },
  {
    target: 'address_line1',
    title: 'Address Line 1',
    description: 'Enter the street address of your principal place of business.',
    placement: 'bottom',
  },
  {
    target: 'city',
    title: 'City',
    description: 'Enter the city or town in your registered business address.',
    placement: 'bottom',
  },
  {
    target: 'state_code',
    title: 'State',
    description: 'Check that the state filled from your GSTIN matches your registration.',
    placement: 'bottom',
  },
  {
    target: 'pincode',
    title: 'Pincode',
    description: 'Enter the six-digit PIN code for your registered business address.',
    placement: 'bottom',
  },
  {
    target: 'bank_details',
    title: 'Bank Details',
    description: 'Add bank details if you want customers to see where to pay on invoices. You can add them later.',
    placement: 'top',
  },
  {
    target: 'save_profile',
    title: 'Save Profile',
    description: 'Review your details, then select Save Profile in the Settings panel.',
    placement: 'top',
  },
]

const SPOTLIGHT_PADDING = 8
const CARD_MARGIN = 16
const CARD_GAP = 12
const SCROLL_SETTLE_MS = 90

function getCardPosition(rect: DOMRect | null, card: HTMLElement, placement: TourStep['placement']) {
  const { innerWidth, innerHeight } = window
  const { offsetWidth: width, offsetHeight: height } = card
  if (!rect) {
    return { left: (innerWidth - width) / 2, top: Math.max(CARD_MARGIN, (innerHeight - height) / 2) }
  }

  const top = rect.top - SPOTLIGHT_PADDING
  const bottom = rect.bottom + SPOTLIGHT_PADDING
  const above = top - CARD_MARGIN
  const below = innerHeight - CARD_MARGIN - bottom
  const preferredSpace = placement === 'top' ? above : below
  const placeAbove = preferredSpace >= height + CARD_GAP ? placement === 'top' : above > below
  const centerX = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2

  return {
    left: Math.max(CARD_MARGIN, Math.min(innerWidth - width - CARD_MARGIN, centerX - width / 2)),
    top: Math.max(
      CARD_MARGIN,
      Math.min(innerHeight - height - CARD_MARGIN, placeAbove ? top - height - CARD_GAP : bottom + CARD_GAP),
    ),
  }
}

function getTargetVisibility(element: HTMLElement) {
  const rect = element.getBoundingClientRect()
  const scroller = element.closest('[data-app-scroll-region]')?.getBoundingClientRect()
  const left = Math.max(0, scroller?.left ?? 0) + SPOTLIGHT_PADDING
  const top = Math.max(0, scroller?.top ?? 0) + SPOTLIGHT_PADDING
  const right = Math.min(window.innerWidth, scroller?.right ?? window.innerWidth) - SPOTLIGHT_PADDING
  const bottom = Math.min(window.innerHeight, scroller?.bottom ?? window.innerHeight) - SPOTLIGHT_PADDING

  // A wide or tall section can fill the available space even when its edges extend past it.
  const fits = (start: number, end: number, min: number, max: number) =>
    Math.min(end, max) - Math.max(start, min) >= Math.min(end - start, max - min) - 1

  return {
    horizontally: fits(rect.left, rect.right, left, right),
    vertically: fits(rect.top, rect.bottom, top, bottom),
  }
}

interface ProfileSpotlightTourProps {
  isOpen: boolean
  onClose: () => void
  showCelebration?: boolean
  onCelebrationDismiss?: () => void
}

export function ProfileSpotlightTour({
  isOpen,
  onClose,
  showCelebration = false,
  onCelebrationDismiss,
}: ProfileSpotlightTourProps) {
  const router = useRouter()
  // Step 0 is the welcome screen.
  const [stepIndex, setStepIndex] = useState(0)
  const currentStep = TOUR_STEPS[stepIndex - 1]
  const [targetRect, setTargetRect] = useState<{
    target: TourTarget
    top: number
    left: number
    width: number
    height: number
  } | null>(null)
  const [cardPosition, setCardPosition] = useState<{ top: number; left: number } | null>(null)
  const [redirectCount, setRedirectCount] = useState(2)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)
  const welcomeRef = useRef<HTMLDivElement | null>(null)
  const nextButtonRef = useRef<HTMLButtonElement | null>(null)
  const welcomeTitleId = useId()
  const isWelcomeOpen = isOpen && stepIndex === 0 && !showCelebration
  const isStepReady = isOpen && !!currentStep && cardPosition !== null && !showCelebration

  useModalFocus(welcomeRef, isWelcomeOpen)

  useEffect(() => {
    if (isStepReady) nextButtonRef.current?.focus({ preventScroll: true })
  }, [isStepReady])

  const closeTour = useCallback(() => {
    setStepIndex(0)
    setTargetRect(null)
    setCardPosition(null)
    onClose()
  }, [onClose])

  useEffect(() => {
    if (!isOpen || !currentStep || showCelebration) return
    const { target, placement } = currentStep
    const card = tooltipRef.current
    if (!card) return

    const element = document.querySelector<HTMLElement>(`[data-tour-target="${target}"]`)
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const measure = () => {
      if (!element) return
      const { top, left, width, height } = element.getBoundingClientRect()
      setTargetRect((previous) => {
        if (
          previous?.target === target &&
          Math.abs(previous.top - top) < 0.5 &&
          Math.abs(previous.left - left) < 0.5 &&
          Math.abs(previous.width - width) < 0.5 &&
          Math.abs(previous.height - height) < 0.5
        ) {
          return previous
        }
        return { target, top, left, width, height }
      })
    }

    const positionCard = () => {
      const next = getCardPosition(element?.getBoundingClientRect() ?? null, card, placement)
      setCardPosition((previous) =>
        previous?.top === next.top && previous.left === next.left ? previous : next,
      )
    }

    let settleTimer: ReturnType<typeof setTimeout> | undefined
    const positionAfterScroll = () => {
      clearTimeout(settleTimer)
      settleTimer = setTimeout(() => {
        settleTimer = undefined
        positionCard()
      }, SCROLL_SETTLE_MS)
    }

    const handleScroll = (event: Event) => {
      if (!element || (event.target instanceof Element && !event.target.contains(element))) return
      // Track the field during scrolling and position the card once the page settles.
      measure()
      if (motion.matches) positionCard()
      else positionAfterScroll()
    }

    const handleResize = () => {
      measure()
      if (settleTimer === undefined) positionCard()
    }

    document.addEventListener('scroll', handleScroll, { capture: true, passive: true })
    window.addEventListener('resize', handleResize)
    const frame = requestAnimationFrame(() => {
      if (element) {
        const { horizontally, vertically } = getTargetVisibility(element)
        if (!horizontally || !vertically) {
          element.scrollIntoView({
            behavior: motion.matches ? 'instant' : 'smooth',
            block: vertically ? 'nearest' : 'center',
            inline: 'nearest',
          })
          if (!motion.matches) positionAfterScroll()
        }
      }
      handleResize()
    })

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(handleResize)
    observer?.observe(card)
    if (element) {
      observer?.observe(element)
      // A validation message above the field can move it without changing its own size.
      const layout = element.closest('form') ?? element.parentElement
      if (layout) observer?.observe(layout)
    }
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(settleTimer)
      document.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', handleResize)
      observer?.disconnect()
    }
  }, [isOpen, currentStep, showCelebration])

  // Keep arrow keys available to the form controls.
  useEffect(() => {
    if (!isOpen && !showCelebration) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeTour()
        return
      }
      if (
        showCelebration || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
        (e.target instanceof HTMLElement && e.target.closest('input, select, textarea, [contenteditable]'))
      ) return

      if (e.key === 'ArrowRight' && stepIndex >= 1 && stepIndex < TOUR_STEPS.length) {
        e.preventDefault()
        setStepIndex((prev) => Math.min(TOUR_STEPS.length, prev + 1))
      } else if (e.key === 'ArrowLeft' && stepIndex > 1) {
        e.preventDefault()
        setStepIndex((prev) => Math.max(1, prev - 1))
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, showCelebration, stepIndex, closeTour])

  // Confetti Particle System for Celebration Modal
  useEffect(() => {
    if (!showCelebration) return

    const canvas = canvasRef.current
    if (!canvas) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    canvas.width = window.innerWidth
    canvas.height = window.innerHeight

    const particles: Array<{
      x: number
      y: number
      size: number
      color: string
      vx: number
      vy: number
      rotation: number
      vRot: number
    }> = []

    const colors = ['#10b981', '#059669', '#3b82f6', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6']
    const PARTICLE_COUNT = window.innerWidth < 640 ? 25 : 60

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height * 0.5 - 50,
        size: Math.random() * 8 + 4,
        color: colors[Math.floor(Math.random() * colors.length)],
        vx: (Math.random() - 0.5) * 4,
        vy: Math.random() * 3 + 2,
        rotation: Math.random() * 360,
        vRot: (Math.random() - 0.5) * 6,
      })
    }

    let animationFrameId: number

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      particles.forEach((p) => {
        p.x += p.vx
        p.y += p.vy
        p.rotation += p.vRot

        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate((p.rotation * Math.PI) / 180)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6)
        ctx.restore()

        if (p.y > canvas.height) {
          p.y = -10
          p.x = Math.random() * canvas.width
        }
      })
      animationFrameId = requestAnimationFrame(render)
    }

    render()

    return () => {
      cancelAnimationFrame(animationFrameId)
    }
  }, [showCelebration])

  // Countdown timer for automatic redirect during celebration
  useEffect(() => {
    if (!showCelebration) return

    let secondsLeft = 2

    const interval = setInterval(() => {
      secondsLeft -= 1
      if (secondsLeft <= 0) {
        clearInterval(interval)
        setRedirectCount(0)
        if (onCelebrationDismiss) onCelebrationDismiss()
        router.push('/dashboard')
        router.refresh()
      } else {
        setRedirectCount(secondsLeft)
      }
    }, 1000)

    return () => {
      clearInterval(interval)
      setRedirectCount(2)
    }
  }, [showCelebration, router, onCelebrationDismiss])

  // Handle Celebration Modal
  if (showCelebration) {
    return (
      <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4 animate-in fade-in duration-300">
        <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-0 h-full w-full" />
        <div data-viewport-dialog className="relative z-10 w-full max-w-lg rounded-2xl border border-emerald-200/80 bg-white p-7 sm:p-8 text-center shadow-2xl animate-in zoom-in-95 duration-300 overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600" />
          
          <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-full bg-emerald-100 border-2 border-emerald-300 text-emerald-800 shadow-sm">
            <PartyPopper className="size-8 animate-bounce" />
          </div>

          <h2 className="text-2xl font-black font-heading text-slate-900 mb-2">
            Business Profile Created!
          </h2>
          <p className="text-sm sm:text-base text-slate-600 font-medium mb-6">
            Congratulations! Your registered business details have been securely saved to the database. All workspace modules are now unlocked!
          </p>

          <div className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-left space-y-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-950">
              <Check className="size-4 text-emerald-700 stroke-[3]" />
              <span>Invoicing, GST Calculation &amp; PDF Printing Unlocked</span>
            </div>
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-950">
              <Check className="size-4 text-emerald-700 stroke-[3]" />
              <span>Customer &amp; Product Directories Active</span>
            </div>
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-950">
              <Check className="size-4 text-emerald-700 stroke-[3]" />
              <span>Financial Year sequence counter initiated</span>
            </div>
          </div>

          <div className="mb-5 text-xs text-slate-500 font-medium">
            Redirecting to Dashboard in {redirectCount} second{redirectCount === 1 ? '' : 's'}...
            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div 
                className="h-full bg-emerald-700 rounded-full transition-all duration-1000 ease-linear"
                style={{ width: `${(3 - redirectCount) * 33.3}%` }}
              />
            </div>
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                if (onCelebrationDismiss) onCelebrationDismiss()
                router.push('/dashboard')
                router.refresh()
              }}
              className="btn-shine-emerald w-full rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-sm py-2.5 px-4 shadow-sm hover:shadow transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <span>Go to Dashboard Now</span>
              <ArrowRight className="size-4" />
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!isOpen) return null

  // Step 0: Welcome Setup Modal
  if (stepIndex === 0) {
    return (
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
        <div ref={welcomeRef} data-viewport-dialog role="dialog" aria-modal="true" aria-labelledby={welcomeTitleId} className="relative w-full max-w-lg rounded-2xl border border-slate-200 bg-white px-4.5 pt-4.5 pb-4 sm:px-5.5 sm:pt-5 sm:pb-4.5 shadow-2xl overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600" />
          
          <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-800">
            <Sparkles className="size-3.5" />
            <span>2-Minute Guided Setup</span>
          </div>

          <h2 id={welcomeTitleId} className="text-xl sm:text-2xl font-black font-heading text-slate-900 mb-1 leading-snug">
            Welcome to Business Setup!
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 font-medium mb-3 leading-relaxed">
            Before issuing invoices and adding customers, let&apos;s configure your registered business details. This takes less than 2 minutes and unlocks the entire system.
          </p>

          <div className="mb-3.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 pt-2.5 pb-2.5 space-y-2">
            <div className="flex items-start gap-2.5">
              <div className="flex size-6.5 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800">
                <Zap className="size-3.5" />
              </div>
              <div>
                <p className="text-xs sm:text-sm font-bold text-slate-900">Auto-GSTIN Parsing</p>
                <p className="text-[11.5px] sm:text-xs text-slate-500 font-medium mt-0.5 leading-normal">
                  Enter your 15-digit GSTIN and we automatically extract your PAN and State code.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <div className="flex size-6.5 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800">
                <ShieldCheck className="size-3.5" />
              </div>
              <div>
                <p className="text-xs sm:text-sm font-bold text-slate-900">Permanent Database Truth</p>
                <p className="text-[11.5px] sm:text-xs text-slate-500 font-medium mt-0.5 leading-normal">
                  Once saved, all modules and your dashboard unlock permanently without recurring prompts.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <div className="flex size-6.5 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800">
                <RotateCcw className="size-3.5" />
              </div>
              <div>
                <p className="text-xs sm:text-sm font-bold text-slate-900">Flexible &amp; Self-Paced</p>
                <p className="text-[11.5px] sm:text-xs text-slate-500 font-medium mt-0.5 leading-normal">
                  Follow the {TOUR_STEPS.length} guided steps, or skip anytime to fill the form directly.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={closeTour}
              className="w-full sm:w-auto rounded-lg border border-slate-300 bg-slate-100 px-3.5 py-1.5 text-xs sm:text-sm font-bold text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
            >
              I&apos;ll do it myself (Skip)
            </button>
            <button
              type="button"
              onClick={() => setStepIndex(1)}
              className="btn-shine-emerald w-full sm:w-auto rounded-lg bg-emerald-800 hover:bg-emerald-900 px-4 py-1.5 text-xs sm:text-sm font-bold text-white shadow-sm hover:shadow transition-all cursor-pointer flex items-center justify-center gap-1.5"
            >
              <span>Start Guided Tour ({TOUR_STEPS.length} Steps)</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!currentStep) return null

  const cutout = targetRect?.target === currentStep.target
    ? {
        x: targetRect.left - SPOTLIGHT_PADDING,
        y: targetRect.top - SPOTLIGHT_PADDING,
        w: targetRect.width + SPOTLIGHT_PADDING * 2,
        h: targetRect.height + SPOTLIGHT_PADDING * 2,
      }
    : null

  return (
    <div className="fixed inset-0 z-[9998] overflow-hidden pointer-events-none">
      <svg className="fixed inset-0 size-full pointer-events-none">
        <defs>
          <mask id="spotlight-tour-mask">
            {/* White covers entire viewport */}
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {cutout && (
              <rect x={cutout.x} y={cutout.y} width={cutout.w} height={cutout.h} rx={12} ry={12} fill="black" />
            )}
          </mask>
        </defs>
        {/* Dark backdrop with cutout hole */}
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(15, 23, 42, 0.72)"
          mask="url(#spotlight-tour-mask)"
        />
      </svg>

      {cutout && (
        <div
          data-tour-spotlight
          aria-hidden="true"
          className="fixed rounded-xl border-2 border-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.25)] pointer-events-none"
          style={{ top: cutout.y, left: cutout.x, width: cutout.w, height: cutout.h }}
        />
      )}

      <div
        ref={tooltipRef}
        role="region"
        aria-label="Guided Tour"
        className="fixed z-50 pointer-events-auto max-h-[calc(100dvh-32px)] overflow-auto rounded-2xl border border-slate-200 bg-white px-4.5 py-3.5 text-slate-900 shadow-2xl motion-safe:transition-[top,left] motion-safe:duration-[240ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          top: cardPosition?.top,
          left: cardPosition?.left,
          visibility: cardPosition ? undefined : 'hidden',
          width: 430,
          maxWidth: 'calc(100vw - 32px)',
        }}
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-[#98734f]" />

        <div className="mb-1 flex items-center justify-between gap-2">
          <h3 aria-live="polite" aria-atomic="true" className="font-heading text-base font-bold leading-snug text-slate-900">
            {currentStep.title}
          </h3>
          <button
            type="button"
            onClick={closeTour}
            aria-label="Close Tour"
            className="-mr-1 shrink-0 rounded p-1 text-slate-500 transition-colors hover:text-slate-900 cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <p className="mb-3 text-sm leading-relaxed text-slate-600">
          {currentStep.description}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5">
          <span className="shrink-0 text-xs font-semibold tabular-nums text-emerald-800">
            Step {stepIndex} of {TOUR_STEPS.length}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={closeTour}
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-2 py-1 rounded transition-colors cursor-pointer"
            >
              Skip
            </button>
            <button
              type="button"
              disabled={stepIndex <= 1}
              onClick={() => setStepIndex((prev) => Math.max(1, prev - 1))}
              className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center gap-1"
            >
              <ArrowLeft className="size-3.5" />
              <span>Back</span>
            </button>
            <button
              ref={nextButtonRef}
              type="button"
              onClick={() => {
                if (stepIndex < TOUR_STEPS.length) {
                  setStepIndex((prev) => Math.min(TOUR_STEPS.length, prev + 1))
                } else {
                  closeTour()
                }
              }}
              className="btn-shine-emerald rounded-lg bg-emerald-800 hover:bg-emerald-900 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:shadow transition-all cursor-pointer flex items-center gap-1"
            >
              <span>{stepIndex === TOUR_STEPS.length ? 'Finish' : 'Next Step'}</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
