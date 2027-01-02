'use client'
import { useCallback, useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { useApp } from '@/context/AppContext'
import { apiGet, apiPatch, apiPost } from '@/lib/client-api'
import Badge from '@/components/ui/Badge'

interface Link {
  id: string
  status: 'pending' | 'approved' | 'rejected' | 'ended'
  tenantId: string | null
  requestedAt: string
  requestType?: 'general' | 'invitation' | 'existing'
  selectedUnit?: { id: string; unit: string; unitNumber: string; property: string } | null
  existingTenant?: { id: string; name: string; unit: string; property: string } | null
  account: { name: string; email: string; phone: string } | null
}

// wa.me needs the country code; local numbers start with 0.
const international = (phone: string) => phone.replace(/\D/g, '').replace(/^0/, '260')

export default function ConnectPage() {
  const { tenants, showToast } = useApp()
  const [code, setCode] = useState('')
  const [qr, setQr] = useState('')
  const [links, setLinks] = useState<Link[]>([])
  const [sendTo, setSendTo] = useState('')
  const [invitationToken, setInvitationToken] = useState('')
  const [invitationExpiresAt, setInvitationExpiresAt] = useState('')
  const [choice, setChoice] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const [mine, all] = await Promise.all([
        apiGet<{ code: string }>('/api/landlord/code'),
        apiGet<{ links: Link[] }>('/api/tenant-links'),
      ])
      setCode(mine.code)
      setLinks(all.links)
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load.')
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  useEffect(() => {
    if (code) QRCode.toDataURL(code, { width: 220, margin: 2 }).then(setQr).catch(() => setQr(''))
  }, [code])

  async function run(action: () => Promise<unknown>, done: string) {
    if (busy) return
    setBusy(true)
    try {
      await action()
      showToast('success', done)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Something went wrong.')
    }
    await load()
    setBusy(false)
  }

  async function createInvitation() {
    if (!sendTo || busy) return
    await run(async () => {
      const result = await apiPost<{ token: string; expiresAt: string }>('/api/tenant-invitations', { tenantId: sendTo })
      setInvitationToken(result.token)
      setInvitationExpiresAt(result.expiresAt)
    }, 'Invitation created. Send the token to the selected tenant.')
  }

  const recipient = tenants.find(t => t.id === sendTo)
  const message = invitationToken
    ? `Your landlord has invited you to connect your existing Pamodzi tenancy. Paste this invitation token in the tenant app: ${invitationToken}`
    : `Connect with me on Pamodzi. Create your account in the Pamodzi tenant app, then enter this code: ${code}`
  const text = encodeURIComponent(message)

  const connectedIds = new Set(links.filter(l => l.status === 'approved').map(l => l.tenantId))
  const free = tenants.filter(t => !connectedIds.has(t.id))
  const pending = links.filter(l => l.status === 'pending')
  const connected = links.filter(l => l.status === 'approved')
  const past = links.filter(l => l.status === 'ended')
  const tenantLabel = (id: string | null) => {
    const t = tenants.find(x => x.id === id)
    return t ? `${t.name} · ${t.unit} · ${t.propertyName}` : 'Tenant record removed'
  }
  const muted = { color: 'var(--text-muted)' }

  return (
    <div className="space-y-5 max-w-3xl">
      {error && <p className="text-sm" role="alert">{error} <button className="btn btn-sm" onClick={() => void load()}>Retry</button></p>}

      <section className="panel p-4 space-y-3">
        <h2 className="panel-title">Your tenant code</h2>
        <p className="text-xs" style={muted}>Tenants scan or type this in the Pamodzi app. You still approve each request.</p>
        <div className="flex flex-wrap items-center gap-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {qr && <img src={qr} width={180} height={180} alt={`QR code for ${code}`} style={{ background: '#fff', borderRadius: 8 }} />}
          <div className="space-y-3">
            <p className="text-2xl font-black tracking-widest">{code || '…'}</p>
            <div className="field">
              <label className="field-label" htmlFor="sendTo">Send to</label>
              <select id="sendTo" className="field-select" value={sendTo} onChange={e => { setSendTo(e.target.value); setInvitationToken(''); setInvitationExpiresAt('') }}>
                <option value="">Choose in the app I send with</option>
                {free.map(t => <option key={t.id} value={t.id}>{t.name} · {t.unit}</option>)}
              </select>
              <button className="btn btn-sm" disabled={!sendTo || busy} onClick={() => void createInvitation()}>Create existing-tenant invitation</button>
              {invitationToken && (
                <div className="space-y-2 rounded-lg p-3" style={{ background: 'var(--bg-page)' }}>
                  <p className="text-xs" style={muted}>Invitation token · expires {new Date(invitationExpiresAt).toLocaleString()}</p>
                  <p className="break-all text-xs font-mono">{invitationToken}</p>
                  <button className="btn btn-sm" onClick={() => navigator.clipboard.writeText(invitationToken).then(() => showToast('success', 'Invitation token copied.'))}>Copy invitation token</button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-sm" disabled={!code} onClick={() => navigator.clipboard.writeText(message).then(() => showToast('success', 'Copied.'))}>Copy</button>
              {code && <a className="btn btn-sm" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${international(recipient?.phone ?? '')}?text=${text}`}>WhatsApp</a>}
              {code && <a className="btn btn-sm" href={`sms:${recipient?.phone ?? ''}?body=${text}`}>Text message</a>}
              {code && <a className="btn btn-sm" href={`mailto:${recipient?.email ?? ''}?subject=${encodeURIComponent('Your Pamodzi code')}&body=${text}`}>Email</a>}
              <button className="btn btn-sm" disabled={busy || !code} onClick={() => {
                if (window.confirm('Create a new code? The old code will stop working. Connected tenants stay connected.')) {
                  void run(() => apiPost('/api/landlord/code'), 'New code created.')
                }
              }}>New code</button>
            </div>
          </div>
        </div>
      </section>

      <section className="panel p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="panel-title">Connection requests</h2>
          <button className="btn btn-sm" disabled={busy} onClick={() => void load()}>Refresh</button>
        </div>
        {pending.length === 0 && <p className="text-xs" style={muted}>No requests waiting.</p>}
        {pending.map(l => {
          const needsTenantSelection = l.requestType !== 'general' && !l.tenantId
          return (
            <div key={l.id} className="space-y-2 py-2" style={{ borderTop: '1px solid var(--border-light)' }}>
              <p className="text-sm font-semibold">{l.account?.name}</p>
              <p className="text-xs" style={muted}>{l.account?.email} {l.account?.phone} · asked {new Date(l.requestedAt).toLocaleDateString()}</p>
              {l.requestType === 'general' && l.selectedUnit && (
                <p className="text-sm" style={muted}>Requested unit: {l.selectedUnit.unit} · {l.selectedUnit.property}</p>
              )}
              {l.requestType === 'invitation' && (
                <p className="text-sm" style={muted}>
                  Existing record: {l.existingTenant?.name ?? 'Tenant'} · {l.existingTenant?.unit ?? ''} · {l.existingTenant?.property ?? ''}
                </p>
              )}
              <div className="flex flex-wrap gap-2 items-center">
                {needsTenantSelection && (
                  <select className="field-select" aria-label={`Tenant record for ${l.account?.name}`} value={choice[l.id] ?? ''} onChange={e => setChoice(c => ({ ...c, [l.id]: e.target.value }))}>
                    <option value="">Choose the existing tenant record</option>
                    {free.map(t => <option key={t.id} value={t.id}>{t.name} · {t.unit} · {t.propertyName}</option>)}
                  </select>
                )}
                <button className="btn btn-primary btn-sm" disabled={busy || (needsTenantSelection && !choice[l.id])} onClick={() => void run(() => apiPatch(`/api/tenant-links/${l.id}`, { action: 'approve', ...(choice[l.id] ? { tenantId: choice[l.id] } : {}) }), 'Tenant connected.')}>Approve</button>
                <button className="btn btn-sm" disabled={busy} onClick={() => void run(() => apiPatch(`/api/tenant-links/${l.id}`, { action: 'reject' }), 'Request rejected.')}>Reject</button>
              </div>
            </div>
          )
        })}
        {pending.some(l => l.requestType !== 'general' && !l.tenantId) && free.length === 0 && <p className="text-xs" style={muted}>Add a tenant under Tenants before approving an existing-tenant request.</p>}
      </section>

      <section className="panel p-4 space-y-3">
        <h2 className="panel-title">Connected tenants</h2>
        {connected.length === 0 && <p className="text-xs" style={muted}>None yet.</p>}
        {connected.map(l => (
          <div key={l.id} className="flex flex-wrap items-center gap-3 py-2" style={{ borderTop: '1px solid var(--border-light)' }}>
            <div className="flex-1 min-w-0 basis-full sm:basis-0">
              <p className="text-sm font-semibold">{tenantLabel(l.tenantId)}</p>
              <p className="text-xs" style={muted}>App account: {l.account?.name} · {l.account?.email}</p>
            </div>
            <Badge status="active">Connected</Badge>
            <button className="btn btn-sm" disabled={busy} onClick={() => {
              if (window.confirm('End this connection? The tenant keeps read-only access to earlier records.')) {
                void run(() => apiPatch(`/api/tenant-links/${l.id}`, { action: 'end' }), 'Connection ended.')
              }
            }}>End connection</button>
          </div>
        ))}
        {past.map(l => <p key={l.id} className="text-xs" style={muted}>Ended: {tenantLabel(l.tenantId)} ({l.account?.email})</p>)}
      </section>
    </div>
  )
}
