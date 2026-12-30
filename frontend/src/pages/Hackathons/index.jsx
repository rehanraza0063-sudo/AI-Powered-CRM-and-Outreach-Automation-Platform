import React, { useEffect, useMemo, useState } from 'react'
import { listLeads } from '../../api/leads'

function formatDate(value) {
  if (!value) return 'Not specified'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not specified'
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function getLocation(event) {
  return event.event_location || event.location || 'Not specified'
}

function isOnline(location) {
  return /online|remote|virtual/i.test(location)
}

function getSchedule(event) {
  const start = formatDate(event.event_start_date)
  const end = formatDate(event.event_end_date)

  if (start === 'Not specified') return 'Not specified'
  if (end === 'Not specified' || start === end) return start
  return `${start} – ${end}`
}

export default function HackathonsPage() {
  const [hackathons, setHackathons] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [locationFilter, setLocationFilter] = useState('all')
  const [dateFilter, setDateFilter] = useState('all')

  useEffect(() => {
    let active = true

    async function fetchHackathons() {
      try {
        setLoading(true)
        setError('')

        const response = await listLeads({
          page: 1,
          pageSize: 100,
          filters: { opportunity_type: 'hackathon' },
        })

        if (active) {
          setHackathons(
            (response.items || []).filter(
              (item) => item.opportunity_type === 'hackathon'
            )
          )
        }
      } catch (err) {
        if (active) {
          setError(err.message || 'Unable to load hackathons.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    fetchHackathons()

    return () => {
      active = false
    }
  }, [])

  const filteredHackathons = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    return hackathons.filter((event) => {
      const location = getLocation(event)
      const online = isOnline(location)

      if (locationFilter === 'online' && !online) return false
      if (locationFilter === 'in-person' && (online || location === 'Not specified')) return false

      if (dateFilter === 'upcoming') {
        const start = event.event_start_date
          ? new Date(event.event_start_date)
          : null

        if (!start || Number.isNaN(start.getTime()) || start < today) {
          return false
        }
      }

      return true
    })
  }, [hackathons, locationFilter, dateFilter])

  const cellStyle = {
    padding: '14px 16px',
    borderBottom: '1px solid var(--color-border)',
    textAlign: 'left',
    fontSize: '13px',
    verticalAlign: 'middle',
  }

  return (
    <div style={{ padding: '28px 32px' }}>
      <div style={{ marginBottom: '24px' }}>
        <h2 style={{ fontSize: '24px', fontWeight: 700, marginBottom: '6px' }}>
          Hackathons
        </h2>
        <p style={{ color: 'var(--color-text-muted)', fontSize: '14px' }}>
          Discover hackathons, explore event schedules, and find registration links.
        </p>
      </div>

      <div style={{
        display: 'flex',
        gap: '12px',
        flexWrap: 'wrap',
        marginBottom: '20px',
      }}>
        <select
          value={locationFilter}
          onChange={(e) => setLocationFilter(e.target.value)}
          style={{ padding: '9px 12px', borderRadius: '6px', border: '1px solid var(--color-border)' }}
        >
          <option value="all">All Locations</option>
          <option value="online">Online</option>
          <option value="in-person">In-Person</option>
        </select>

        <select
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          style={{ padding: '9px 12px', borderRadius: '6px', border: '1px solid var(--color-border)' }}
        >
          <option value="all">All Dates</option>
          <option value="upcoming">Upcoming Events</option>
        </select>

        <span style={{
          alignSelf: 'center',
          fontSize: '13px',
          color: 'var(--color-text-muted)',
        }}>
          {filteredHackathons.length} hackathons found
        </span>
      </div>

      {loading ? (
        <p style={{ padding: '24px', color: 'var(--color-text-muted)' }}>
          Loading hackathons...
        </p>
      ) : error ? (
        <p style={{ padding: '24px', color: 'var(--color-danger, #dc2626)' }}>
          {error}
        </p>
      ) : filteredHackathons.length === 0 ? (
        <div style={{
          padding: '32px',
          textAlign: 'center',
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: '8px',
        }}>
          No hackathons match the selected filters.
        </div>
      ) : (
        <div style={{
          overflowX: 'auto',
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: '8px',
        }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '850px' }}>
            <thead>
              <tr style={{ backgroundColor: 'var(--color-bg-subtle, #f8fafc)' }}>
                {['Title', 'Organizer', 'Location', 'Event Schedule', 'Registration Deadline', 'Apply'].map((heading) => (
                  <th key={heading} style={{ ...cellStyle, fontWeight: 600 }}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredHackathons.map((event) => (
                <tr key={event.id}>
                  <td style={{ ...cellStyle, fontWeight: 600 }}>
                    {event.title || 'Untitled Hackathon'}
                  </td>
                  <td style={cellStyle}>
                    {event.organization_name || 'Not specified'}
                  </td>
                  <td style={cellStyle}>{getLocation(event)}</td>
                  <td style={cellStyle}>{getSchedule(event)}</td>
                  <td style={cellStyle}>
                    {formatDate(event.registration_deadline)}
                  </td>
                  <td style={cellStyle}>
                    {event.source_url ? (
                      <a
                        href={event.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: 'var(--color-primary)', fontWeight: 600 }}
                      >
                        Apply
                      </a>
                    ) : (
                      'Not available'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
