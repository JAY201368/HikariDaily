import { execFileSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import { isReadableJournal, type JournalReadResult, type ReadableJournal } from '../../src/shared/journal-read';
import type { JournalEditionSlot } from '../../src/shared/journal-schedule';
type BrowserJournalResult = JournalReadResult & { journal: ReadableJournal };

/** Explicit synthetic service output. The subprocess imports server-only schemas
 * with the server condition and never opens the database or weather providers. */
export function browserJournal(options: {
    now?: string;
    edition?: number;
    slot?: JournalEditionSlot;
    status?: 'published' | 'preparing' | 'data-only' | 'updating';
    editorialDisabled?: boolean;
    missing?: boolean;
    partial?: boolean;
    noOpportunity?: boolean;
    date?: string;
    backgroundUpdating?: boolean;
    variedWeather?: boolean;
    aqiByHour?: Readonly<Record<number, number>>;
} = {}): BrowserJournalResult {
    const script = `import {sharedJournalFixture} from './tests/fixtures/shared-journal.ts';const f=sharedJournalFixture(${JSON.stringify(options)});console.log(JSON.stringify(await f.service(f.location.id)));`;
    const result: JournalReadResult = JSON.parse(execFileSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }));
    if (!isReadableJournal(result.journal)) throw new Error(`Expected a readable synthetic journal, got ${result.error?.code ?? result.status}`);
    return { ...result, journal: result.journal };
}
export async function openBrowserJournal(page: Page, initial = browserJournal(), genre = 'landscape') {
    let current = initial;
    await page.clock.setFixedTime(new Date(initial.journal.projectedAt));
    await page.route('**/api/journal/visit', route => route.fulfill({ json: { data: { registered: true }, error: null } }));
    await page.route('**/api/briefing?*', route => route.fulfill({ status: current.status, json: { error: current.error, journal: current.journal } }));
    const seed = await page.addInitScript(selection => {
        localStorage.setItem('hikari-daily.preferences.v1', JSON.stringify(selection));
    }, { place: initial.journal.location.id, genre });
    try {
        await page.goto('/');
    } finally {
        await seed.dispose();
    }
    return {
        async update(next: BrowserJournalResult) {
            current = next;
            await page.clock.setFixedTime(new Date(next.journal.projectedAt));
            await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        },
    };
}
export function browserJournalHtml(result: BrowserJournalResult): string {
    const script = `import {readFileSync} from 'node:fs';import {pageHtml} from './src/components/prototype-frontend/adapter.ts';const result=JSON.parse(readFileSync(0,'utf8'));console.log(pageHtml(result.journal,8));`;
    return execFileSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', '--input-type=module', '-e', script], { input: JSON.stringify(result), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
}

export async function readInstruments(page: Page) {
    const bag = page.locator('#instruments');
    await expect(page.locator('.dial-marks > line')).toHaveCount(24);
    if (await page.locator('body.mobile-portrait').count()) {
        if (await bag.isHidden()) await page.locator('[data-mobile-open-bag]').click();
    } else if (await page.locator('body.static').count()) {
        await bag.scrollIntoViewIfNeeded();
    } else {
        await page.locator('#journey').evaluate((journey: HTMLElement) => {
            scrollTo({ top: journey.offsetTop + Number(journey.dataset.readingDistance) * .46, behavior: 'instant' });
        });
    }
    await expect(bag).toHaveAttribute('aria-hidden', 'false');
}

export async function openBagSources(page: Page) {
    await expect(page.locator('#newspaper [data-detail="sources"]')).toHaveCount(0);
    await readInstruments(page);
    const opener = page.locator('.site-footer [data-detail="sources"]');
    await opener.click();
    return opener;
}

export async function openChapterEvidence(page: Page, genre: 'landscape' | 'portrait' | 'street') {
    await page.locator(`#newspaper [data-genre-target="${genre}"]`).click();
    const reader = page.locator('#peer-reader[data-phase="reading"]');
    await reader.waitFor();
    const entry = reader.locator(`#spreads > .spread .journal-page-link[data-detail="advice-${genre}"]`);
    const target = Number(await entry.evaluate(node => node.closest<HTMLElement>('.spread')!.dataset.genrePage));
    for (let index = 1; index <= target; index++) {
        await reader.locator('#next-page').click();
        await reader.locator('#turn-leaf').waitFor({state:'hidden'});
    }
    await entry.click();
    return entry;
}

export async function captureStage06(page: Page, state: string) {
    if (process.env.HIKARI_STAGE06_CAPTURE !== '1') return;
    const { mkdir } = await import('node:fs/promises');
    const directory = 'temp/stage06-t03-desktop';
    await mkdir(directory, {recursive:true});
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({path:`${directory}/${state}-1440x900.png`, animations:'disabled',
        style:'nextjs-portal { visibility: hidden !important; }'});
}
