import { NextResponse, type NextRequest } from 'next/server';
import { publicDemoEnabled } from './server/public-demo';

export function proxy(request: NextRequest) {
    if (!publicDemoEnabled()) return NextResponse.next();
    const { pathname } = request.nextUrl;
    if (pathname.startsWith('/films/illustrated/') && pathname.endsWith('.webp')) return NextResponse.next();
    return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

export const config = {
    matcher: ['/api/auth/:path*', '/api/workspace/:path*', '/api/internal/:path*', '/auth/:path*', '/films/:path*'],
};
