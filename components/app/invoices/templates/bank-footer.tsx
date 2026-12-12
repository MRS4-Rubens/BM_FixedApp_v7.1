import { amountInWordsFromPaise } from '@/lib/pdf/number-to-words';
import type { InvoiceTemplateProps } from './template-1';

type BankFooterInvoice = Pick<InvoiceTemplateProps['invoice'],
  'bank_name' | 'bank_account_number' | 'bank_ifsc' | 'grand_total_paise'>;

export function BankFooter({ invoice }: { invoice: BankFooterInvoice }) {
  const { bank_name: bank, bank_account_number: account, bank_ifsc: ifsc } = invoice;

  return (
    <div className="text-[12px] font-bold leading-[1.38]">
      <p data-bank-heading className="mb-[3px] w-fit border-b border-current pb-px text-[13px] font-black">
        BANK DETAILS:
      </p>
      {bank && <p className="[overflow-wrap:anywhere]">Bank Name: <strong className="text-slate-950">{bank}</strong></p>}
      {(account || ifsc) && (
        <div data-bank-identifiers className="mt-0.5 flex flex-wrap items-baseline gap-x-4 gap-y-0.5 overflow-hidden text-[11px]">
          {account && <p className="max-w-full [overflow-wrap:anywhere]">Account No: <strong className="font-mono text-slate-950">{account}</strong></p>}
          {ifsc && (
            <p className={account
              ? 'relative max-w-full [overflow-wrap:anywhere] before:absolute before:inset-y-0 before:-left-2 before:w-px before:bg-slate-500 before:content-[\'\']'
              : 'max-w-full [overflow-wrap:anywhere]'}>
              IFSC Code: <strong className="font-mono text-slate-950">{ifsc.toUpperCase()}</strong>
            </p>
          )}
        </div>
      )}
      {!bank && !account && !ifsc && <p className="font-normal text-slate-600 italic">Bank details not configured</p>}
      <p className="mt-1 border-t border-slate-400 pt-1 text-[11.5px] leading-[1.35]">
        Amount in Words: <em className="text-slate-950">{amountInWordsFromPaise(invoice.grand_total_paise)}.</em>
      </p>
    </div>
  );
}
