/* @vitest-environment jsdom */

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import UsersPage from './Users'

const ADMIN = { id: 'u-1', email: 'admin@example.com', role: 'admin' }

const API_USERS = [
  { id: 'api-1', name: 'Real Admin', email: 'admin@example.com', role: 'admin', is_active: true },
  { id: 'api-2', name: 'Real Researcher', email: 'real@example.com', role: 'researcher', is_active: true },
]

let errorSpy
let warnSpy

function expectQuietConsole() {
  expect(errorSpy).not.toHaveBeenCalled()
  expect(warnSpy).not.toHaveBeenCalled()
}

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, statusText: 'x', json: async () => body }
}

beforeEach(() => {
  localStorage.clear()
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  errorSpy.mockRestore()
  warnSpy.mockRestore()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('FE-30 Users & Roles access', () => {
  it('shows 403 and makes no request for non-admin roles', () => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<UsersPage currentUser={{ role: 'researcher' }} />)
    expect(screen.getByText('403 - No Access')).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('FE-30 Users & Roles mock / fallback behaviour', () => {
  it('uses sample data without any request when mock mode is on', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Riya Researcher')
    expect(screen.getByText(/Showing sample data/)).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
    expectQuietConsole()
  })

  it('falls back to sample data when the backend is unreachable, with one request', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    const fetchSpy = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', fetchSpy)
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Riya Researcher')
    expect(screen.getByText(/Showing sample data/)).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expectQuietConsole()
  })

  it.each([404, 501, 502, 503, 504])('falls back to sample data on HTTP %i', async (status) => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    const fetchSpy = vi.fn(async () => jsonResponse({}, status))
    vi.stubGlobal('fetch', fetchSpy)
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Riya Researcher')
    expect(screen.getByText(/Showing sample data/)).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expectQuietConsole()
  })

  it.each([403, 500])('does not hide HTTP %i behind sample data', async (status) => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'Server said no' }, status)))
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Server said no')
    expect(screen.queryByText('Riya Researcher')).toBeNull()
    expect(screen.queryByText(/Showing sample data/)).toBeNull()
  })

  it('shows real users and no sample banner when the backend works', async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'false')
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(API_USERS)))
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Real Researcher')
    expect(screen.queryByText(/Showing sample data/)).toBeNull()
    expectQuietConsole()
  })
})

describe('FE-30 Users & Roles existing behaviour still works', () => {
  beforeEach(() => vi.stubEnv('VITE_USE_MOCKS', 'true'))

  it('changes a role and toggles a user without any request', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Riya Researcher')

    fireEvent.change(screen.getByLabelText('Role for Riya Researcher'), { target: { value: 'developer' } })
    await screen.findByText('Role updated.')
    expect(screen.getByLabelText('Role for Riya Researcher').value).toBe('developer')

    fireEvent.click(screen.getByRole('switch', { name: 'Deactivate Carl Campaign' }))
    await screen.findByText('Carl Campaign deactivated.')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('does not let an admin deactivate their own account', async () => {
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Riya Researcher')
    expect(screen.getByRole('switch', { name: 'Deactivate Admin User' }).disabled).toBe(true)
  })
})

describe('FE-30 Users & Roles backend writes', () => {
  beforeEach(() => vi.stubEnv('VITE_USE_MOCKS', 'false'))

  function backend(extra = () => null) {
    return vi.fn(async (url, options = {}) => {
      const custom = extra(url, options)
      if (custom) return custom
      const method = options.method || 'GET'
      if (method === 'GET') return jsonResponse(API_USERS)
      const body = JSON.parse(options.body)
      if (method === 'POST') return jsonResponse({ id: 'api-9', is_active: true, ...body }, 201)
      const id = String(url).split('/users/')[1]
      const base = API_USERS.find((u) => u.id === id)
      return jsonResponse({ ...base, ...body })
    })
  }

  it('creates a user with POST /users', async () => {
    const fetchSpy = backend()
    vi.stubGlobal('fetch', fetchSpy)
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Real Researcher')

    fireEvent.click(screen.getByText('+ Create User'))
    const [nameInput, emailInput] = screen.getAllByRole('textbox')
    fireEvent.change(nameInput, { target: { value: 'New Person' } })
    fireEvent.change(emailInput, { target: { value: 'new@example.com' } })
    fireEvent.click(screen.getByText('Create'))

    await screen.findByText('Created New Person.')
    const post = fetchSpy.mock.calls.find(([, o]) => o?.method === 'POST')
    expect(String(post[0])).toMatch(/\/users$/)
    expect(JSON.parse(post[1].body)).toEqual({ name: 'New Person', email: 'new@example.com', role: 'researcher' })
    expect(screen.getByText('new@example.com')).toBeTruthy()
  })

  it('shows the duplicate-email error when the server answers 409', async () => {
    vi.stubGlobal(
      'fetch',
      backend((url, o) => (o.method === 'POST' ? jsonResponse({ message: 'exists' }, 409) : null)),
    )
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Real Researcher')
    fireEvent.click(screen.getByText('+ Create User'))
    const [nameInput, emailInput] = screen.getAllByRole('textbox')
    fireEvent.change(nameInput, { target: { value: 'Someone' } })
    fireEvent.change(emailInput, { target: { value: 'taken@example.com' } })
    fireEvent.click(screen.getByText('Create'))
    await screen.findByText('A user with this email already exists')
  })

  it('changes a role with PATCH /users/{id}', async () => {
    const fetchSpy = backend()
    vi.stubGlobal('fetch', fetchSpy)
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Real Researcher')

    fireEvent.change(screen.getByLabelText('Role for Real Researcher'), { target: { value: 'developer' } })
    await screen.findByText('Role updated.')
    const patch = fetchSpy.mock.calls.find(([, o]) => o?.method === 'PATCH')
    expect(String(patch[0])).toMatch(/\/users\/api-2$/)
    expect(JSON.parse(patch[1].body)).toEqual({ role: 'developer' })
  })

  it('deactivates a user with PATCH and keeps the list unchanged when the server fails', async () => {
    vi.stubGlobal(
      'fetch',
      backend((url, o) =>
        o.method === 'PATCH' ? jsonResponse({ message: 'Server exploded' }, 500) : null,
      ),
    )
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Real Researcher')

    fireEvent.click(screen.getByRole('switch', { name: 'Deactivate Real Researcher' }))
    await screen.findByText('Server exploded')
    expect(screen.getByRole('switch', { name: 'Deactivate Real Researcher' })).toBeTruthy()
  })

  it('never sends a request to deactivate your own account', async () => {
    const fetchSpy = backend()
    vi.stubGlobal('fetch', fetchSpy)
    render(<UsersPage currentUser={{ ...ADMIN, id: 'x', email: 'ADMIN@example.com' }} />)
    await screen.findByText('Real Admin')
    expect(screen.getByRole('switch', { name: 'Deactivate Real Admin' }).disabled).toBe(true)
    expect(fetchSpy.mock.calls.every(([, o]) => !o?.method || o.method === 'GET')).toBe(true)
  })

  it('keeps changes local while the page is showing sample data (backend unavailable)', async () => {
    const fetchSpy = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', fetchSpy)
    render(<UsersPage currentUser={ADMIN} />)
    await screen.findByText('Riya Researcher')
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByLabelText('Role for Riya Researcher'), { target: { value: 'developer' } })
    await screen.findByText('Role updated.')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})