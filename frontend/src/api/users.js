/**
 * Users & Roles API client (FE-30).
 *
 * Requested backend contract (admin-only; non-admins receive 403):
 *   GET   /users       -> array, or { items: User[] }
 *   POST  /users       body { name, email, role } -> User (201); 409 if the email exists
 *   PATCH /users/{id}  body { role } or { is_active } -> updated User;
 *                      400 if an admin deactivates their own account
 *   User = { id, name, email, role, is_active }
 *
 * /users is not in contracts/openapi.yaml yet, so this follows the same mock /
 * fallback pattern as the Error Center:
 *
 *  - VITE_USE_MOCKS=true: sample data is served and NO request is made.
 *  - Otherwise the list endpoint is tried once. When the backend is not there
 *    (network error, HTTP 404, 501, 502, 503, 504) the sample data is used.
 *    Other errors (401, 403, 500) are not hidden and are passed on.
 *  - Writes (createUser / updateUser) call the backend and surface every error.
 *    They only stay local when mock mode is on, or when the page is already
 *    showing sample data (pass { mock: true }), so nothing is faked against a
 *    real backend.
 */
import { apiClient } from './client'
import { MOCK_USERS } from '../mocks/sampleUsers'

const mocksEnabled = () => import.meta.env.VITE_USE_MOCKS === 'true'

const UNAVAILABLE_STATUSES = new Set([404, 501, 502, 503, 504])

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Only "backend not there" errors fall back to sample data; auth and server errors still surface. */
export function isBackendUnavailable(err) {
  return err?.code === 'NETWORK_ERROR' || UNAVAILABLE_STATUSES.has(err?.status)
}

async function loadUsers() {
  if (!mocksEnabled()) {
    try {
      const data = await apiClient('/users')
      const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : []
      return { items, usedMock: false }
    } catch (err) {
      if (!isBackendUnavailable(err)) throw err
    }
  }
  await sleep(200)
  return { items: MOCK_USERS.map((user) => ({ ...user })), usedMock: true }
}

// Concurrent loads (e.g. React StrictMode mounting twice) share one request.
let pendingLoad = null

/** @returns {Promise<{items: Array, usedMock: boolean}>} */
export function listUsers() {
  if (!pendingLoad) {
    pendingLoad = loadUsers().finally(() => {
      pendingLoad = null
    })
  }
  return pendingLoad
}

const normalizeUser = (data) => data?.user || data

/**
 * POST /users. In mock mode (or { mock: true }) no request is made and the
 * new user is only built locally.
 * @returns {Promise<object>} the created user
 */
export async function createUser({ name, email, role }, { mock = false } = {}) {
  if (mocksEnabled() || mock) {
    await sleep(150)
    return { id: `u-${Date.now()}`, name, email, role, is_active: true }
  }
  const data = await apiClient('/users', {
    method: 'POST',
    body: JSON.stringify({ name, email, role }),
  })
  return normalizeUser(data)
}

/**
 * PATCH /users/{id} with { role } or { is_active }. In mock mode (or
 * { mock: true }) no request is made and only the patch is returned.
 * @returns {Promise<object>} the updated user (or just the patch in mock mode)
 */
export async function updateUser(id, patch, { mock = false } = {}) {
  if (mocksEnabled() || mock) {
    await sleep(150)
    return { id, ...patch }
  }
  const data = await apiClient(`/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
  return normalizeUser(data)
}