
import { apiClient } from './client'

export const DEFAULT_PAGE_SIZE = 10
export const MAX_PAGE_SIZE = 100

const mocksEnabled = () => import.meta.env.VITE_USE_MOCKS === 'true'

const UNAVAILABLE_STATUSES = new Set([404, 501, 502, 503, 504])

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function isBackendUnavailable(err) {
  return err?.code === 'NETWORK_ERROR' || UNAVAILABLE_STATUSES.has(err?.status)
}

function clampPageSize(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 1) return DEFAULT_PAGE_SIZE
  return Math.min(Math.floor(n), MAX_PAGE_SIZE)
}

function buildQueryString(params) {
  const query = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '' || value === 'all') return
    query.set(key, String(value))
  })
  return query.toString()
}

function normalizeContact(raw) {
  return {
    id: String(raw.id),
    name: raw.name ?? null,
    role_title: raw.role_title ?? raw.title ?? null,
    organization_name: raw.organization_name ?? raw.company ?? null,
    email: raw.email ?? null,
    verification_status: raw.verification_status ?? raw.email_verification_status ?? null,
    phone: raw.phone ?? null,
    linkedin_url: raw.linkedin_url ?? raw.linkedin ?? null,
    last_verified_at: raw.last_verified_at ?? raw.verified_at ?? null,
  }
}

function normalizePage(data, page, pageSize) {
  const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : []
  const total = Number.isFinite(Number(data?.total)) ? Number(data.total) : list.length
  const size = Number(data?.page_size) || pageSize
  const totalPages = Number(data?.total_pages) || Math.max(1, Math.ceil(total / size))
  return {
    items: list.map(normalizeContact),
    total,
    page: Number(data?.page) || page,
    page_size: size,
    total_pages: totalPages,
  }
}

const COMPANIES = [
  'Nimbus Systems',
  'Acme Labs',
  'Brightwave Tech',
  'Quantum Retail',
  'Orbit Analytics',
  'Helix Software',
]

const FIRST_NAMES = ['Aarav', 'Diya', 'Kabir', 'Meera', 'Rohan', 'Isha', 'Vikram', 'Ananya', 'Arjun']
const LAST_NAMES = ['Mehta', 'Nair', 'Kapoor', 'Iyer']
const TITLES = ['HR Manager', 'Talent Acquisition Lead', 'Technical Recruiter', 'Campus Hiring Partner']
const STATUSES = ['deliverable', 'risky', 'deliverable', 'undeliverable', 'unknown', 'catch_all']

const MOCK_CONTACTS = Array.from({ length: 36 }, (_, i) => {
  const first = FIRST_NAMES[i % FIRST_NAMES.length]
  const last = LAST_NAMES[Math.floor(i / FIRST_NAMES.length) % LAST_NAMES.length]
  const company = COMPANIES[i % COMPANIES.length]
  const slug = company.toLowerCase().replace(/\s+/g, '-')
  const status = STATUSES[i % STATUSES.length]
  return {
    id: `mock-contact-${i + 1}`,
    name: `${first} ${last} ${i + 1}`,
    role_title: TITLES[i % TITLES.length],
    organization_name: company,
    email: `${first.toLowerCase()}.${last.toLowerCase()}${i + 1}@${slug}.example`,
    verification_status: status,
    phone: i % 4 === 3 ? null : `+91 98${String(10000000 + i * 137).slice(0, 8)}`,
    linkedin_url: i % 5 === 2 ? null : `https://www.linkedin.com/in/${first.toLowerCase()}-${last.toLowerCase()}-${i + 1}`,
    last_verified_at: status === 'unknown' ? null : new Date(Date.UTC(2026, 10, 25 - (i % 20), 9, 30)).toISOString(),
  }
})

const VALID_STATUSES = ['valid', 'deliverable']

function matchesStatus(contact, status) {
  if (status === 'valid') return VALID_STATUSES.includes(contact.verification_status)
  if (status === 'risky') return contact.verification_status === 'risky'
  return true
}

async function listMockContacts({ page, pageSize, search, verificationStatus }) {
  await sleep(200)
  const term = (search || '').trim().toLowerCase()
  const filtered = MOCK_CONTACTS.filter((contact) => {
    if (term && !`${contact.name} ${contact.organization_name} ${contact.email}`.toLowerCase().includes(term)) {
      return false
    }
    return matchesStatus(contact, verificationStatus)
  })
  const sorted = [...filtered].sort(
    (a, b) =>
      String(b.last_verified_at || '').localeCompare(String(a.last_verified_at || '')) ||
      a.name.localeCompare(b.name)
  )
  const total = sorted.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const start = (safePage - 1) * pageSize
  return {
    items: sorted.slice(start, start + pageSize).map(normalizeContact),
    total,
    page: safePage,
    page_size: pageSize,
    total_pages: totalPages,
  }
}

async function loadContacts({ page, pageSize, search, verificationStatus }) {
  if (!mocksEnabled()) {
    try {
      const query = buildQueryString({
        page,
        page_size: pageSize,
        search,
        verification_status: verificationStatus,
      })
      const data = await apiClient(`/contacts?${query}`)
      return { ...normalizePage(data, page, pageSize), usedMock: false }
    } catch (err) {
      if (!isBackendUnavailable(err)) throw err
    }
  }
  return { ...(await listMockContacts({ page, pageSize, search, verificationStatus })), usedMock: true }
}

const pendingLoads = new Map()

/**
 * Fetch one page of HR contacts.
 * Identical concurrent calls (e.g. React StrictMode mounting twice) share one request.
 * @returns {Promise<{items: Array, total: number, page: number, page_size: number, total_pages: number, usedMock: boolean}>}
 */
export function listContacts({ page = 1, pageSize = DEFAULT_PAGE_SIZE, search = '', verificationStatus = 'all' } = {}) {
  const params = {
    page: Math.max(1, Math.floor(Number(page)) || 1),
    pageSize: clampPageSize(pageSize),
    search: String(search || '').trim(),
    verificationStatus,
  }
  const key = JSON.stringify(params)
  if (!pendingLoads.has(key)) {
    pendingLoads.set(
      key,
      loadContacts(params).finally(() => {
        pendingLoads.delete(key)
      })
    )
  }
  return pendingLoads.get(key)
}