import React, { useEffect, useState } from 'react'
import { Badge, Table } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Input, Select } from '../../components/ui/Input'
import { Spinner, EmptyState, ErrorBanner } from '../../components/feedback/Spinner'
import { listContacts, DEFAULT_PAGE_SIZE } from '../../api/contacts'

const SEARCH_DEBOUNCE_MS = 300

const PAGE_SIZE_OPTIONS = [10, 25, 50].map((n) => ({ value: n, label: `${n} per page` }))

const STATUS_OPTIONS = [
  { value: 'all', label: 'All statuses' },
  { value: 'valid', label: 'Valid' },
  { value: 'risky', label: 'Risky' },
]

const TABLE_HEADERS = ['Name', 'Role / Title', 'Company', 'Verified Email', 'Phone', 'LinkedIn', 'Last Verified']

const STATUS_BADGES = {
  valid: { label: 'Valid', variant: 'success' },
  deliverable: { label: 'Valid', variant: 'success' },
  risky: { label: 'Risky', variant: 'warning' },
  catch_all: { label: 'Catch-all', variant: 'warning' },
  undeliverable: { label: 'Undeliverable', variant: 'danger' },
  invalid: { label: 'Invalid', variant: 'danger' },
  failed: { label: 'Failed', variant: 'danger' },
  unknown: { label: 'Unverified', variant: 'neutral' },
}

const PAGE_CSS = `
.hc-row { border-bottom: 1px solid var(--color-border); }
.hc-row:last-child { border-bottom: none; }
.hc-row:hover { background: var(--color-bg-subtle); }
.hc-td { padding: 12px 16px; vertical-align: middle; }
.hc-strong { font-weight: 600; }
.hc-email { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; word-break: break-all; }
.hc-link { color: var(--color-primary); font-weight: 500; text-decoration: none; }
.hc-link:hover { text-decoration: underline; }
.hc-page {
  min-width: 34px; padding: 6px 10px; cursor: pointer; font-size: 13px;
  background: var(--color-bg-surface); color: var(--color-text-main);
  border: 1px solid var(--color-border); border-radius: var(--radius-md);
}
.hc-page[aria-current="page"] { background: var(--color-primary); border-color: var(--color-primary); color: #ffffff; font-weight: 600; }
.hc-page:disabled { cursor: not-allowed; opacity: 0.6; }
`

