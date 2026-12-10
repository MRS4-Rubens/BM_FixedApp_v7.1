import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import AdminLoading from '@/app/(admin)/admin/loading';
import SettingsLoading from '@/app/(app)/settings/loading';
import CheckoutLoading from '@/app/(app)/checkout/loading';
import CreditNotesLoading from '@/app/(app)/credit-notes/loading';
import CreditNoteDetailLoading from '@/app/(app)/credit-notes/[id]/loading';

const PROJECT_ROOT = process.cwd();

interface LinkCheck {
  hrefText: string;
  hasPrefetchFalse: boolean;
}

function inspectLinks(relPath: string): LinkCheck[] {
  const fullPath = path.resolve(PROJECT_ROOT, relPath);
  const content = fs.readFileSync(fullPath, 'utf-8');
  const sf = ts.createSourceFile(fullPath, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const results: LinkCheck[] = [];

  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (ts.isIdentifier(node.tagName) && node.tagName.text === 'Link') {
        let hrefText = '';
        let hasPrefetchFalse = false;
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name)) continue;
          if (attr.name.text === 'href' && attr.initializer) {
            hrefText = attr.initializer.getText(sf);
          }
          if (
            attr.name.text === 'prefetch' &&
            attr.initializer &&
            ts.isJsxExpression(attr.initializer) &&
            attr.initializer.expression?.kind === ts.SyntaxKind.FalseKeyword
          ) {
            hasPrefetchFalse = true;
          }
        }
        results.push({ hrefText, hasPrefetchFalse });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return results;
}

describe('SPA-M1: route loading skeletons & list row prefetch={false}', () => {
  it.each([
    { name: 'admin', Component: AdminLoading, label: 'Loading admin console' },
    { name: 'settings', Component: SettingsLoading, label: 'Loading settings' },
    { name: 'checkout', Component: CheckoutLoading, label: 'Loading checkout' },
    { name: 'credit-notes', Component: CreditNotesLoading, label: 'Loading credit notes' },
    { name: 'credit-notes/[id]', Component: CreditNoteDetailLoading, label: 'Loading credit note' },
  ])('renders accessible loading skeleton for $name', ({ Component, label }) => {
    const html = renderToStaticMarkup(<Component />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain(label);
  });

  it.each([
    { file: 'app/(app)/invoices/client.tsx', minRowLinks: 10 },
    { file: 'components/app/credit-notes/credit-notes-list.tsx', minRowLinks: 6 },
    { file: 'components/app/customers/customers-client.tsx', minRowLinks: 1 },
    { file: 'components/app/products/products-client.tsx', minRowLinks: 1 },
  ])('sets prefetch={false} on all dynamic row <Link>s in $file', ({ file, minRowLinks }) => {
    const links = inspectLinks(file);
    const dynamicRowLinks = links.filter((l) => l.hrefText.includes('${'));
    const createCtaLinks = links.filter((l) => /\/new['"]/.test(l.hrefText));

    expect(dynamicRowLinks.length).toBeGreaterThanOrEqual(minRowLinks);
    for (const link of dynamicRowLinks) {
      expect(link.hasPrefetchFalse, `Expected prefetch={false} on ${link.hrefText} in ${file}`).toBe(true);
    }
    for (const cta of createCtaLinks) {
      expect(cta.hasPrefetchFalse, `Create CTA ${cta.hrefText} should keep default prefetching`).toBe(false);
    }
  });
});
