/** Measure authored content at the size of an open, unscaled paper face. */
export function paginateJournalHandbook(spreads: HTMLElement, { pagesPerSpread = 2 }: { pagesPerSpread?: 1 | 2 } = {}) {
    const single = pagesPerSpread === 1;
    const originals = [...spreads.querySelectorAll<HTMLElement>(':scope > .spread')];
    if (!originals.length || (!single && originals.every(page => !page.matches('.journal-spread')))) return;

    const measure = document.createElement('div');
    measure.className = 'journal-measure';
    measure.setAttribute('aria-hidden', 'true');
    measure.inert = true;
    document.body.append(measure);
    const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' });
    const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });
    const result: HTMLElement[] = [];
    let pageNumber = 0;
    try {
        for (const original of originals) {
            const sources = [...original.querySelectorAll<HTMLElement>(':scope > .book-page')];
            if (!original.matches('.journal-spread')) {
                if (!single) result.push(original);
                else sources.forEach((page, i) => {
                    const spread = original.cloneNode(false) as HTMLElement;
                    spread.dataset.genrePage = String(i);
                    spread.append(page.cloneNode(true));
                    result.push(spread);
                });
                continue;
            }
            const link = original.querySelector<HTMLButtonElement>('.journal-page-link')!;
            const faces: HTMLElement[] = [];
            let source = sources[0];
            let content: HTMLElement;

            function nextPage() {
                const page = document.createElement('section');
                page.className = 'book-page';
                page.append(source.querySelector('.page-running')!.cloneNode(true));
                if (!faces.length) page.append(source.querySelector('.genre-heading')!.cloneNode(true));
                content = document.createElement('div');
                content.className = 'journal-page-content';
                const footer = source.querySelector('.page-number')!.cloneNode(true) as HTMLElement;
                footer.lastElementChild!.textContent = String(++pageNumber);
                page.append(content, footer);
                faces.push(page);
                measure.replaceChildren(page);
            }
            function fits() {
                const page = faces.at(-1)!;
                const limit = page.querySelector<HTMLElement>('.journal-page-link, .page-number')!;
                return content.offsetTop + content.offsetHeight <= limit.offsetTop - 10;
            }

            function printSection(section: HTMLElement) {
                const lead = section.matches('.chapter-lead');
                let fragment: HTMLElement | undefined;
                let heading = section.querySelector('h3');
                for (const originalParagraph of lead ? [section] : section.querySelectorAll('p')) {
                    const text = originalParagraph.textContent;
                    const ends = Array.from(sentences.segment(text), s => s.index + s.segment.length);
                    let offset = 0;
                    while (offset < text.length) {
                        const fresh = !fragment;
                        if (!fragment) {
                            fragment = lead ? content : section.cloneNode(false) as HTMLElement;
                            if (heading) fragment.append(heading.cloneNode(true));
                            if (!lead) content.append(fragment);
                        }
                        const p = originalParagraph.cloneNode(false) as HTMLElement;
                        p.dataset.copyOffset = String(Number(originalParagraph.dataset.copyOffset ?? 0) + offset);
                        fragment.append(p);
                        const largestFit = (boundaries: number[]) => {
                            let low = 0, high = boundaries.length - 1, best = offset;
                            while (low <= high) {
                                const middle = (low + high) >>> 1;
                                p.textContent = text.slice(offset, boundaries[middle]);
                                if (fits()) { best = boundaries[middle]; low = middle + 1; }
                                else high = middle - 1;
                            }
                            return best;
                        };
                        let end = largestFit(ends.filter(n => n > offset));
                        // A single sentence can exceed a whole face (e.g. prose without punctuation).
                        if (end === offset && fresh && content.firstElementChild === (lead ? p : fragment)
                            && (!single || !content.previousElementSibling?.matches('.genre-heading'))) {
                            end = largestFit(Array.from(graphemes.segment(text.slice(offset)), s => offset + s.index + s.segment.length));
                            if (end === offset) throw new Error('Handbook paper cannot fit one grapheme');
                        }
                        if (end > offset) {
                            p.textContent = text.slice(offset, end);
                            offset = end;
                            heading = null;
                        } else {
                            p.remove();
                            if (fresh && !lead) fragment.remove();
                        }
                        if (offset < text.length) { nextPage(); fragment = undefined; }
                    }
                }
            }

            for (const authored of sources) {
                source = authored;
                if (!single || !faces.length) nextPage();
                for (const block of source.querySelectorAll<HTMLElement>('.journal-page-content > *')) {
                    if (block.matches('.journal-manual-part') || (single && block.matches('.chapter-lead'))) {
                        if (block.matches('.chapter-lead')) {
                            const whole = block.cloneNode(true) as HTMLElement;
                            content!.append(whole);
                            if (fits()) continue;
                            whole.remove();
                            nextPage();
                        }
                        printSection(block);
                        continue;
                    }
                    const printed = block.cloneNode(true) as HTMLElement;
                    const finalBlock = !block.nextElementSibling && authored === sources.at(-1);
                    const entry = finalBlock ? link.cloneNode(true) as HTMLElement : null;
                    const place = () => {
                        content.append(printed);
                        if (entry) content.after(entry);
                    };
                    place();
                    if (!fits()) {
                        printed.remove();
                        entry?.remove();
                        nextPage();
                        place();
                        if (single && entry && !fits()) {
                            if (printed.matches('.journal-film-card')) printed.classList.add('journal-film-flow');
                            if (!fits()) {
                                nextPage();
                                content!.after(entry);
                            }
                        }
                    }
                }
            }
            // A chapter may end in splittable prose instead of a film plate.
            if (!faces.at(-1)!.querySelector('.journal-page-link')) {
                const entry = link.cloneNode(true) as HTMLElement;
                content!.after(entry);
                if (!fits()) { nextPage(); content!.after(entry); }
            }
            if (!single && faces.length % 2) nextPage();
            for (let i = 0; i < faces.length; i += pagesPerSpread) {
                const spread = original.cloneNode(false) as HTMLElement;
                spread.dataset.genrePage = String(i / pagesPerSpread);
                spread.append(...faces.slice(i, i + pagesPerSpread));
                result.push(spread);
            }
        }
        spreads.replaceChildren(...result);
    } finally {
        measure.remove();
    }
}
