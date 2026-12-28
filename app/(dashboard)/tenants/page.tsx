'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useApp } from '@/context/AppContext'
import { localDateInputValue, fmtK } from '@/lib/utils'
import Badge from '@/components/ui/Badge'
import Modal from '@/components/ui/Modal'
import { UserPlus, Search, ChevronRight, Mail, Phone } from 'lucide-react'

export default function TenantsPage() {
  const router = useRouter()
  const { tenants, payments, properties, units, addTenant, updateTenant, deleteTenant, showToast } = useApp()
  const [search,   setSearch]   = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [addOpen,  setAddOpen]  = useState(false)
  const [form, setForm] = useState({ name:'', unitId:'', unit:'', propertyId:'', propertyName:'', email:'', phone:'', nrc:'', sex:'male' as 'male' | 'female', leaseStart:'', leaseEnd:'' })
  const [editOpen, setEditOpen] = useState(false)
  const [editForm, setEditForm] = useState({ name:'', unit:'', rent:'', email:'', phone:'', nrc:'', sex:'male' as 'male' | 'female', leaseEnd:'' })
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deletePassword, setDeletePassword] = useState('')

  // Rare multi-tenant / multi-unit cases are allowed, so units are not restricted to
  // only currently vacant entries when assigning a new tenant.
  const filteredUnits = form.propertyId
    ? units.filter(u => u.propertyId === form.propertyId)
    : []

  const filtered = tenants.filter(t =>
    t.name.toLowerCase().includes(search.toLowerCase()) ||
    t.unit.toLowerCase().includes(search.toLowerCase()) ||
    t.propertyName.toLowerCase().includes(search.toLowerCase())
  )

  const tenantDetail = tenants.find(t => t.id === selected)
  const tenantDetailId = tenantDetail?.id
  const tenantPayments = payments.filter(p => p.tenantId === selected)
  const [rentTerms, setRentTerms] = useState({ dueDay: '', graceDays: '0', lateFeeAmount: '', lateFeeType: 'fixed' })
  const [termsBusy, setTermsBusy] = useState(false)
  const [documentTitle, setDocumentTitle] = useState('Lease agreement')
  const [documentFile, setDocumentFile] = useState<File | null>(null)
  const [documentBusy, setDocumentBusy] = useState(false)

  useEffect(() => {
    if (!tenantDetailId) return
    let active = true
    fetch(`/api/tenants/${tenantDetailId}/rent-terms`, { cache: 'no-store' })
      .then(async response => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to load rent terms.')
        if (active) setRentTerms({
          dueDay: data.dueDay == null ? '' : String(data.dueDay),
          graceDays: String(data.graceDays ?? 0),
          lateFeeAmount: data.lateFeeAmount == null ? '' : String(data.lateFeeAmount),
          lateFeeType: data.lateFeeType || 'fixed',
        })
      })
      .catch(error => { if (active) showToast('error', error instanceof Error ? error.message : 'Unable to load rent terms.') })
    return () => { active = false }
  }, [tenantDetailId, showToast])

  async function saveRentTerms() {
    if (!tenantDetail || termsBusy) return
    const dueDay = rentTerms.dueDay.trim() ? Number(rentTerms.dueDay) : null
    const fee = rentTerms.lateFeeAmount.trim() ? Number(rentTerms.lateFeeAmount) : null
    if ((dueDay !== null && (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28)) ||
        !Number.isInteger(Number(rentTerms.graceDays)) || Number(rentTerms.graceDays) < 0 || Number(rentTerms.graceDays) > 60 ||
        (fee !== null && (!Number.isFinite(fee) || fee < 0 || !rentTerms.lateFeeType))) {
      showToast('error', 'Check the rent due day, grace period and late fee.')
      return
    }
    setTermsBusy(true)
    try {
      const response = await fetch(`/api/tenants/${tenantDetail.id}/rent-terms`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dueDay, graceDays: Number(rentTerms.graceDays), lateFeeAmount: fee, lateFeeType: fee === null ? null : rentTerms.lateFeeType }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to save rent terms.')
      showToast('success', 'Rent terms saved.')
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to save rent terms.')
    } finally { setTermsBusy(false) }
  }

  async function uploadLeaseDocument() {
    if (!tenantDetail || !documentFile || documentBusy) return
    setDocumentBusy(true)
    try {
      const body = new FormData()
      body.set('tenantId', tenantDetail.id)
      body.set('title', documentTitle)
      body.set('file', documentFile)
      const response = await fetch('/api/tenant-documents', { method: 'POST', body })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to upload document.')
      showToast('success', 'Lease document uploaded for the tenant.')
      setDocumentFile(null)
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to upload document.')
    } finally { setDocumentBusy(false) }
  }

  async function handleAdd() {
    if (!form.name || !form.unitId) { showToast('error', 'Name and unit are required'); return }
    if (!form.propertyId) { showToast('error', 'Please select a property'); return }
    
    // Get rent from the selected unit
    const selectedUnit = units.find(u => u.id === form.unitId)
    if (!selectedUnit) { showToast('error', 'Selected unit not found'); return }
    
    if (!window.confirm(`Save ${form.name} as a new tenant?`)) return
    
    // Get current date for lease dates
    const today = new Date()
    const defaultLeaseStart = form.leaseStart || localDateInputValue(today)
    const oneYearLater = new Date(today)
    oneYearLater.setFullYear(oneYearLater.getFullYear() + 1)
    const defaultLeaseEnd = form.leaseEnd || localDateInputValue(oneYearLater)
    
    try {
      await addTenant({
        name: form.name, initials: form.name.split(' ').map(n=>n[0]).join('').toUpperCase().slice(0,2),
        unit: form.unit, propertyId: form.propertyId, propertyName: form.propertyName,
        rent: selectedUnit.rentAmount,
        leaseStart: defaultLeaseStart, leaseEnd: defaultLeaseEnd,
        status: 'active', email: form.email, phone: form.phone,
        nrc: form.nrc.toUpperCase(), sex: form.sex,
      })
      showToast('success', `${form.name} added as a tenant.`)
      setAddOpen(false)
      setForm({ name:'', unitId:'', unit:'', propertyId:'', propertyName:'', email:'', phone:'', nrc:'', sex:'male', leaseStart:'', leaseEnd:'' })
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : 'Unable to save tenant.')
    }
  }

  async function handleUpdateTenant(id: string) {
    if (!window.confirm(`Save changes for ${editForm.name}?`)) return
    try {
      await updateTenant(id, { name: editForm.name.trim(), rent: Number(editForm.rent), email: editForm.email.trim(), phone: editForm.phone.trim(), nrc: editForm.nrc.trim().toUpperCase(), sex: editForm.sex, leaseEnd: editForm.leaseEnd || localDateInputValue(new Date(new Date().setFullYear(new Date().getFullYear() + 1))) })
      showToast('success', `${editForm.name} updated.`)
      setEditOpen(false)
      setSelected(null)
    } catch (err) { showToast('error', err instanceof Error ? err.message : 'Unable to update tenant.') }
  }

  return (
    <div className="animate-fade-in">
      <div className="flex items-start justify-between gap-4 mb-6 flex-wrap">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>Tenants</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>{tenants.length} tenants · {tenants.filter(t=>t.status==='active').length} active leases</p>
        </div>
        <button className="btn-primary btn" onClick={() => setAddOpen(true)}><UserPlus size={13} /> Add tenant</button>
      </div>

      <div className="panel">
        <div className="panel-header">
          <span className="panel-title">Tenant directory</span>
          <div className="search-box">
            <Search size={13} style={{ color: 'var(--text-muted)' }} />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name or unit…" />
          </div>
        </div>
        <div className="scroll-panel">
        {filtered.map(t => (
          <div key={t.id}
            className="flex items-center gap-4 px-5 py-3.5 cursor-pointer transition-all"
            style={{ borderBottom: '1px solid var(--border-light)' }}
            onMouseEnter={e => (e.currentTarget.style.background = 'var(--bg-page)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
            onClick={() => setSelected(t.id)}>
            <div className="w-10 h-10 rounded-full flex items-center justify-center text-white text-xs font-bold flex-shrink-0"
                 style={{ background: 'var(--accent-primary)' }}>{t.initials}</div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t.name}</p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{t.unit} · {t.propertyName}</p>
            </div>
            <div className="text-xs hidden md:block" style={{ color: 'var(--text-muted)' }}>Lease to {t.leaseEnd}</div>
            <div className="flex flex-col items-end gap-1">
              <span className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{fmtK(t.rent)}/mo</span>
              <Badge status={t.status} />
            </div>
            <ChevronRight size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="text-center py-16" style={{ color: 'var(--text-muted)' }}>
            <p className="text-2xl mb-2">👤</p>
            <p className="text-sm font-medium">No tenants found</p>
          </div>
        )}
        </div>
      </div>

      {/* Tenant Detail Modal */}
      {tenantDetail && (
        <Modal open={!!selected} onClose={() => setSelected(null)} title={tenantDetail.name}
          footer={<>
            <button className="btn" onClick={() => setSelected(null)}>Close</button>
            <button className="btn" onClick={() => { setEditForm({ name: tenantDetail.name, unit: tenantDetail.unit, rent: String(tenantDetail.rent), email: tenantDetail.email || '', phone: tenantDetail.phone || '', nrc: tenantDetail.nrc || '', sex: tenantDetail.sex || 'male', leaseEnd: tenantDetail.leaseEnd }); setEditOpen(true) }}>Edit</button>
            <button className="btn btn-sm" onClick={() => { setDeletingId(tenantDetail.id); setDeletePassword(''); setDeleteConfirmOpen(true) }}>Delete</button>
          </>}>
          <div className="flex items-center gap-4 mb-5 pb-5" style={{ borderBottom: '1px solid var(--border-light)' }}>
            <div className="w-14 h-14 rounded-full flex items-center justify-center text-white text-lg font-bold flex-shrink-0"
                 style={{ background: 'var(--accent-primary)' }}>{tenantDetail.initials}</div>
            <div>
              <p className="font-bold text-base">{tenantDetail.name}</p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{tenantDetail.unit} · {tenantDetail.propertyName}</p>
              <Badge status={tenantDetail.status} className="mt-1" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 mb-5">
            {[
              ['Monthly rent', fmtK(tenantDetail.rent)],
              ['Lease end',    tenantDetail.leaseEnd],
              ['Phone',        tenantDetail.phone],
              ['Email',        tenantDetail.email],
              ['NRC',         tenantDetail.nrc],
              ['Sex',         tenantDetail.sex === 'male' ? 'Male' : 'Female'],
            ].map(([k,v]) => (
              <div key={k}>
                <p className="text-[10px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{k}</p>
                <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{v}</p>
              </div>
            ))}
          </div>
          <p className="text-xs font-bold mb-3" style={{ color: 'var(--text-primary)' }}>Payment history</p>
          {tenantPayments.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No payments recorded yet.</p>
          ) : tenantPayments.map(p => (
            <div key={p.id} className="flex items-center gap-3 py-2" style={{ borderBottom: '1px solid var(--border-light)' }}>
              <Badge status={p.status} className="flex-shrink-0" />
              <span className="text-xs flex-1">{fmtK(p.amount)} · {p.method}</span>
              <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{p.date}</span>
            </div>
          ))}
          <div className="mt-6 pt-5" style={{ borderTop: '1px solid var(--border-light)' }}>
            <p className="text-xs font-bold mb-3" style={{ color: 'var(--text-primary)' }}>Rent due date and late fee</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="field"><label className="field-label">Rent due day (1–28)</label><input type="number" min="1" max="28" className="field-input" placeholder="Not set" value={rentTerms.dueDay} onChange={e => setRentTerms(v => ({ ...v, dueDay: e.target.value }))} /></div>
              <div className="field"><label className="field-label">Grace days</label><input type="number" min="0" max="60" className="field-input" value={rentTerms.graceDays} onChange={e => setRentTerms(v => ({ ...v, graceDays: e.target.value }))} /></div>
              <div className="field"><label className="field-label">Late fee amount</label><input type="number" min="0" step="0.01" className="field-input" placeholder="Not set" value={rentTerms.lateFeeAmount} onChange={e => setRentTerms(v => ({ ...v, lateFeeAmount: e.target.value }))} /></div>
              <div className="field"><label className="field-label">Late fee type</label><select className="field-select" value={rentTerms.lateFeeType} onChange={e => setRentTerms(v => ({ ...v, lateFeeType: e.target.value }))}><option value="fixed">Fixed ZMW</option><option value="percentage">Percentage</option></select></div>
            </div>
            <p className="text-[10px] mb-3" style={{ color: 'var(--text-muted)' }}>Leave the due day or fee blank if it does not apply. Fees are displayed as calculated estimates; the system does not automatically charge tenants.</p>
            <button className="btn-primary btn" disabled={termsBusy} onClick={saveRentTerms}>{termsBusy ? 'Saving…' : 'Save rent terms'}</button>
          </div>
          <div className="mt-6 pt-5" style={{ borderTop: '1px solid var(--border-light)' }}>
            <p className="text-xs font-bold mb-3" style={{ color: 'var(--text-primary)' }}>Lease documents</p>
            <div className="field mb-3"><label className="field-label">Document title</label><input className="field-input" value={documentTitle} onChange={e => setDocumentTitle(e.target.value)} /></div>
            <div className="field mb-3"><label className="field-label">PDF file (max 10 MB)</label><input type="file" accept="application/pdf,.pdf" onChange={e => setDocumentFile(e.target.files?.[0] ?? null)} /></div>
            <button className="btn-primary btn" disabled={!documentFile || documentBusy} onClick={uploadLeaseDocument}>{documentBusy ? 'Uploading…' : 'Upload lease PDF'}</button>
          </div>
        </Modal>
      )}

        {/* Edit Tenant Modal */}
        <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit tenant"
          footer={<><button className="btn" onClick={() => setEditOpen(false)}>Cancel</button><button className="btn-primary btn" onClick={() => { if (selected) handleUpdateTenant(selected) }}>Save changes</button></>}>
          <div className="grid grid-cols-2 gap-4">
            <div className="field col-span-2"><label className="field-label">Full name *</label><input className="field-input" value={editForm.name} onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Assigned unit</label><input className="field-input" value={editForm.unit} readOnly disabled /><p className="text-[10px] mt-1" style={{ color: 'var(--text-muted)' }}>Unit reassignment is not available here to protect the tenant-unit link.</p></div>
            <div className="field"><label className="field-label">Monthly rent (ZMW) *</label><input type="number" className="field-input" value={editForm.rent} onChange={e => setEditForm(f => ({ ...f, rent: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Phone</label><input className="field-input" value={editForm.phone} onChange={e => setEditForm(f => ({ ...f, phone: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Sex</label><select className="field-select" value={editForm.sex} onChange={e => setEditForm(f => ({ ...f, sex: e.target.value as 'male' | 'female' }))}><option value="male">Male</option><option value="female">Female</option></select></div>
            <div className="field col-span-2"><label className="field-label">Email</label><input className="field-input" value={editForm.email} onChange={e => setEditForm(f => ({ ...f, email: e.target.value }))} /></div>
            <div className="field col-span-2"><label className="field-label">NRC</label><input className="field-input" value={editForm.nrc} onChange={e => setEditForm(f => ({ ...f, nrc: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Lease end</label><input type="date" className="field-input" value={editForm.leaseEnd} onChange={e => setEditForm(f => ({ ...f, leaseEnd: e.target.value }))} /></div>
          </div>
        </Modal>

      {/* Add Tenant Modal */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add New Tenant" size="lg"
        footer={<><button className="btn" onClick={() => setAddOpen(false)}>Cancel</button><button className="btn-primary btn" onClick={handleAdd} disabled={properties.length === 0}>Add tenant</button></>}>
        {properties.length === 0 ? (
          <div className="text-center py-8">
            <p className="text-sm mb-4" style={{ color: 'var(--text-secondary)' }}>You need to add at least one property before adding tenants.</p>
            <button className="btn-primary btn" onClick={() => { setAddOpen(false); router.push('/properties') }}>Go to Properties</button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4">
            <div className="field col-span-2"><label className="field-label">Full name *</label><input className="field-input" placeholder="e.g. Jane Smith" value={form.name} onChange={e => setForm(f=>({...f,name:e.target.value}))} /></div>
            
            <div className="field">
              <label className="field-label">Property *</label>
              <select 
                className="field-select" 
                value={form.propertyId} 
                onChange={e => { 
                  const p = properties.find(x => x.id === e.target.value); 
                  if (p) {
                    setForm(f => ({
                      ...f,
                      propertyId: e.target.value,
                      propertyName: p.name,
                      unitId: '', // Reset unit when property changes
                      unit: ''
                    }))
                  }
                }}
              >
                <option value="">Select property...</option>
                {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>

            <div className="field">
              <label className="field-label">Unit *</label>
              <select 
                className="field-select" 
                value={form.unitId} 
                onChange={e => { 
                  const selectedUnit = units.find(u => u.id === e.target.value);
                  if (selectedUnit) {
                    const property = properties.find(p => p.id === selectedUnit.propertyId);
                    setForm(f => ({
                      ...f,
                      unitId: selectedUnit.id,
                      unit: selectedUnit.unitName,
                      propertyId: selectedUnit.propertyId,
                      propertyName: property?.name || ''
                    }))
                  }
                }}
                disabled={!form.propertyId}
              >
                <option value="">
                  {!form.propertyId ? 'Select property first...' : 
                   filteredUnits.length === 0 ? 'No vacant units available' : 
                   'Select unit...'}
                </option>
                {filteredUnits.map(u => (
                  <option key={u.id} value={u.id}>
                    {u.unitName} {u.unitNumber ? `(${u.unitNumber})` : ''} - {fmtK(u.rentAmount)}/mo
                  </option>
                ))}
              </select>
              {form.propertyId && filteredUnits.length === 0 && (
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                  No units are available in this property yet. <button className="text-blue-500 hover:underline" onClick={() => { setAddOpen(false); router.push('/properties') }}>Create units</button> for this property.
                </p>
              )}
            </div>

            <div className="field"><label className="field-label">Phone</label><input className="field-input" placeholder="0977 000 000" value={form.phone} onChange={e => setForm(f=>({...f,phone:e.target.value}))} /></div>
            <div className="field"><label className="field-label">Sex *</label><select className="field-select" value={form.sex} onChange={e => setForm(f => ({ ...f, sex: e.target.value as 'male' | 'female' }))}><option value="male">Male</option><option value="female">Female</option></select></div>
            <div className="field col-span-2"><label className="field-label">Email</label><input type="email" className="field-input" placeholder="tenant@example.com" value={form.email} onChange={e => setForm(f=>({...f,email:e.target.value}))} /></div>
            <div className="field col-span-2"><label className="field-label">NRC *</label><input className="field-input" placeholder="830285/10/1" value={form.nrc} onChange={e => setForm(f => ({ ...f, nrc: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Lease start</label><input type="date" className="field-input" value={form.leaseStart} onChange={e => setForm(f=>({...f,leaseStart:e.target.value}))} /></div>
            <div className="field"><label className="field-label">Lease end</label><input type="date" className="field-input" value={form.leaseEnd} onChange={e => setForm(f=>({...f,leaseEnd:e.target.value}))} /></div>
          </div>
        )}
      </Modal>

      <Modal open={deleteConfirmOpen} onClose={() => { setDeleteConfirmOpen(false); setDeletingId(null); setDeletePassword('') }} title="Confirm delete" size="sm"
        footer={<>
          <button className="btn" onClick={() => { setDeleteConfirmOpen(false); setDeletingId(null); setDeletePassword('') }}>Cancel</button>
          <button className="btn-primary btn" onClick={async () => {
            if (!deletingId) return
            if (!deletePassword) { showToast('error', 'Enter your password to confirm.'); return }
            const name = tenants.find(t => t.id === deletingId)?.name ?? 'this tenant'
            if (!window.confirm(`Delete ${name} permanently?`)) return
            try {
              await deleteTenant(deletingId, deletePassword)
              showToast('success', `${name} removed.`)
              setDeleteConfirmOpen(false)
              setDeletingId(null)
              setDeletePassword('')
              setSelected(null)
            } catch (err) { showToast('error', err instanceof Error ? err.message : 'Unable to delete tenant.') }
          }}>Delete</button>
        </>}
      >
        <div className="space-y-3">
          <p className="text-sm">This action will remove the tenant and related records. Enter your account password to confirm.</p>
          <div className="field">
            <label className="field-label">Password *</label>
            <input className="field-input" type="password" value={deletePassword} onChange={e => setDeletePassword(e.target.value)} />
          </div>
        </div>
      </Modal>
    </div>
  )
}
