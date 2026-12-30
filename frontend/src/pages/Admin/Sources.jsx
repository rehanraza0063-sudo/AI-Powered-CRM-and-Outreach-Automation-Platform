import React, { useState, useEffect, useCallback } from 'react'
import { Button } from '../../components/ui/Button'
import { Badge, Table } from '../../components/ui/Badge'
import { Spinner, ErrorBanner, EmptyState } from '../../components/feedback/Spinner'
import { listSources, setSourceStatus, runSourceTest } from '../../api/adminSettings'

/**
 * Scraper Army panel (FE-41), shown as a tab inside Admin Settings.
 *
 * - Lists every scraper source with its status, concurrency and schedule.
 * - Pause / resume a source with a switch (PATCH /admin/sources/{key}).
 * - Trigger a manual test run (POST /admin/sources/{key}/test).
 *
 * Mock / fallback pattern is the same as Users & Roles: VITE_USE_MOCKS=true (or
 * the backend being unavailable) shows sample data with a banner and changes stay
 * local. With a real backend every error is shown.
 */

function StatusSwitch({ checked, disabled, label, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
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

export default function Sources() {
  const [sources, setSources] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [usingMock, setUsingMock] = useState(false)
  const [pendingKey, setPendingKey] = useState(null)
  const [testingKey, setTestingKey] = useState(null)
  const [testResults, setTestResults] = useState({})
  const [notice, setNotice] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const result = await listSources()
      setUsingMock(result.usedMock)
      setSources(result.items)
    } catch (err) {
      setLoadError(err?.message || 'Could not load scraper sources.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function handleToggle(source) {
    const nextStatus = source.status === 'active' ? 'paused' : 'active'
    setPendingKey(source.key)
    try {
      const updated = await setSourceStatus(source.key, nextStatus, { mock: usingMock })
      setSources((prev) => prev.map((s) => (s.key === source.key ? { ...s, ...updated } : s)))
      setNotice({
        type: 'success',
        text: `${source.name} ${nextStatus === 'active' ? 'resumed' : 'paused'}.`,
      })
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Could not update the source.' })
    } finally {
      setPendingKey(null)
    }
  }

  async function handleTest(source) {
    setTestingKey(source.key)
    setTestResults((prev) => {
      const next = { ...prev }
      delete next[source.key]
      return next
    })
    try {
      const result = await runSourceTest(source.key, { mock: usingMock })
      setTestResults((prev) => ({ ...prev, [source.key]: result }))
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [source.key]: { status: 'failed', message: err?.message || 'Test run failed.' },
      }))
    } finally {
      setTestingKey(null)
    }
  }

  return (
    <div>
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
        !loadError &&
        (sources.length === 0 ? (
          <EmptyState title="No scraper sources" message="No sources are registered yet." />
        ) : (
          <Table headers={['Source', 'Status', 'Concurrency', 'Schedule', 'Active', 'Test run']}>
            {sources.map((source) => {
              const active = source.status === 'active'
              const result = testResults[source.key]
              return (
                <tr key={source.key} style={{ borderBottom: '1px solid var(--color-border)' }}>
                  <td style={{ padding: '12px 16px', fontWeight: 500 }}>{source.name}</td>
                  <td style={{ padding: '12px 16px' }}>
                    <Badge variant={active ? 'success' : 'warning'}>
                      {active ? 'Active' : 'Paused'}
                    </Badge>
                  </td>
                  <td style={{ padding: '12px 16px' }}>{source.concurrency ?? '-'}</td>
                  <td style={{ padding: '12px 16px' }}>{source.schedule || '-'}</td>
                  <td style={{ padding: '12px 16px' }}>
                    <StatusSwitch
                      checked={active}
                      disabled={pendingKey === source.key}
                      label={`${active ? 'Pause' : 'Resume'} ${source.name}`}
                      onChange={() => handleToggle(source)}
                    />
                  </td>
                  <td style={{ padding: '12px 16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <Button
                        variant="secondary"
                        isLoading={testingKey === source.key}
                        onClick={() => handleTest(source)}
                        aria-label={`Run test for ${source.name}`}
                      >
                        Run test
                      </Button>
                      {result && (
                        <span role="status" style={{ fontSize: '13px' }}>
                          <Badge variant={result.status === 'ok' ? 'success' : 'danger'}>
                            {result.status === 'ok' ? 'Passed' : 'Failed'}
                          </Badge>{' '}
                          {result.message}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </Table>
        ))
      )}
    </div>
  )
}