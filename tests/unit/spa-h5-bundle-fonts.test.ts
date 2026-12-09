import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('SPA-H5: invoice templates use self-hosted Lora without external Google Fonts @import', () => {
  const templates = ['template-1.tsx', 'template-2.tsx', 'template-3.tsx', 'template-4.tsx'];

  it.each(templates)('%s has no external font import and keeps the archival font stack valid', (file) => {
    const filePath = path.resolve(process.cwd(), 'components/app/invoices/templates', file);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).not.toContain('fonts.googleapis.com');
    expect(content).not.toContain('@import');
    expect(content).toContain("font-family: 'Century Schoolbook', 'Century', var(--font-lora, 'Lora')");
  });
});
