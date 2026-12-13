// This function also runs in standalone archival HTML. Keep its dependencies
// inside the function so the PDF renderer does not need an application bundle.
export function observeInvoiceBrand(root: HTMLElement): () => void {
  const group = root.querySelector<HTMLElement>('[data-hdr="lockup"]')!;
  const stack = root.querySelector<HTMLElement>('[data-hdr="stack"]')!;
  const nameRow = root.querySelector<HTMLElement>('[data-hdr="name-row"]')!;
  const subline = root.querySelector<HTMLElement>('[data-hdr="subline"]');
  const pill = subline?.querySelector<HTMLElement>('[data-hdr="pill"]');
  const contact = root.querySelector<HTMLElement>('[data-hdr="contact"]');
  const logo = root.querySelector<HTMLElement>('[data-hdr="logo"]');
  const image = logo?.querySelector('img');
  const print = matchMedia('print');
  let observedWidth = -1;
  let disposed = false;

  function linesOf(element: HTMLElement | null) {
    const lines = new Map<number, { left: number; right: number; bottom: number }>();
    if (!element) return lines;
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (!rect.width) continue;
        // Contact text and its inline divider may produce several rects on a line.
        const row = Math.round(rect.top * 4) / 4;
        const previous = lines.get(row);
        lines.set(row, {
          left: Math.min(previous?.left ?? rect.left, rect.left),
          right: Math.max(previous?.right ?? rect.right, rect.right),
          bottom: Math.max(previous?.bottom ?? rect.bottom, rect.bottom),
        });
      }
    }
    return lines;
  }

  function layout() {
    const renderedWidth = group.getBoundingClientRect().width;
    if (disposed || renderedWidth <= 0) return;
    const width = parseFloat(getComputedStyle(group).width);
    // The preview animates in with a transform. Convert measured rectangles
    // back to CSS units before setting widths and gaps.
    const scale = renderedWidth / width;
    const name = Array.from(nameRow.querySelectorAll<HTMLElement>('[data-hdr="name"]'))
      .find((element) => getComputedStyle(element).display !== 'none');
    if (!name) return;

    const logoRect = logo?.getBoundingClientRect();
    const reserve = logoRect ? logoRect.width / scale + 12 : 0;
    const sideClearance = 96 / 2.54; // The existing 1 cm on each side of the name.
    const capacity = Math.max(0, width - reserve);
    const nameWidth = capacity > 2 * sideClearance ? capacity - 2 * sideClearance : capacity;
    // Measure the pill at its intrinsic width even when the previous layout
    // was too narrow to show the full pill.
    group.removeAttribute('data-brand-overflow');
    const sublineWidth = (pill?.getBoundingClientRect().width ?? 0) / scale;
    const fullWidth = sublineWidth + 2 > capacity || nameWidth <= 0;

    group.dataset.brandLayout = fullWidth ? 'wide' : 'grouped';
    group.toggleAttribute('data-brand-overflow', sublineWidth + 2 > width);
    group.style.setProperty('--brand-reserve', reserve + 'px');
    nameRow.style.maxWidth = nameWidth + 'px';
    stack.style.width = (fullWidth ? width : capacity) + 'px';
    stack.style.marginBlockStart = '';
    group.style.minHeight = '';
    subline?.style.removeProperty('margin-top');

    if (!fullWidth) {
      const occupied = [
        ...linesOf(name).values(),
        ...linesOf(contact).values(),
        ...linesOf(pill ? null : subline).values(),
      ];
      const widest = Math.max(sublineWidth, ...occupied.map((line) => (line.right - line.left) / scale));
      // Round up to a browser layout unit so the longest line will still fit.
      stack.style.width = Math.min(capacity, Math.ceil((widest + 2) * 64) / 64) + 'px';
    }

    const nameLines = Array.from(linesOf(name).values());
    if (subline && nameLines.length) {
      const bottom = Math.max(...nameLines.map((line) => line.bottom));
      const top = (pill ?? subline).getBoundingClientRect().top;
      subline.style.marginTop = 4 - (top - bottom) / scale + parseFloat(getComputedStyle(subline).marginTop) + 'px';
    }

    if (!logo || !logoRect) return;
    const logoHeight = logoRect.height / scale;
    group.style.minHeight = logoHeight + 'px';
    if (fullWidth) {
      // The tagline spans both columns. Keep it below the logo, and lift or
      // lower the name and tagline together so their measured gap stays 4 px.
      const row = nameRow.getBoundingClientRect();
      const bounds = group.getBoundingClientRect();
      const nameHeight = row.height / scale;
      const logoTop = Math.max(0, (nameHeight - logoHeight) / 2);
      const pillTop = pill ? (pill.getBoundingClientRect().top - bounds.top) / scale : Infinity;
      const textOffset = Math.max(0, (logoHeight - nameHeight) / 2, logoTop + logoHeight + 4 - pillTop);
      stack.style.marginBlockStart = textOffset + 'px';
      logo.style.insetBlockStart = logoTop + 'px';
      logo.style.insetInlineStart = Math.max(0, (row.left - bounds.left) / scale - reserve) + 'px';
    } else {
      const difference = stack.getBoundingClientRect().height / scale - logoHeight;
      stack.style.marginBlockStart = Math.max(0, -difference / 2) + 'px';
      logo.style.insetBlockStart = Math.max(0, difference / 2) + 'px';
      logo.style.insetInlineStart = '';
    }
  }

  const resize = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (width === observedWidth) return;
    observedWidth = width;
    layout();
  });
  resize.observe(root);
  print.addEventListener('change', layout);
  window.addEventListener('beforeprint', layout);
  window.addEventListener('afterprint', layout);
  image?.addEventListener('load', layout);
  image?.addEventListener('error', layout);
  document.fonts.addEventListener('loadingdone', layout);
  void document.fonts.ready.then(layout);
  layout();

  return () => {
    disposed = true;
    resize.disconnect();
    print.removeEventListener('change', layout);
    window.removeEventListener('beforeprint', layout);
    window.removeEventListener('afterprint', layout);
    image?.removeEventListener('load', layout);
    image?.removeEventListener('error', layout);
    document.fonts.removeEventListener('loadingdone', layout);
  };
}

