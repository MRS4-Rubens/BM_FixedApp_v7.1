'use client';

import dynamic from 'next/dynamic';
import type { InvoiceTemplateProps } from './templates/template-1';
import { buildInvoiceTemplateProps, type InvoicePrintViewProps } from './invoice-print-props';

const Template1 = dynamic<InvoiceTemplateProps>(
  () => import('./templates/template-1').then((m) => m.InvoiceTemplate1),
);
const Template2 = dynamic<InvoiceTemplateProps>(
  () => import('./templates/template-2').then((m) => m.InvoiceTemplate2),
);
const Template3 = dynamic<InvoiceTemplateProps>(
  () => import('./templates/template-3').then((m) => m.InvoiceTemplate3),
);
const Template4 = dynamic<InvoiceTemplateProps>(
  () => import('./templates/template-4').then((m) => m.InvoiceTemplate4),
);

export function InvoicePrintViewClient(props: InvoicePrintViewProps) {
  const { templateId, templateProps } = buildInvoiceTemplateProps(props);

  switch (templateId) {
    case 'template_2':
      return <Template2 {...templateProps} />;
    case 'template_3':
      return <Template3 {...templateProps} />;
    case 'template_4':
      return <Template4 {...templateProps} />;
    case 'template_1':
    default:
      return <Template1 {...templateProps} />;
  }
}
