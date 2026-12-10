import { InvoiceTemplate1 } from './templates/template-1';
import { InvoiceTemplate2 } from './templates/template-2';
import { InvoiceTemplate3 } from './templates/template-3';
import { InvoiceTemplate4 } from './templates/template-4';
import { buildInvoiceTemplateProps, type InvoicePrintViewProps } from './invoice-print-props';

export type { InvoicePrintViewProps };

export function InvoicePrintView(props: InvoicePrintViewProps) {
  const { templateId, templateProps } = buildInvoiceTemplateProps(props);

  switch (templateId) {
    case 'template_2':
      return <InvoiceTemplate2 {...templateProps} />;
    case 'template_3':
      return <InvoiceTemplate3 {...templateProps} />;
    case 'template_4':
      return <InvoiceTemplate4 {...templateProps} />;
    case 'template_1':
    default:
      return <InvoiceTemplate1 {...templateProps} />;
  }
}