export function observeInvoiceTotals(root: HTMLElement): () => void {
  const rate = root.querySelector<HTMLElement>('[data-invoice-rate]');
  const summary = root.querySelector<HTMLElement>('[data-invoice-summary]');
  if (!rate || !summary) return () => {};

  const print = window.matchMedia?.('print');
  let disposed = false;
  function align() {
    const bounds = summary!.getBoundingClientRect();
    if (disposed || bounds.width <= 0) return;
    const css = getComputedStyle(summary!);
    const scale = bounds.width / parseFloat(css.width);
    const offset = rate!.getBoundingClientRect().left - bounds.left;
    const share = (offset - parseFloat(css.columnGap) * scale) / bounds.width;
    if (!Number.isFinite(share)) return;
    // The print renderer can change widths before a resize callback runs.
    // A relative track remains proportional while the CSS protects the totals.
    const next = `${Math.max(0, Math.min(1, share)) * 100}%`;
    if (summary!.style.getPropertyValue('--invoice-bank-share') !== next) {
      summary!.style.setProperty('--invoice-bank-share', next);
    }
  }

  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(align);
  resize?.observe(summary);
  resize?.observe(rate);
  print?.addEventListener('change', align);
  window.addEventListener('beforeprint', align);
  window.addEventListener('afterprint', align);
  document.fonts?.addEventListener('loadingdone', align);
  void document.fonts?.ready.then(align);
  align();

  return () => {
    disposed = true;
    resize?.disconnect();
    print?.removeEventListener('change', align);
    window.removeEventListener('beforeprint', align);
    window.removeEventListener('afterprint', align);
    document.fonts?.removeEventListener('loadingdone', align);
  };
}
