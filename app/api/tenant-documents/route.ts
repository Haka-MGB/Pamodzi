import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { notifyTenant } from '@/lib/server/tenant-features'
import { cleanText } from '@/lib/server/validation'

export async function GET(request: NextRequest) {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const tenantId = request.nextUrl.searchParams.get('tenantId') ?? ''
  const s = await db()
  const { data: tenant } = await s.from('tenants').select('id').eq('id', tenantId).eq('owner_id', ownerId).maybeSingle()
  if (!tenant) return fail('Tenant not found.', 404)
  const { data, error } = await s.from('tenant_documents').select('id, title, document_type, created_at')
    .eq('tenant_id', tenantId).eq('owner_id', ownerId).order('created_at', { ascending: false })
  if (error) return fail('Unable to load documents.', 500)
  return ok({ documents: data ?? [] })
}

export async function POST(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 10.5 * 1024 * 1024) return fail('Document must be no larger than 10 MB.')
  let form: FormData
  try { form = await request.formData() } catch { return fail('Choose a PDF document.') }
  const tenantId = cleanText(form.get('tenantId'), 100)
  const title = cleanText(form.get('title'), 120)
  const file = form.get('file')
  if (!tenantId || title.length < 2 || !(file instanceof File) || file.type !== 'application/pdf' || file.size < 1 || file.size > 10 * 1024 * 1024) {
    return fail('Provide a title and a PDF document up to 10 MB.')
  }
  const s = await db()
  const { data: tenant } = await s.from('tenants').select('id').eq('id', tenantId).eq('owner_id', ownerId).maybeSingle()
  if (!tenant) return fail('Tenant not found.', 404)
  const id = `td_${crypto.randomUUID()}`
  const path = `${ownerId}/${tenantId}/${id}.pdf`
  const { error: uploadError } = await s.storage.from('tenant-documents').upload(path, await file.arrayBuffer(), { contentType: 'application/pdf', upsert: false })
  if (uploadError) return fail('Unable to upload the document.', 500)
  const { error } = await s.from('tenant_documents').insert({
    id, owner_id: ownerId, tenant_id: tenantId, title, document_type: 'lease', storage_path: path,
  })
  if (error) {
    await s.storage.from('tenant-documents').remove([path])
    return fail('Unable to save the document record.', 500)
  }
  const { data: links } = await s.from('tenant_links').select('id, account_id')
    .eq('owner_id', ownerId).eq('tenant_id', tenantId).eq('status', 'approved')
  for (const link of links ?? []) {
    try { await notifyTenant(link.account_id, link.id, 'document', 'New tenancy document', `Your landlord uploaded: ${title}.`) }
    catch (error) { console.error('Tenant document notification failed', error) }
  }
  return ok({ success: true, id }, { status: 201 })
}
