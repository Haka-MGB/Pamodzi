import { NextRequest, NextResponse } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { hashPassword } from '@/lib/server/password'
import { createTenantToken, db } from '@/lib/server/tenant'
import { consumeTenantActionToken } from '@/lib/server/tenant-features'

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token') ?? ''
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(token)) return new NextResponse('Invalid or expired reset link.', { status: 400 })
  return new NextResponse(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reset Pamodzi password</title></head><body><main style="max-width:420px;margin:12vh auto;font:16px Arial;padding:20px"><h2>Reset password</h2><form id="f"><label>New password <input id="p" type="password" minlength="8" maxlength="128" required></label><p><button>Save password</button></p><p id="m" role="status"></p></form></main><script>document.getElementById('f').addEventListener('submit',async e=>{e.preventDefault();const m=document.getElementById('m');const r=await fetch('/api/tenant/password/reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:${JSON.stringify(token)},password:document.getElementById('p').value})});const d=await r.json().catch(()=>({}));m.textContent=r.ok?'Password reset. Return to the Pamodzi Tenant app and sign in.':(d.error||'Unable to reset password.');});</script></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest) {
  const body = await readJson<Record<string, unknown>>(request)
  const token = typeof body?.token === 'string' ? body.token : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  if (password.length < 8 || password.length > 128) return fail('Password must be 8 to 128 characters.')
  const tokenData = await consumeTenantActionToken(token, 'reset_password')
  if (!tokenData) return fail('This reset link is invalid or expired.', 400)
  const accountId = tokenData.accountId
  const password_hash = await hashPassword(password)
  const s = await db()
  const { error } = await s.from('tenant_accounts').update({ password_hash, updated_at: new Date().toISOString() }).eq('id', accountId)
  if (error) return fail('Unable to reset password.', 500)
  return ok({ success: true, token: createTenantToken(accountId, password_hash) })
}
