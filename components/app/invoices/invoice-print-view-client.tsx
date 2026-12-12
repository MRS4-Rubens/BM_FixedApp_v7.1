'use client';

import { useEffect, type ComponentType } from 'react';
import dynamic from 'next/dynamic';
import type { InvoiceTemplateProps } from './templates/template-1';
import { buildInvoiceTemplateProps, type InvoicePrintViewProps } from './invoice-print-props';
import { InvoiceBrandLayout } from './templates/brand-layout';

type PrintReadyProps = { onReady?: () => void };

function withPrintReadiness(Template: ComponentType<InvoiceTemplateProps>) {
  return function ReadyTemplate({ onReady, ...props }: InvoiceTemplateProps & PrintReadyProps) {
    useEffect(() => { onReady?.(); }, [onReady]);
    return (
      <InvoiceBrandLayout>
        <Template {...props} />
      </InvoiceBrandLayout>
    );
  };
}

const Template1 = dynamic(
  () => import('./templates/template-1').then((m) => withPrintReadiness(m.InvoiceTemplate1)),
);
const Template2 = dynamic(
  () => import('./templates/template-2').then((m) => withPrintReadiness(m.InvoiceTemplate2)),
);
const Template3 = dynamic(
  () => import('./templates/template-3').then((m) => withPrintReadiness(m.InvoiceTemplate3)),
);
const Template4 = dynamic(
  () => import('./templates/template-4').then((m) => withPrintReadiness(m.InvoiceTemplate4)),
);

export function InvoicePrintViewClient({ onReady, ...props }: InvoicePrintViewProps & PrintReadyProps) {
  const { templateId, templateProps } = buildInvoiceTemplateProps(props);

  switch (templateId) {
    case 'template_2':
      return <Template2 {...templateProps} onReady={onReady} />;
    case 'template_3':
      return <Template3 {...templateProps} onReady={onReady} />;
    case 'template_4':
      return <Template4 {...templateProps} onReady={onReady} />;
    case 'template_1':
    default:
      return <Template1 {...templateProps} onReady={onReady} />;
  }
}
