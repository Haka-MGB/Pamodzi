import { NextRequest, NextResponse } from 'next/server'
import { consumeTenantActionToken } from '@/lib/server/tenant-features'
import { db } from '@/lib/server/tenant'

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token') ?? ''
  const tokenData = await consumeTenantActionToken(token, 'verify_email')
  if (!tokenData?.targetEmail) return new NextResponse('This verification link is invalid or expired.', { status: 400 })
  const s = await db()
  const { data: account } = await s.from('tenant_accounts').select('email, pending_email')
    .eq('id', tokenData.accountId).maybeSingle()
  if (!account) return new NextResponse('This verification link is invalid or expired.', { status: 400 })

  const targetIsPending = account.pending_email === tokenData.targetEmail
  const targetIsCurrent = account.email === tokenData.targetEmail
  if (!targetIsPending && !targetIsCurrent) {
    return new NextResponse('This verification link is no longer valid. Request a new link.', { status: 400 })
  }
  const update = {
    email_verified_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...(targetIsPending ? { email: tokenData.targetEmail, pending_email: null } : {}),
  }
  const { error } = await s.from('tenant_accounts').update(update).eq('id', tokenData.accountId)
  if (error) return new NextResponse('Unable to verify your email. Please request another link.', { status: 500 })
  return new NextResponse('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Email verified</title></head><body style="font:16px Arial;max-width:480px;margin:12vh auto;padding:20px"><h2>Email verified</h2><p>Your Pamodzi account is verified. Return to the Pamodzi Tenant app and sign in.</p></body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
}
