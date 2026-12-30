import React, { useState, useCallback, useEffect } from 'react'
import { Button } from '../../components/ui/Button'
import { Input, Select } from '../../components/ui/Input'
import { Badge, Table } from '../../components/ui/Badge'
import { Modal } from '../../components/ui/Modal'
import { Spinner, ErrorBanner } from '../../components/feedback/Spinner'
import { listUsers, createUser, updateUser } from '../../api/users'
import { ROLES, can } from '../../utils/roles'

/**
 * Admin Users and Roles Management (FE-30).
 *
 * - Admin-only: any other role sees a 403 No Access page.
 * - Table of team members with role dropdown and active/inactive switch.
 * - Create user form (modal) with validation.
 * - An admin cannot deactivate their own account.
 *
 * Everything goes through src/api/users.js: the list (GET /users), creating a
 * user (POST /users) and role / active changes (PATCH /users/{id}). It uses the
 * same mock / fallback pattern as the Error Center: VITE_USE_MOCKS=true (or the
 * backend being unavailable) shows sample data with a banner, and changes then
 * stay local. With a real backend, every write error is shown to the admin.
 */

const ROLE_OPTIONS = [
  { value: ROLES.ADMIN, label: 'Admin' },
  { value: ROLES.RESEARCHER, label: 'Researcher' },
  { value: ROLES.CAMPAIGN_MANAGER, label: 'Campaign Manager' },
  { value: ROLES.DEVELOPER, label: 'Developer' },
]

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('auth_user'))
  } catch {
    return null
  }
}

function NoAccess() {
  return (
    <div role="alert" style={{ padding: '48px', textAlign: 'center' }}>
      <h2 style={{ fontSize: '24px', fontWeight: 600 }}>403 - No Access</h2>
      <p style={{ color: 'var(--color-text-muted)', marginTop: '8px' }}>
        Only administrators can manage users and roles.
      </p>
    </div>
  )
}

