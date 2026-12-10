import { NextResponse } from 'next/server.js';

// Keep the staging site out of search results. Google indexed
// staging.silversurfers.ai and flagged a Soft 404 there (2026-12-07).
// Production and staging run the same build, so this goes by the hostname
// instead of a shared file: any staging.* host gets a "noindex" header on
// every response and a robots.txt that blocks all crawlers. Other hosts
// pass through untouched.

const NOINDEX = 'noindex, nofollow';
const BLOCK_ALL_ROBOTS = 'User-agent: *\nDisallow: /\n';

function requestHost(request) {
  // Behind nginx the Host header can be the upstream address, so prefer the
  // host the visitor actually asked for when the proxy passes it on.
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
  return host.split(',')[0].trim().toLowerCase();
}

export function isStagingHost(host) {
  return /^staging\./.test(host);
}

export function middleware(request) {
  if (!isStagingHost(requestHost(request))) return NextResponse.next();

  if (request.nextUrl.pathname === '/robots.txt') {
    return new NextResponse(BLOCK_ALL_ROBOTS, {
      headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': NOINDEX },
    });
  }

  const response = NextResponse.next();
  response.headers.set('x-robots-tag', NOINDEX);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
