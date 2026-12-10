import type { ReactNode } from 'react'
import './marketing.css'
import { SiteFooter } from '@/components/site-footer'
import { AuthModalProvider } from '@/components/auth/auth-modal-context'
import { MarketingShellClient } from '@/components/landing/marketing-shell-client'

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <AuthModalProvider>
      <MarketingShellClient footer={<SiteFooter />}>{children}</MarketingShellClient>
    </AuthModalProvider>
  )
}
