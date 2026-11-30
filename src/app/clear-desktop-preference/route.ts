import { NextResponse } from 'next/server';
import { getAppUrl } from '@/lib/app-url';

// A route handler, not a page: Server Components cannot change cookies, so the old page never cleared it.
export async function GET() {
  // The configured app URL, not the request host, so a reverse proxy's internal address never leaks.
  const response = NextResponse.redirect(new URL('/m', await getAppUrl()));
  response.cookies.delete('prefer-desktop');
  return response;
}
