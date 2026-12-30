/**
 * Admin API keys & scraper sources API client (FE-41).
 *
 * Requested backend contract (admin-only; other roles receive 403):
 *   GET   /admin/settings/keys          -> { items: [{ provider, masked }] }       (BE-66)
 *   PUT   /admin/settings/keys          body { provider, value } -> { provider, masked }
 *   GET   /admin/sources                -> { items: [{ key, name, status, concurrency, schedule }] }
 *   PATCH /admin/sources/{key}          body { status: 'active' | 'paused' } -> updated source
 *   POST  /admin/sources/{key}/test     -> { status: 'ok' | 'failed', message, records? }
 *   provider: 'contactout' | 'snov' | 'hunter' | 'gemini'
 *   `masked` is always the masked form (last 4 characters only), never a raw secret.
 *
 * Same mock / fallback pattern as Users & Roles (FE-30):
 *  - VITE_USE_MOCKS=true: sample data is served and NO request is made.
 *  - Otherwise the list endpoints are tried once. When the backend is not there
 *    (network error, HTTP 404, 501, 502, 503, 504) sample data is used.
 *    Other errors (401, 403, 500) are not hidden and are passed on.
 *  - Writes call the backend and surface every error. They only stay local when
 *    mock mode is on, or when the page is showing sample data ({ mock: true }).
 *
 * Secrets: a raw key only ever exists in the update form while it is typed. It
 * is sent once in the PUT body and never stored, logged or rendered. Anything
 * shown on screen goes through maskSecret().
 */
import { apiClient } from './client'

const mocksEnabled = () => import.meta.env.VITE_USE_MOCKS === 'true'

const UNAVAILABLE_STATUSES = new Set([404, 501, 502, 503, 504])

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const KEY_PROVIDERS = [
  { provider: 'contactout', label: 'ContactOut' },
  { provider: 'snov', label: 'Snov.io' },
  { provider: 'hunter', label: 'Hunter / Verifier' },
  { provider: 'gemini', label: 'Gemini' },
]

/** Only "backend not there" errors fall back to sample data; auth and server errors still surface. */
export function isBackendUnavailable(err) {
  return err?.code === 'NETWORK_ERROR' || UNAVAILABLE_STATUSES.has(err?.status)
}

/**
 * Always returns a masked value such as `sk-...a1b2`. Already-masked values pass
 * through; anything else is cut down to its last 4 characters so a raw secret can
 * never reach the screen, even if a backend sends one by mistake.
 */
export function maskSecret(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'Not set'
  if (text.includes('...')) return text
  return `sk-...${text.length > 4 ? text.slice(-4) : '••••'}`
}

// ---- sample data (mock mode / backend unavailable) ----

const INITIAL_MOCK_KEYS = {
  contactout: 'sk-...4f2a',
  snov: 'sk-...9c1d',
  hunter: 'sk-...77be',
  gemini: 'sk-...a0e3',
}

const INITIAL_MOCK_SOURCES = [
  { key: 'company-careers', name: 'Company Careers Pages', status: 'active', concurrency: 2, schedule: 'Every 6 hours' },
  { key: 'internshala', name: 'Internshala', status: 'active', concurrency: 1, schedule: 'Every 12 hours' },
  { key: 'gov-portal', name: 'Government Job Portal', status: 'paused', concurrency: 1, schedule: 'Daily at 02:00' },
  { key: 'startup-board', name: 'Startup Job Board', status: 'active', concurrency: 3, schedule: 'Every 4 hours' },
]

let mockKeys = { ...INITIAL_MOCK_KEYS }
let mockSources = INITIAL_MOCK_SOURCES.map((s) => ({ ...s }))

/** Test helper: restore the in-memory sample data. */
export function resetMockAdminSettings() {
  mockKeys = { ...INITIAL_MOCK_KEYS }
  mockSources = INITIAL_MOCK_SOURCES.map((s) => ({ ...s }))
}

const mockKeyItems = () =>
  KEY_PROVIDERS.map(({ provider }) => ({ provider, masked: mockKeys[provider] || 'Not set' }))

// ---- loading with fallback ----

async function loadList(path, mockItems) {
  if (!mocksEnabled()) {
    try {
      const data = await apiClient(path)
      const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : []
      return { items, usedMock: false }
    } catch (err) {
      if (!isBackendUnavailable(err)) throw err
    }
  }
  await sleep(200)
  return { items: mockItems(), usedMock: true }
}

// Concurrent loads (e.g. React StrictMode mounting twice) share one request.
const pending = {}
function shared(name, load) {
  if (!pending[name]) {
    pending[name] = load().finally(() => {
      delete pending[name]
    })
  }
  return pending[name]
}

/** @returns {Promise<{items: Array<{provider: string, masked: string}>, usedMock: boolean}>} */
export function listKeys() {
  return shared('keys', async () => {
    const result = await loadList('/admin/settings/keys', mockKeyItems)
    return {
      usedMock: result.usedMock,
      items: result.items.map((item) => ({
        provider: item.provider,
        masked: maskSecret(item.masked),
      })),
    }
  })
}

/** @returns {Promise<{items: Array, usedMock: boolean}>} */
export function listSources() {
  return shared('sources', () =>
    loadList('/admin/sources', () => mockSources.map((s) => ({ ...s }))),
  )
}

// ---- writes ----

/**
 * PUT /admin/settings/keys. The raw value is sent once and never kept.
 * @returns {Promise<{provider: string, masked: string}>} masked confirmation only
 */
export async function updateKey(provider, value, { mock = false } = {}) {
  if (mocksEnabled() || mock) {
    await sleep(150)
    mockKeys = { ...mockKeys, [provider]: maskSecret(value) }
    return { provider, masked: mockKeys[provider] }
  }
  const data = await apiClient('/admin/settings/keys', {
    method: 'PUT',
    body: JSON.stringify({ provider, value }),
  })
  return { provider, masked: maskSecret(data?.masked || value) }
}

/** PATCH /admin/sources/{key} with { status }. @returns {Promise<object>} the updated source */
export async function setSourceStatus(key, status, { mock = false } = {}) {
  if (mocksEnabled() || mock) {
    await sleep(150)
    mockSources = mockSources.map((s) => (s.key === key ? { ...s, status } : s))
    return { key, status }
  }
  const data = await apiClient(`/admin/sources/${encodeURIComponent(key)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
  return { key, status, ...(data?.source || data || {}) }
}

/** POST /admin/sources/{key}/test. @returns {Promise<{status: string, message: string, records?: number}>} */
export async function runSourceTest(key, { mock = false } = {}) {
  if (mocksEnabled() || mock) {
    await sleep(300)
    return { status: 'ok', message: 'Sample test run finished: 12 records parsed.', records: 12 }
  }
  const data = await apiClient(`/admin/sources/${encodeURIComponent(key)}/test`, {
    method: 'POST',
  })
  return {
    status: data?.status === 'ok' ? 'ok' : 'failed',
    message: data?.message || (data?.status === 'ok' ? 'Test run finished.' : 'Test run failed.'),
    records: data?.records,
  }
}