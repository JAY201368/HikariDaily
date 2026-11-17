/** Print complete manual paragraphs into fixed paper faces. Measurement uses the
 * same desktop font and paper dimensions as the original physical book. */
export function paginateJournalHandbook(spreads: HTMLElement) {
    const originals = [...spreads.querySelectorAll<HTMLElement>(':scope > .journal-spread')];
    if (!originals.length)
        return;
    const measure = document.createElement('section');
    measure.className = 'book-page journal-measure';
    measure.setAttribute('aria-hidden', 'true');
    measure.inert = true;
    document.body.append(measure);
    let pageNumber = 0;
    try {
        const result: HTMLElement[] = [];
        for (const original of originals) {
            const sourcePages = [...original.querySelectorAll<HTMLElement>(':scope > .book-page')];
            const faces: HTMLElement[] = [];
            const header = sourcePages[0].querySelector<HTMLElement>('.page-running')!;
            const title = sourcePages[0].querySelector<HTMLElement>('.genre-heading')!;
            const link = sourcePages[0].querySelector<HTMLElement>('[data-detail]')!;
            let page: HTMLElement;
            let content: HTMLElement;
            const nextPage = () => {
                page = document.createElement('section');
                page.className = 'book-page';
                page.append(header.cloneNode(true));
                if (!faces.length)
                    page.append(title.cloneNode(true));
                content = document.createElement('div');
                content.className = 'journal-page-content';
                page.append(content);
                const detailLink = link.cloneNode(true) as HTMLElement;
                detailLink.classList.add('journal-page-link');
                page.append(detailLink);
                const footer = document.createElement('div');
                footer.className = 'page-number';
                const label = document.createElement('span');
                label.textContent = original.getAttribute('aria-label') ?? '外拍手册';
                const number = document.createElement('span');
                number.textContent = String(++pageNumber);
                footer.append(label, number);
                page.append(footer);
                faces.push(page);
                measure.replaceChildren(...[...page.children].map(n => n.cloneNode(true)));
            };
            const fits = () => {
                measure.replaceChildren(...[...page.children].map(n => n.cloneNode(true)));
                const footer = measure.querySelector<HTMLElement>('.journal-page-link')!;
                const body = measure.querySelector<HTMLElement>('.journal-page-content')!;
                return body.offsetTop + body.offsetHeight <= footer.offsetTop - 12;
            };
            nextPage();
            for (const [side, source] of sourcePages.entries()) {
                // Keep the authored operation / film / alternative face when it fits.
                if (side && content!.children.length)
                    nextPage();
                for (const block of source.querySelectorAll<HTMLElement>('.journal-manual-part')) {
                    const whole = block.cloneNode(true) as HTMLElement;
                    content!.append(whole);
                    if (fits())
                        continue;
                    whole.remove();
                    if (content!.children.length)
                        nextPage();
                    content!.append(whole);
                    if (fits())
                        continue;
                    whole.remove();
                    // A single long paragraph continues on paper. Prefer complete sentence
                    // boundaries. An over-page sentence continues without dropping a glyph.
                    let remaining = block.querySelector('p')!.textContent ?? '';
                    let offset = 0;
                    while (remaining) {
                        const fragment = block.cloneNode(true) as HTMLElement;
                        fragment.dataset.copyOffset = String(offset);
                        if (offset)
                            fragment.querySelector('h3')?.remove();
                        const paragraph = fragment.querySelector('p')!;
                        content!.append(fragment);
                        let low = 1, high = Array.from(remaining).length, best = 0;
                        const characters = Array.from(remaining);
                        while (low <= high) {
                            const middle = Math.floor((low + high) / 2);
                            paragraph.textContent = characters.slice(0, middle).join('');
                            if (fits()) {
                                best = middle;
                                low = middle + 1;
                            }
                            else
                                high = middle - 1;
                        }
                        if (!best)
                            throw new Error('Manual paper cannot fit a single character');
                        const fitting = characters.slice(0, best).join('');
                        const sentenceEnds = [...fitting.matchAll(/[。！？!?](?:[”’」』])?/gu)];
                        const last = sentenceEnds.at(-1);
                        const length = best < characters.length && last ? Array.from(fitting.slice(0, last.index! + last[0].length)).length : best;
                        const printed = characters.slice(0, length).join('');
                        paragraph.textContent = printed;
                        offset += printed.length;
                        remaining = characters.slice(length).join('');
                        if (remaining)
                            nextPage();
                    }
                }
            }
            if (faces.length % 2)
                nextPage();
            for (let i = 0; i < faces.length; i += 2) {
                const spread = original.cloneNode(false) as HTMLElement;
                spread.dataset.genrePage = String(i / 2);
                spread.append(faces[i], faces[i + 1]);
                result.push(spread);
            }
        }
        spreads.replaceChildren(...result);
    }
    finally {
        measure.remove();
    }
}
