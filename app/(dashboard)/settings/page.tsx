'use client'
import { useApp } from '@/context/AppContext'
import { useEffect, useState } from 'react'
import { User, Shield, Bell, Settings2, Camera } from 'lucide-react'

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


function PaymentDestinationSettings() {
  const [form, setForm] = useState({
    collection_mode: 'direct', destination_type: 'mobile_money',
    provider: '', account_name: '', account_number: '', instructions: '',
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let active = true
    fetch('/api/payment-settings', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Unable to load payment settings.')
        return response.json()
      })
      .then(data => { if (active) setForm(current => ({ ...current, ...data })) })
      .catch(() => { if (active) setMessage('Payment settings could not be loaded.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  async function save() {
    setSaving(true)
    setMessage('')
    try {
      const response = await fetch('/api/payment-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to save payment settings.')
      setMessage('Payment destination saved.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to save payment settings.')
    } finally {
      setSaving(false)
    }
  }

  const update = (key: keyof typeof form, value: string) => setForm(current => ({ ...current, [key]: value }))

  return (
    <div className="panel mb-5">
      <div className="panel-header"><Settings2 size={14} style={{ color: 'var(--accent-primary)' }} /><span className="panel-title">Tenant payment destination</span></div>
      <div className="p-3 sm:p-5 space-y-4">
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Add the bank or mobile money details tenants should use. Pamodzi will display these details alongside each issued invoice.
        </p>
        <div className="field">
          <label className="field-label">Collection method</label>
          <select className="field-select" value={form.collection_mode} onChange={e => update('collection_mode', e.target.value)}>
            <option value="direct">Direct to my account</option>
            <option value="pamodzi">Through Pamodzi (provider setup required)</option>
          </select>
        </div>
        <div className="field">
          <label className="field-label">Destination type</label>
          <select className="field-select" value={form.destination_type} onChange={e => update('destination_type', e.target.value)}>
            <option value="mobile_money">Mobile money</option>
            <option value="bank">Bank account</option>
          </select>
        </div>
        <div className="field">
          <label className="field-label">Provider / bank</label>
          <input className="field-input" value={form.provider} onChange={e => update('provider', e.target.value)} placeholder="e.g. MTN MoMo, Airtel Money, bank name" />
        </div>
        <div className="field">
          <label className="field-label">Account holder name</label>
          <input className="field-input" value={form.account_name} onChange={e => update('account_name', e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label">Account / mobile number</label>
          <input className="field-input" value={form.account_number} onChange={e => update('account_number', e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label">Instructions for tenants (optional)</label>
          <textarea className="field-input" rows={3} value={form.instructions} onChange={e => update('instructions', e.target.value)} placeholder="Add any reference or payment instructions." />
        </div>
        {message && <p className="text-xs" role="status" style={{ color: 'var(--text-secondary)' }}>{message}</p>}
        <button className="btn-primary btn" onClick={save} disabled={loading || saving}>
          {loading ? 'Loading…' : saving ? 'Saving…' : 'Save payment destination'}
        </button>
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
                { label:'Late fee policy', opts:['Auto-charge after 5 days','Auto-charge after 7 days','Manual only'] },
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
