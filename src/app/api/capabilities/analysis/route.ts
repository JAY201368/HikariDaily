import { createPhotographyCapabilityRoutes } from '@/server/capabilities/routes';
export const runtime = 'nodejs';
export const POST = createPhotographyCapabilityRoutes().analysis;