function display(value) {
  return value !== null && value !== undefined && value !== '' ? String(value) : '—'
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

// Contact data comes from scraped sources, so only plain http(s) links are ever rendered.
function safeLinkedInUrl(value) {
  if (!value) return null
  try {
    const url = new URL(String(value).trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

function getPageItems(page, totalPages) {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1)
  const items = [1]
  const start = Math.max(2, page - 1)
  const end = Math.min(totalPages - 1, page + 1)
  if (start > 2) items.push('gap-left')
  for (let p = start; p <= end; p += 1) items.push(p)
  if (end < totalPages - 1) items.push('gap-right')
  items.push(totalPages)
  return items
}

function VerificationBadge({ status }) {
  const config = STATUS_BADGES[status] || STATUS_BADGES.unknown
  return <Badge variant={config.variant}>{config.label}</Badge>
}

function LinkedInLink({ url, name }) {
  const href = safeLinkedInUrl(url)
  if (!href) return '—'
  return (
    <a
      className="hc-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`LinkedIn profile of ${display(name)} (opens in a new tab)`}
    >
      View profile
    </a>
  )
}

export function ContactsTable({ contacts = [], busy = false }) {
  return (
    <div
      role="region"
      aria-label="HR contacts table (scrollable)"
      aria-busy={busy}
      style={{ opacity: busy ? 0.55 : 1, transition: 'opacity 0.15s ease' }}
    >
      <Table headers={TABLE_HEADERS}>
        {contacts.map((contact) => (
          <tr key={contact.id} className="hc-row">
            <td className="hc-td hc-strong">{display(contact.name)}</td>
            <td className="hc-td">{display(contact.role_title)}</td>
            <td className="hc-td">{display(contact.organization_name)}</td>
            <td className="hc-td">
              {contact.email ? (
                <div className="hc-email">
                  <span>{contact.email}</span>
                  <VerificationBadge status={contact.verification_status} />
                </div>
              ) : (
                '—'
              )}
            </td>
            <td className="hc-td">{display(contact.phone)}</td>
            <td className="hc-td">
              <LinkedInLink url={contact.linkedin_url} name={contact.name} />
            </td>
            <td className="hc-td">{formatDate(contact.last_verified_at)}</td>
          </tr>
        ))}
      </Table>
    </div>
  )
}

function Pagination({ page, totalPages, disabled, onPageChange }) {
  return (
    <nav
      aria-label="Contacts pagination"
      style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}
    >
      <Button variant="secondary" disabled={disabled || page <= 1} onClick={() => onPageChange(page - 1)}>
        Previous
      </Button>
      {getPageItems(page, totalPages).map((item) =>
        typeof item === 'number' ? (
          <button
            key={item}
            type="button"
            className="hc-page"
            aria-label={`Page ${item}`}
            aria-current={item === page ? 'page' : undefined}
            disabled={disabled}
            onClick={() => onPageChange(item)}
          >
            {item}
          </button>
        ) : (
          <span key={item} aria-hidden="true">
            …
          </span>
        )
      )}
      <Button variant="secondary" disabled={disabled || page >= totalPages} onClick={() => onPageChange(page + 1)}>
        Next
      </Button>
    </nav>
  )
}

export default function HRContactsPage() {
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [usingMock, setUsingMock] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  // Apply the typed search after a short pause, and go back to the first page.
  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === search) return undefined
    const timer = setTimeout(() => {
      setSearch(trimmed)
      setPage(1)
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput, search])

  // `cancelled` drops out-of-order responses from requests that are no longer current.
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    listContacts({ page, pageSize, search, verificationStatus: status })
      .then((result) => {
        if (cancelled) return
        setData(result)
        setUsingMock(result.usedMock)
        if (result.page !== page) setPage(result.page)
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Could not load contacts.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [page, pageSize, search, status, reloadKey])

  const items = data?.items ?? []
  const total = data?.total ?? 0
  const totalPages = data?.total_pages ?? 1
  const shownPage = data?.page ?? page
  const shownSize = data?.page_size ?? pageSize
  const firstShown = total === 0 ? 0 : (shownPage - 1) * shownSize + 1
  const lastShown = Math.min(shownPage * shownSize, total)
  const filtersActive = Boolean(searchInput.trim()) || Boolean(search) || status !== 'all'

  function clearFilters() {
    setSearchInput('')
    setSearch('')
    setStatus('all')
    setPage(1)
  }

  return (
    <div style={{ padding: '32px' }}>
      <style>{PAGE_CSS}</style>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '16px',
          flexWrap: 'wrap',
          marginBottom: '20px',
        }}
      >
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 600 }}>HR Contacts Directory</h1>
          <p style={{ fontSize: '14px', color: 'var(--color-text-muted)', marginTop: '4px' }}>
            Verified HR and recruiter contacts collected through enrichment.
          </p>
        </div>
        <Button variant="secondary" disabled={loading} onClick={() => setReloadKey((key) => key + 1)}>
          Refresh
        </Button>
      </div>

      {usingMock && (
        <div
          role="status"
          style={{
            marginBottom: '16px',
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

      {error && <ErrorBanner message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

      <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '16px' }}>
        <div style={{ flex: '1 1 260px', maxWidth: '420px' }}>
          <Input
            type="search"
            label="Search"
            aria-label="Search contacts"
            placeholder="Search by name, company or email"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </div>
        <div style={{ minWidth: '180px' }}>
          <Select
            label="Verification status"
            aria-label="Filter by verification status"
            value={status}
            options={STATUS_OPTIONS}
            onChange={(event) => {
              setStatus(event.target.value)
              setPage(1)
            }}
          />
        </div>
        {filtersActive && (
          <Button variant="secondary" onClick={clearFilters}>
            Clear filters
          </Button>
        )}
      </div>

      {!data && loading && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '48px' }}>
          <Spinner size={32} />
        </div>
      )}

      {data && total === 0 && (
        <EmptyState
          title={filtersActive ? 'No contacts match your search' : 'No HR contacts yet'}
          message={
            filtersActive
              ? 'Try a different name, company, email or verification status.'
              : 'Verified contacts appear here after enrichment.'
          }
        />
      )}

      {data && total > 0 && (
        <>
          <ContactsTable contacts={items} busy={loading} />
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              flexWrap: 'wrap',
              marginTop: '16px',
            }}
          >
            <p role="status" style={{ fontSize: '13px', color: 'var(--color-text-muted)' }}>
              Showing {firstShown}–{lastShown} of {total} contacts
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <div style={{ minWidth: '130px' }}>
                <Select
                  aria-label="Rows per page"
                  value={pageSize}
                  options={PAGE_SIZE_OPTIONS}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value))
                    setPage(1)
                  }}
                />
              </div>
              <Pagination page={shownPage} totalPages={totalPages} disabled={loading} onPageChange={setPage} />
            </div>
          </div>
        </>
      )}
    </div>
  )
}