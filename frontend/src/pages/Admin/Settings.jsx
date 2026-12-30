import React, { useState, useEffect, useCallback } from 'react'
import { Navigate } from 'react-router-dom'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Table } from '../../components/ui/Badge'
import { Modal } from '../../components/ui/Modal'
import { Spinner, ErrorBanner } from '../../components/feedback/Spinner'
import { KEY_PROVIDERS, listKeys, updateKey } from '../../api/adminSettings'
import { can } from '../../utils/roles'
import Sources from './Sources'

/**
 * Admin Settings (FE-41): API Keys and Scraper Army tabs.
 *
 * - Admin only. Any other role is redirected away from /admin/settings.
 * - API Keys tab: masked display (sk-...xxxx) with an update / rotate form that
 *   calls PUT /admin/settings/keys and shows a masked confirmation.
 * - Scraper Army tab: see Sources.jsx.
 *
 * Secrets: a raw key exists only in the form field while it is being typed. It is
 * cleared as soon as the request finishes or the dialog closes, is never put in
 * any other state, and is never logged or rendered.
 */

const TABS = [
  { id: 'keys', label: 'API Keys' },
  { id: 'sources', label: 'Scraper Army' },
]

const MIN_KEY_LENGTH = 8

function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('auth_user'))
  } catch {
    return null
  }
}

function KeysTab() {
  const [keys, setKeys] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [usingMock, setUsingMock] = useState(false)
  const [editing, setEditing] = useState(null)
  const [secret, setSecret] = useState('')
  const [secretError, setSecretError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const result = await listKeys()
      setUsingMock(result.usedMock)
      setKeys(result.items)
    } catch (err) {
      setLoadError(err?.message || 'Could not load API keys.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const closeEdit = useCallback(() => {
    setEditing(null)
    setSecret('')
    setSecretError(null)
  }, [])

  function openEdit(provider) {
    setSecret('')
    setSecretError(null)
    setEditing(provider)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const value = secret.trim()
    if (value.length < MIN_KEY_LENGTH) {
      setSecretError(`Enter the new key (at least ${MIN_KEY_LENGTH} characters).`)
      return
    }
    setSubmitting(true)
    try {
      const result = await updateKey(editing.provider, value, { mock: usingMock })
      setKeys((prev) =>
        prev.map((k) => (k.provider === editing.provider ? { ...k, masked: result.masked } : k)),
      )
      setNotice({
        type: 'success',
        text: `${editing.label} key updated. Stored key: ${result.masked}`,
      })
      closeEdit()
    } catch (err) {
      setSecretError(err?.message || 'Could not update the key.')
    } finally {
      // The raw secret never outlives the request.
      setSecret('')
      setSubmitting(false)
    }
  }

  const rows = KEY_PROVIDERS.map((p) => ({
    ...p,
    masked: keys.find((k) => k.provider === p.provider)?.masked || 'Not set',
  }))

  return (
    <div>
      {notice && (
        <div
          role="status"
          style={{
            marginBottom: '12px',
            padding: '8px 12px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-primary-light)',
            color: 'var(--color-primary)',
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
        !loadError && (
          <Table headers={['Provider', 'Key', 'Action']}>
            {rows.map((row) => (
              <tr key={row.provider} style={{ borderBottom: '1px solid var(--color-border)' }}>
                <td style={{ padding: '12px 16px', fontWeight: 500 }}>{row.label}</td>
                <td style={{ padding: '12px 16px' }}>
                  <code>{row.masked}</code>
                </td>
                <td style={{ padding: '12px 16px' }}>
                  <Button
                    variant="secondary"
                    onClick={() => openEdit(row)}
                    aria-label={`Update ${row.label} key`}
                  >
                    Update key
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        )
      )}

      <Modal
        isOpen={Boolean(editing)}
        onClose={closeEdit}
        title={editing ? `Update ${editing.label} key` : 'Update key'}
      >
        <form
          onSubmit={handleSubmit}
          noValidate
          autoComplete="off"
          style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
        >
          <p style={{ fontSize: '13px', color: 'var(--color-text-muted)' }}>
            Paste the new key. It is sent once and only the masked form is shown afterwards.
          </p>
          <Input
            label="New key"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            value={secret}
            error={secretError}
            onChange={(e) => setSecret(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <Button variant="secondary" onClick={closeEdit}>
              Cancel
            </Button>
            <Button type="submit" isLoading={submitting}>
              Save key
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}

export default function SettingsPage({ currentUser }) {
  const me = currentUser || getStoredUser()
  const allowed = can(me?.role, 'manage_sources_budgets')
  const [tab, setTab] = useState('keys')

  if (!allowed) {
    return <Navigate to="/pipeline" replace />
  }

  return (
    <div style={{ padding: '32px' }}>
      <h1 style={{ fontSize: '22px', fontWeight: 600 }}>Admin Settings</h1>
      <p style={{ color: 'var(--color-text-muted)', fontSize: '14px', margin: '4px 0 16px' }}>
        Manage provider API keys and the scraper sources.
      </p>

      <div
        role="tablist"
        aria-label="Admin settings sections"
        style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--color-border)', marginBottom: '16px' }}
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => setTab(t.id)}
            style={{
              padding: '8px 16px',
              background: 'none',
              border: 'none',
              borderBottom:
                tab === t.id ? '2px solid var(--color-primary)' : '2px solid transparent',
              color: tab === t.id ? 'var(--color-primary)' : 'var(--color-text-muted)',
              fontWeight: 600,
              fontSize: '14px',
              cursor: 'pointer',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'keys' ? <KeysTab /> : <Sources />}
      </div>
    </div>
  )
}