function ActiveSwitch({ checked, disabled, label, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      title={disabled ? 'You cannot deactivate your own account' : undefined}
      onClick={onChange}
      style={{
        width: '40px',
        height: '22px',
        borderRadius: '999px',
        border: 'none',
        padding: '2px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: checked ? 'flex-end' : 'flex-start',
        backgroundColor: checked ? 'var(--color-primary)' : 'var(--color-border)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span
        style={{ width: '18px', height: '18px', borderRadius: '50%', backgroundColor: '#ffffff' }}
      />
    </button>
  )
}

const EMPTY_FORM = { name: '', email: '', role: ROLES.RESEARCHER }

export default function UsersPage({ currentUser }) {
  const me = currentUser || getStoredUser()
  const allowed = can(me?.role, 'manage_users')
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [usingMock, setUsingMock] = useState(false)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [errors, setErrors] = useState({})
  const [notice, setNotice] = useState(null)
  const [pendingId, setPendingId] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  const closeCreate = useCallback(() => setIsCreateOpen(false), [])

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const result = await listUsers()
      setUsingMock(result.usedMock)
      setUsers(result.items)
    } catch (err) {
      setLoadError(err?.message || 'Could not load users.')
    } finally {
      setLoading(false)
    }
  }, [])

  // Only admins load data; everyone else gets the 403 page without any request.
  useEffect(() => {
    if (allowed) load()
    else setLoading(false)
  }, [allowed, load])

  if (!allowed) {
    return <NoAccess />
  }

  function isSelf(user) {
    if (!me) return false
    const sameEmail =
      Boolean(me.email) && user.email.trim().toLowerCase() === String(me.email).trim().toLowerCase()
    return user.id === me.id || sameEmail
  }

  function openCreate() {
    setForm(EMPTY_FORM)
    setErrors({})
    setIsCreateOpen(true)
  }

  function validate() {
    const next = {}
    if (!form.name.trim()) next.name = 'Name is required'
    if (!form.email.trim()) next.email = 'Email is required'
    else if (!EMAIL_RE.test(form.email.trim())) next.email = 'Enter a valid email address'
    else if (users.some((u) => u.email.toLowerCase() === form.email.trim().toLowerCase())) {
      next.email = 'A user with this email already exists'
    }
    return next
  }

  async function handleCreate(e) {
    e.preventDefault()
    const found = validate()
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setSubmitting(true)
    try {
      const created = await createUser(
        { name: form.name.trim(), email: form.email.trim(), role: form.role },
        { mock: usingMock },
      )
      setUsers((prev) => [...prev, created])
      setNotice({ type: 'success', text: `Created ${created.name}.` })
      setIsCreateOpen(false)
    } catch (err) {
      if (err?.status === 409) {
        setErrors({ email: 'A user with this email already exists' })
      } else {
        setErrors({ form: err?.message || 'Could not create user.' })
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function applyUpdate(user, patch, successText) {
    setPendingId(user.id)
    try {
      const updated = await updateUser(user.id, patch, { mock: usingMock })
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, ...updated } : u)))
      setNotice({ type: 'success', text: successText })
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Could not update user.' })
    } finally {
      setPendingId(null)
    }
  }

  function handleRoleChange(user, role) {
    if (role === user.role) return
    applyUpdate(user, { role }, 'Role updated.')
  }

  function handleToggleActive(user) {
    if (isSelf(user) && user.is_active) {
      setNotice({ type: 'error', text: 'You cannot deactivate your own account.' })
      return
    }
    applyUpdate(
      user,
      { is_active: !user.is_active },
      `${user.name} ${user.is_active ? 'deactivated' : 'activated'}.`,
    )
  }

  return (
    <div style={{ padding: '32px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '16px',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 600 }}>Users &amp; Roles</h1>
          <p style={{ color: 'var(--color-text-muted)', fontSize: '14px', marginTop: '4px' }}>
            Manage team members, role assignments and account status.
          </p>
        </div>
        <Button onClick={openCreate}>+ Create User</Button>
      </div>

      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          style={{
            marginBottom: '12px',
            padding: '8px 12px',
            borderRadius: 'var(--radius-md)',
            backgroundColor:
              notice.type === 'error' ? 'var(--color-score-low-bg)' : 'var(--color-primary-light)',
            color: notice.type === 'error' ? 'var(--color-score-low)' : 'var(--color-primary)',
            fontSize: '13px',
          }}
        >
          {notice.text}
        </div>
      )}

      {usingMock && (
        <div
          role="status"
          style={{
            marginBottom: '12px',
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            fontSize: '13px',
            backgroundColor: 'var(--color-primary-light)',
            color: 'var(--color-primary)',
          }}
        >
          Showing sample data because mock mode is on or the backend could not be reached.
        </div>
      )}

      {loadError && <ErrorBanner message={loadError} onRetry={load} />}

      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '48px' }}>
          <Spinner />
        </div>
      ) : (
      <Table headers={['Name', 'Email', 'Role', 'Status', 'Active']}>
        {users.map((user) => {
          const self = isSelf(user)
          return (
            <tr key={user.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
              <td style={{ padding: '12px 16px', fontWeight: 500 }}>
                {user.name}
                {self && (
                  <span style={{ marginLeft: '8px' }}>
                    <Badge variant="info">You</Badge>
                  </span>
                )}
              </td>
              <td style={{ padding: '12px 16px' }}>{user.email}</td>
              <td style={{ padding: '12px 16px', minWidth: '180px' }}>
                <Select
                  aria-label={`Role for ${user.name}`}
                  value={user.role}
                  options={ROLE_OPTIONS}
                  disabled={pendingId === user.id}
                  onChange={(e) => handleRoleChange(user, e.target.value)}
                />
              </td>
              <td style={{ padding: '12px 16px' }}>
                <Badge variant={user.is_active ? 'success' : 'danger'}>
                  {user.is_active ? 'Active' : 'Inactive'}
                </Badge>
              </td>
              <td style={{ padding: '12px 16px' }}>
                <ActiveSwitch
                  checked={user.is_active}
                  disabled={(self && user.is_active) || pendingId === user.id}
                  label={`${user.is_active ? 'Deactivate' : 'Activate'} ${user.name}`}
                  onChange={() => handleToggleActive(user)}
                />
              </td>
            </tr>
          )
        })}
      </Table>
      )}

      <Modal isOpen={isCreateOpen} onClose={closeCreate} title="Create User">
        <form onSubmit={handleCreate} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <Input
            label="Full name"
            value={form.name}
            error={errors.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <Input
            label="Email"
            type="email"
            value={form.email}
            error={errors.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          <Select
            label="Role"
            value={form.role}
            options={ROLE_OPTIONS}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
          />
          {errors.form && (
            <div role="alert" style={{ color: 'var(--color-danger)', fontSize: '13px' }}>
              {errors.form}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <Button variant="secondary" onClick={closeCreate}>
              Cancel
            </Button>
            <Button type="submit" isLoading={submitting}>
              Create
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}