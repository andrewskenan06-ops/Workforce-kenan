// Clears the employee PIN session cookie. Leaves any staff session intact,
// since they're stored in separate cookies.

import { NextResponse } from 'next/server';
import { EMPLOYEE_COOKIE_NAME } from '@/lib/auth';

export async function POST() {
  const response = NextResponse.json({ success: true });
  response.cookies.set(EMPLOYEE_COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return response;
}
