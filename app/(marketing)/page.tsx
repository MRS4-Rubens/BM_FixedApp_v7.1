import type { Metadata } from 'next'
import { HeroSection } from '@/components/landing/hero-section'
import { LiveDashboard } from '@/components/landing/live-dashboard'
import { SecurityBand } from '@/components/landing/security-band'
import { FeaturesSection } from '@/components/landing/features-section'
import { CalculatorSection } from '@/components/landing/calculator-section'
import { HowItWorks } from '@/components/landing/how-it-works'
import { ComparisonTable } from '@/components/landing/comparison-table'
import { PricingSection } from '@/components/landing/pricing-section'
import { FaqSection } from '@/components/landing/faq-section'
import { AuthTriggerButton } from '@/components/auth/trigger-button'
import { ArrowRight, CheckCircle2 } from 'lucide-react'

export const metadata: Metadata = {
  alternates: {
    canonical: '/',
  },
}

// B7: the home page is the same for everyone, so it is served as a static page (no per-visit session lookup).
// The pricing buttons check "signed in?" only when clicked (PricingSection).
export default function MarketingHomePage() {
  return (
    <>
      {/* SVG Sprite Definition Block (only symbols referenced on /) */}
      <svg style={{ display: 'none' }} xmlns="http://www.w3.org/2000/svg">
        <symbol id="check-circle" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="11" fill="#10b981" />
          <path d="M7 12l3 3 7-7" stroke="white" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </symbol>
        <symbol id="invoice" viewBox="0 0 24 24">
          <path d="M4 2h16v20l-3-2-3 2-3-2-3 2V2z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          <line x1="8" y1="7" x2="16" y2="7" stroke="currentColor" strokeWidth="2" />
          <line x1="8" y1="11" x2="16" y2="11" stroke="currentColor" strokeWidth="2" />
          <line x1="8" y1="15" x2="12" y2="15" stroke="currentColor" strokeWidth="2" />
        </symbol>
        <symbol id="diamond" viewBox="0 0 24 24">
          <path d="M12 2l8 10-8 10L4 12l8-10z" fill="currentColor" />
        </symbol>
        <symbol id="bell" viewBox="0 0 24 24">
          <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 01-3.46 0" />
        </symbol>
        <symbol id="thumbs-up" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 9V5a3 3 0 00-3-3l-4 9v11h11.28a2 2 0 002-1.7l1.38-9a2 2 0 00-2-2.3H16zM7 22H4a2 2 0 01-2-2v-7a2 2 0 012-2h3" />
        </symbol>
      </svg>

      {/* Landing Page Content Sections */}
      <HeroSection />
      <LiveDashboard />
      <SecurityBand />
      <FeaturesSection />
      <CalculatorSection />
      <HowItWorks />
      <ComparisonTable />
      <PricingSection />
      <FaqSection />

      <section aria-labelledby="signup-heading" className="px-5 pb-8 pt-3 sm:px-8 sm:pb-10 sm:pt-4">
        <div className="mx-auto max-w-6xl rounded-3xl border border-emerald-400/15 bg-[radial-gradient(ellipse_at_top_left,#244038_0%,transparent_68%),linear-gradient(135deg,#202624,#151817)] px-4 py-6 text-center text-white shadow-[0_18px_40px_-25px_#15231c65] sm:px-8 sm:py-8">
          <div className="mx-auto max-w-3xl">
            <h2 id="signup-heading" className="text-balance text-3xl font-bold leading-tight tracking-tight sm:text-4xl">
              Start invoicing with <span className="whitespace-nowrap text-emerald-200">Invoice BizFolio</span>
            </h2>

            <p className="mx-auto mt-2 max-w-2xl text-pretty text-base leading-relaxed text-slate-200 sm:text-xl">
              Create GST invoices, share them with customers, and keep your sales records ready for reporting.
            </p>

            <AuthTriggerButton
              mode="signup"
              className="group mt-4 inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-lg font-semibold text-indigo-950 shadow-sm transition-colors hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-200 sm:w-auto"
            >
              Create a free account
              <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-indigo-700 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
            </AuthTriggerButton>

            <ul className="mt-3.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-sm font-medium text-slate-200">
              {['Free forever plan', 'No credit card', 'GSTIN format validation'].map(benefit => (
                <li key={benefit} className="inline-flex items-center gap-1.5">
                  <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-emerald-300" />
                  {benefit}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </>
  )
}
