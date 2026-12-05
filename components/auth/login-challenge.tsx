'use client'

import { useEffect, useRef, useState } from 'react'
import Script from 'next/script'
import type { AuthActionState } from '@/lib/validations/auth'

type Turnstile = {
  render(container: HTMLElement, options: {
    sitekey: string
    action: 'login'
    appearance: 'interaction-only'
    size: 'flexible'
    'response-field': false
    callback: (token: string) => void
    'expired-callback': () => void
    'error-callback': () => void
  }): string
  remove(widgetId: string): void
}

export function LoginChallenge({ siteKey, attempt }: { siteKey: string; attempt: AuthActionState | null }) {
  const container = useRef<HTMLDivElement>(null)
  const tokenInput = useRef<HTMLInputElement>(null)
  const [ready, setReady] = useState(false)
  const [scriptFailed, setScriptFailed] = useState(false)
  const [widgetFailed, setWidgetFailed] = useState(false)

  useEffect(() => {
    const turnstile = (window as Window & { turnstile?: Turnstile }).turnstile
    const target = container.current
    const input = tokenInput.current
    if (!ready || !turnstile || !target || !input) return

    let active = true
    const widgetId = turnstile.render(target, {
      sitekey: siteKey,
      action: 'login',
      appearance: 'interaction-only',
      size: 'flexible',
      'response-field': false,
      callback: (token) => {
        if (!active) return
        input.value = token
        setWidgetFailed(false)
      },
      'expired-callback': () => {
        if (active) input.value = ''
      },
      'error-callback': () => {
        if (!active) return
        input.value = ''
        setWidgetFailed(true)
      },
    })

    return () => {
      active = false
      input.value = ''
      turnstile.remove(widgetId)
    }
  }, [ready, siteKey, attempt])

  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        onReady={() => setReady(true)}
        onError={() => setScriptFailed(true)}
      />
      <div ref={container} aria-label="Sign-in security check" />
      <input ref={tokenInput} name="loginChallengeToken" type="hidden" />
      {(scriptFailed || widgetFailed) && (
        <p role="status" className="text-sm text-rose-700">
          The sign-in security check could not load. Refresh the page to try again.
        </p>
      )}
    </>
  )
}
