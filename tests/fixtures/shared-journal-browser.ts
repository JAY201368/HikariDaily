import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import type { BriefingResult } from '../../src/server/briefing-service';
import type { JournalEditionSlot } from '../../src/shared/journal-schedule';
/** Explicit synthetic service output. The subprocess imports server-only schemas
 * with the server condition and never opens the database or weather providers. */
export function browserJournal(options: {
    now?: string;
    edition?: number;
    slot?: JournalEditionSlot;
    status?: 'published' | 'preparing' | 'data-only' | 'updating';
    missing?: boolean;
    partial?: boolean;
    noOpportunity?: boolean;
    date?: string;
    backgroundUpdating?: boolean;
    variedWeather?: boolean;
} = {}): BriefingResult {
    const script = `import {sharedJournalFixture} from './tests/fixtures/shared-journal.ts';const f=sharedJournalFixture(${JSON.stringify(options)});console.log(JSON.stringify(await f.service(f.location.id)));`;
    return JSON.parse(execFileSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }));
}
export async function openBrowserJournal(page: Page, initial = browserJournal(), genre = 'landscape') {
    let current = initial;
    await page.clock.setFixedTime(new Date(initial.journal!.projectedAt));
    await page.addInitScript(({ place, genre }) => localStorage.setItem('hikari-daily.preferences.v1', JSON.stringify({ place, genre })), { place: initial.journal!.location.id, genre });
    await page.route('**/api/journal/visit', route => route.fulfill({ json: { data: { registered: true }, error: null } }));
    await page.route('**/api/briefing?*', route => route.fulfill({ status: current.status, json: { data: current.data, error: current.error, journal: current.journal } }));
    await page.goto('/');
    return {
        async update(next: BriefingResult) {
            current = next;
            await page.clock.setFixedTime(new Date(next.journal!.projectedAt));
            await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        },
    };
}
export function browserJournalHtml(result: BriefingResult): string {
    const script = `import {readFileSync} from 'node:fs';import {pageHtml} from './src/components/prototype-frontend/adapter.ts';const result=JSON.parse(readFileSync(0,'utf8'));console.log(pageHtml(result.data,8,null,result.journal));`;
    return execFileSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', '--input-type=module', '-e', script], { input: JSON.stringify(result), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
}
