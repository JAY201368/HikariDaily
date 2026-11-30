import { createJournalHttp } from '../../../../../server/journal/runtime/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = createJournalHttp().tick;
