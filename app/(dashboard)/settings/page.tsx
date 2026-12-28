'use client'
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '@/context/AppContext'
import { User, Shield, Bell, Settings2, Camera, CreditCard, Plus, Trash2 } from 'lucide-react'

type Destination = {
  id?: string
  type: 'manual' | 'automated'
  provider: string
  accountName: string
  accountNumber: string
  instructions: string
}

const PROVIDERS = ['Airtel Money', 'MTN MoMo', 'Zamtel Kwacha', 'Bank Transfer', 'Direct Deposit', 'Bank', 'Cash']

function Toggle({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <button onClick={onChange}
      className="relative w-10 h-6 rounded-full transition-all cursor-pointer border-0 flex-shrink-0"
      style={{ background: checked ? 'var(--accent-primary)' : 'var(--border-medium)' }}>
      <span className="absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all"
            style={{ left: checked ? '18px' : '2px' }} />
    </button>
  )
}

const emptyDestination: Destination = {
  type: 'manual', provider: 'Airtel Money',
  accountName: '', accountNumber: '', instructions: '',
}

function PaymentDestinationSettings() {
  const { showToast } = useApp()
  const [collectionMode, setCollectionMode] = useState('direct')
  const [destinations, setDestinations] = useState<Destination[]>([])
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Destination>({ ...emptyDestination })

  const load = useCallback(async () => {
    try {
      const [settingsResponse, destinationsResponse] = await Promise.all([
        fetch('/api/payment-settings', { cache: 'no-store' }),
        fetch('/api/payment-destinations', { cache: 'no-store' }),
      ])
      const settings = await settingsResponse.json()
      const destinationData = await destinationsResponse.json()
      if (!settingsResponse.ok) throw new Error(settings.error || 'Unable to load payment settings.')
      if (!destinationsResponse.ok) throw new Error(destinationData.error || 'Unable to load payment destinations.')
      setCollectionMode(settings.collectionMode ?? 'direct')
      setDestinations(destinationData.destinations ?? [])
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to load payment settings.')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    const timer = setTimeout(load, 0)
    return () => clearTimeout(timer)
  }, [load])

  async function saveCollectionMode(value: string) {
    setCollectionMode(value)
    try {
      const response = await fetch('/api/payment-settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collectionMode: value }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to save payment settings.')
      showToast('success', 'Collection method saved.')
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to save payment settings.')
    }
  }

  async function saveDestination(destination: Destination) {
    if (!destination.accountName.trim()) { showToast('error', 'Enter the account holder name.'); return }
    if (destination.provider !== 'Cash' && !destination.accountNumber.trim()) {
      showToast('error', 'Enter the mobile or bank account number.'); return
    }
    setSavingId(destination.id ?? 'new')
    try {
      const editingExisting = Boolean(destination.id)
      const response = await fetch(editingExisting ? `/api/payment-destinations/${destination.id}` : '/api/payment-destinations', {
        method: editingExisting ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(destination),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to save the destination.')
      showToast('success', editingExisting ? 'Destination updated.' : 'Destination added.')
      setDraft({ ...emptyDestination })
      await load()
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to save the destination.')
    } finally {
      setSavingId(null)
    }
  }

  async function removeDestination(id: string) {
    if (!window.confirm('Remove this payment destination? Tenants will no longer see it.')) return
    try {
      const response = await fetch(`/api/payment-destinations/${id}`, { method: 'DELETE' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to remove the destination.')
      showToast('success', 'Destination removed.')
      await load()
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to remove the destination.')
    }
  }

  const providerNeedsMobile = ['Airtel Money', 'MTN MoMo', 'Zamtel Kwacha'].includes(draft.provider)

  return (
    <div className="panel mb-5">
      <div className="panel-header"><CreditCard size={14} style={{ color: 'var(--accent-primary)' }} /><span className="panel-title">Tenant payment destinations</span></div>
      <div className="p-3 sm:p-5 space-y-5">
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          These bank and mobile-money details are shown to tenants beside each invoice. Manual destinations display pay-then-submit instructions; automated ones are reserved for gateway-connected providers.
        </p>
        <div className="field">
          <label className="field-label">Collection method</label>
          <select className="field-select" value={collectionMode} onChange={e => saveCollectionMode(e.target.value)} disabled={loading}>
            <option value="direct">Direct to my account</option>
            <option value="pamodzi">Through Pamodzi (provider setup required)</option>
          </select>
        </div>

        {destinations.length > 0 && (
          <div className="space-y-3">
            {destinations.map(destination => (
              <div key={destination.id} className="rounded-xl p-3 space-y-2" style={{ background: 'var(--bg-page)' }}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-sm font-bold">{destination.provider}{destination.type === 'automated' ? ' · automated' : ''}</p>
                  <div className="flex items-center gap-2">
                    <button className="btn btn-sm" onClick={() => setDraft({ ...destination })}>Edit</button>
                    <button className="btn btn-sm" onClick={() => removeDestination(destination.id!)}><Trash2 size={13} /></button>
                  </div>
                </div>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{destination.accountName} · {destination.accountNumber}</p>
                {destination.instructions && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{destination.instructions}</p>}
              </div>
            ))}
          </div>
        )}

        <div className="space-y-3 pt-1" style={{ borderTop: '1px solid var(--border-light)' }}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="field">
              <label className="field-label">Destination type *</label>
              <select className="field-select" value={draft.type} onChange={e => setDraft(current => ({ ...current, type: e.target.value as Destination['type'] }))}>
                <option value="manual">Manual (tenant pays and submits proof)</option>
                <option value="automated" disabled={!['Airtel Money', 'MTN MoMo'].includes(draft.provider)}>Automated (gateway-connected provider)</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">Provider / bank *</label>
              <select className="field-select" value={draft.provider} onChange={e => setDraft(current => ({ ...current, provider: e.target.value }))}>
                {PROVIDERS.map(provider => <option key={provider} value={provider}>{provider}</option>)}
              </select>
            </div>
            <div className="field">
              <label className="field-label">Account holder name *</label>
              <input className="field-input" value={draft.accountName} onChange={e => setDraft(current => ({ ...current, accountName: e.target.value }))} />
            </div>
            <div className="field">
              <label className="field-label">{draft.provider === 'Cash' ? 'Reference note (optional)' : providerNeedsMobile ? 'Mobile number *' : 'Account number *'}</label>
              <input className="field-input" value={draft.accountNumber} onChange={e => setDraft(current => ({ ...current, accountNumber: e.target.value }))} placeholder={providerNeedsMobile ? 'e.g. 0971234567 or +260971234567' : 'e.g. 0123456789012'} />
              {providerNeedsMobile && <p className="text-[10px] mt-1" style={{ color: 'var(--text-muted)' }}>MTN uses 096/076/075, Airtel 097/077, Zamtel 095/075 prefixes.</p>}
            </div>
          </div>
          <div className="field">
            <label className="field-label">Instructions for tenants (optional)</label>
            <textarea className="field-input" rows={3} value={draft.instructions} onChange={e => setDraft(current => ({ ...current, instructions: e.target.value }))} placeholder="Add any reference or payment instructions." />
          </div>
          <div className="flex items-center gap-2">
            <button className="btn-primary btn" onClick={() => saveDestination(draft)} disabled={loading || savingId === (draft.id ?? 'new')}>
              {savingId === (draft.id ?? 'new') ? 'Saving…' : draft.id ? 'Update destination' : 'Add destination'}
            </button>
            {draft.id && <button className="btn" onClick={() => setDraft({ ...emptyDestination })}><Plus size={13} /> New destination</button>}
          </div>
        </div>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          Automated collection is not activated by selecting it here. A licensed payment partner and verified settlement setup are required first.
        </p>
      </div>
    </div>
  )
}

export default function SettingsPage() {
  const { user, darkMode, toggleDark } = useApp()
  function handleToggleDarkMode() {
    if (!window.confirm('Save this theme preference change?')) return
    toggleDark()
  }
  return (
    <div className="animate-fade-in max-w-4xl">
      <div className="flex items-start justify-between gap-4 mb-6 flex-wrap">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>Settings</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>Account, notifications & system preferences</p>
        </div>
        <button className="btn-primary btn" disabled title="Profile settings are not connected yet"> Save changes</button>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Profile */}
        <div>
          <div className="panel mb-5">
            <div className="panel-header"><User size={14} style={{ color: 'var(--accent-primary)' }} /><span className="panel-title">Profile information</span></div>
            <div className="p-3 sm:p-5">
              <div className="flex items-center gap-4 mb-5 pb-5" style={{ borderBottom: '1px solid var(--border-light)' }}>
                <div className="w-14 h-14 rounded-full flex items-center justify-center text-white text-xl font-bold flex-shrink-0 relative"
                     style={{ background: 'var(--accent-primary)' }}>
                  {user.initials}
                  <button disabled title="Photo upload is not configured"
                    className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full flex items-center justify-center text-white"
                    style={{ background: 'var(--accent-primary)', border: '2px solid var(--bg-surface)' }}>
                    <Camera size={10} />
                  </button>
                </div>
                <div>
                  <p className="font-bold">{user.name}</p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{user.role} · {user.location}</p>
                </div>
              </div>
              <div className="space-y-4">
                {[
                  ['Full name', 'text', user.name],
                  ['Email', 'email', user.email],
                  ['Phone', 'tel', user.phone],
                  ['Company / Entity', 'text', user.company],
                ].map(([label, type, val]) => (
                  <div key={label} className="field">
                    <label className="field-label">{label}</label>
                    <input type={type} defaultValue={val} className="field-input" disabled />
                  </div>
                ))}
              </div>
            </div>
          </div>
          {/* Security */}
          <div className="panel">
            <div className="panel-header"><Shield size={14} style={{ color: 'var(--accent-primary)' }} /><span className="panel-title">Security</span></div>
            <div className="p-3 sm:p-5 space-y-4">
              {['Current password','New password','Confirm new password'].map(label => (
                <div key={label} className="field">
                  <label className="field-label">{label}</label>
                  <input type="password" placeholder="••••••••" className="field-input" disabled />
                </div>
              ))}
              <button className="btn" disabled title="Password changes are not configured">Update password</button>
            </div>
          </div>
        </div>
        <div>
          <PaymentDestinationSettings />
          {/* Notifications */}
          <div className="panel mb-5">
            <div className="panel-header"><Bell size={14} style={{ color: 'var(--accent-primary)' }} /><span className="panel-title">Notifications</span></div>
            <div className="p-3 sm:p-5">
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                Email and SMS delivery, notification preferences, and monthly digests are not connected yet.
              </p>
            </div>
          </div>
          {/* System */}
          <div className="panel">
            <div className="panel-header"><Settings2 size={14} style={{ color: 'var(--accent-primary)' }} /><span className="panel-title">System preferences</span></div>
            <div className="p-3 sm:p-5 space-y-4">
              <div className="flex items-center justify-between py-1">
                <div>
                  <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Dark mode</p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>Toggle between light and dark theme</p>
                </div>
                <Toggle checked={darkMode} onChange={handleToggleDarkMode} />
              </div>
              {[
                { label:'Currency', opts:['ZMW — Zambian Kwacha (K)','USD — US Dollar ($)'] },
                { label:'Date format', opts:['DD MMM YYYY','MM/DD/YYYY','YYYY-MM-DD'] },
              ].map(({ label, opts }) => (
                <div key={label} className="field">
                  <label className="field-label">{label}</label>
                  <select className="field-select" disabled>{opts.map(o=><option key={o}>{o}</option>)}</select>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
