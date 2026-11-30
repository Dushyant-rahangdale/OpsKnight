import { NextResponse } from 'next/server';

// A route handler, not a page: Server Components cannot change cookies, so the old page never cleared it.
export async function GET() {
  const response = NextResponse.redirect(
    new URL('/m', process.env.NEXTAUTH_URL || 'http://localhost:3000')
  );
  response.cookies.delete('prefer-desktop');
  return response;
}
