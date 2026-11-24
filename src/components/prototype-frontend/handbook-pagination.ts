/** Lay out each genre on fixed paper, measuring the same blocks that will be printed. */
export function paginateJournalHandbook(spreads: HTMLElement) {
    const originals = [...spreads.querySelectorAll<HTMLElement>(':scope > .journal-spread')];
    if (!originals.length) return;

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
            const link = original.querySelector<HTMLButtonElement>('.journal-page-link')!;
            const faces: HTMLElement[] = [];
            let source = sources[0];
            let page: HTMLElement;
            let content: HTMLElement;

            const nextPage = () => {
                page = document.createElement('section');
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
            };
            const fits = () => {
                const footer = page.querySelector<HTMLElement>('.page-number')!;
                const entry = page.querySelector<HTMLElement>('.journal-page-link');
                const bottom = Math.min(footer.offsetTop, entry?.offsetTop ?? Infinity);
                return content.offsetTop + content.offsetHeight <= bottom - 10;
            };

            nextPage();
            for (const [side, authored] of sources.entries()) {
                source = authored;
                if (side) nextPage();
                for (const block of source.querySelectorAll<HTMLElement>('.journal-page-content > *')) {
                    const whole = block.cloneNode(true) as HTMLElement;
                    content!.append(whole);
                    if (fits()) continue;
                    whole.remove();
                    if (content!.children.length) nextPage();
                    content!.append(whole);
                    if (fits()) continue;
                    whole.remove();
                    if (block.matches('.journal-manual-visual')) {
                        throw new Error('Handbook illustration exceeds the paper height');
                    }

                    const text = block.querySelector('p')!.textContent ?? '';
                    const ends = Array.from(graphemes.segment(text), ({ index, segment }) => index + segment.length);
                    const sentenceEnds = new Set(Array.from(sentences.segment(text), ({ index, segment }) => index + segment.length));
                    let start = 0;
                    while (start < ends.length) {
                        const offset = ends[start - 1] ?? 0;
                        const fragment = block.cloneNode(true) as HTMLElement;
                        fragment.dataset.copyOffset = String(offset);
                        if (offset) {
                            fragment.querySelector('h3')?.remove();
                            fragment.querySelector('.film-cans')?.remove();
                        }
                        const paragraph = fragment.querySelector('p')!;
                        content!.append(fragment);
                        let low = start, high = ends.length - 1, best = start - 1;
                        while (low <= high) {
                            const middle = Math.floor((low + high) / 2);
                            paragraph.textContent = text.slice(offset, ends[middle]);
                            if (fits()) {
                                best = middle;
                                low = middle + 1;
                            } else {
                                high = middle - 1;
                            }
                        }
                        if (best < start) throw new Error('Handbook paper cannot fit a single character');
                        if (best < ends.length - 1) {
                            const boundary = ends.findLastIndex((end, index) => index <= best && index >= start && sentenceEnds.has(end));
                            if (boundary >= start) best = boundary;
                        }
                        paragraph.textContent = text.slice(offset, ends[best]);
                        start = best + 1;
                        if (start < ends.length) nextPage();
                    }
                }
            }
            const detail = link.cloneNode(true);
            page!.insertBefore(detail, page!.lastElementChild);
            if (!fits()) {
                nextPage();
                page!.insertBefore(detail, page!.lastElementChild);
            }
            if (faces.length % 2) nextPage();

            for (let i = 0; i < faces.length; i += 2) {
                const spread = original.cloneNode(false) as HTMLElement;
                spread.dataset.genrePage = String(i / 2);
                spread.append(faces[i], faces[i + 1]);
                result.push(spread);
            }
        }
        spreads.replaceChildren(...result);
    } finally {
        measure.remove();
    }
}
