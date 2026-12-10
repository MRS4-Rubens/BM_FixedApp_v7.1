// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { LiveDashboard } from '@/components/landing/live-dashboard'

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}))

let dispose: (() => Promise<void>) | undefined

afterEach(async () => {
  try {
    await dispose?.()
  } finally {
    dispose = undefined
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

async function mountDashboard({ reducedMotion = false, hidden = false } = {}) {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
  vi.spyOn(Math, 'random').mockReturnValue(0)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const intervals = vi.spyOn(globalThis, 'setInterval')
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible')
  const motion = new EventTarget()
  const query = Object.assign(motion, { matches: reducedMotion })
  vi.stubGlobal('matchMedia', () => query)

  let onIntersection: IntersectionObserverCallback
  class Observer {
    constructor(callback: IntersectionObserverCallback) { onIntersection = callback }
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', Observer)

  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  dispose = async () => {
    await act(async () => root.unmount())
    host.remove()
  }
  await act(async () => root.render(<LiveDashboard />))
  await act(async () => onIntersection([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver))

  return {
    host,
    intervals,
    status: () => host.querySelector('[role="status"]')?.textContent,
    chart: () => host.querySelector('polyline')?.getAttribute('points'),
    button: (label: string) => [...host.querySelectorAll('button')].find(button => button.textContent === label)!,
    advance: (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) }),
    setVisible: () => act(async () => {
      visibility.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
    }),
    allowMotion: () => act(async () => {
      query.matches = false
      motion.dispatchEvent(new Event('change'))
    }),
  }
}

it('keeps the existing activity schedule when the user refreshes the demo', async () => {
  const demo = await mountDashboard()
  expect(demo.intervals).toHaveBeenCalledTimes(1)
  await demo.advance(5000)
  expect(demo.host.textContent).not.toContain('₹18,500')
  await act(async () => demo.button('Refresh').click())
  await demo.advance(2500)
  expect(demo.host.textContent).toContain('₹18,500')
  expect(demo.intervals).toHaveBeenCalledTimes(1)
})

it('reports a motion preference pause, allows manual refresh, and supports manual pause and resume', async () => {
  const demo = await mountDashboard({ reducedMotion: true })
  expect(demo.status()).toBe('Paused (reduced motion)')
  expect(demo.button('Resume').disabled).toBe(true)
  expect(demo.intervals).not.toHaveBeenCalled()
  const initialChart = demo.chart()
  await act(async () => demo.button('Refresh').click())
  expect(demo.chart()).not.toBe(initialChart)

  await demo.allowMotion()
  expect(demo.status()).toBe('Live')
  await act(async () => demo.button('Pause').click())
  expect(demo.status()).toBe('Paused')
  const pausedChart = demo.chart()
  await demo.advance(5000)
  expect(demo.chart()).toBe(pausedChart)
  await act(async () => demo.button('Resume').click())
  await demo.advance(2500)
  expect(demo.chart()).not.toBe(pausedChart)
})

it('starts the scheduler only when an initially hidden document becomes visible', async () => {
  const demo = await mountDashboard({ hidden: true })
  expect(demo.intervals).not.toHaveBeenCalled()
  const initialChart = demo.chart()
  await demo.advance(5000)
  expect(demo.chart()).toBe(initialChart)
  await demo.setVisible()
  expect(demo.intervals).toHaveBeenCalledTimes(1)
  await demo.advance(2500)
  expect(demo.chart()).not.toBe(initialChart)
})
