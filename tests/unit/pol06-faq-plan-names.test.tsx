import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FaqSection } from '@/components/landing/faq-section';
import { PLAN_CATALOG } from '@/lib/subscriptions/plan-catalog';

describe('FAQ plan names match the pricing catalog', () => {
  it.each(['Can I export data for my CA?', 'Is WhatsApp sharing free?'])(
    'shows both paid plans and the trial for "%s"',
    question => {
      const markup = renderToStaticMarkup(<FaqSection />);
      const entry = markup.match(/<details\b[\s\S]*?<\/details>/g)?.find(section => section.includes(question));
      expect(entry).toBeDefined();
      expect(entry).toContain(PLAN_CATALOG.essentials.name);
      expect(entry).toContain(PLAN_CATALOG.professional.name);
      expect(entry).toContain('during the free trial');
    },
  );
});
