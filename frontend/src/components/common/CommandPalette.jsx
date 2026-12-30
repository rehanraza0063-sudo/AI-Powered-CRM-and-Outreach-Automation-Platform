
import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { can } from '../../utils/roles'

const navigationItems = [
  { label: 'Job Leads', path: '/pipeline', action: 'view_pipeline' },
  { label: 'My Leads', path: '/my-leads', action: 'claim_leads' },
  { label: 'HR Contacts', path: '/hr-contacts', action: 'view_pipeline' },
  { label: 'Hackathons', path: '/hackathons', action: 'view_pipeline' },
]

export function CommandPalette({ userRole }) {
  const navigate = useNavigate()
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)

  const filteredItems = navigationItems
    .filter((item) => can(userRole, item.action))
    .filter((item) =>
      item.label.toLowerCase().includes(query.toLowerCase())
    )

  useEffect(() => {
    function handleKeyDown(event) {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault()
        setQuery('')
        setSelectedIndex(0)
        setIsOpen(true)
        return
      }

      if (!isOpen) return

      if (event.key === 'Escape') {
        setIsOpen(false)
        setQuery('')
        setSelectedIndex(0)
      }

      if (event.key === 'ArrowDown' && filteredItems.length > 0) {
        event.preventDefault()
        setSelectedIndex((index) =>
         Math.min(index + 1, filteredItems.length - 1)
       )
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setSelectedIndex((index) => Math.max(index - 1, 0))
      }

      if (event.key === 'Enter' && filteredItems[selectedIndex]) {
        event.preventDefault()
        navigate(filteredItems[selectedIndex].path)
        setIsOpen(false)
        setQuery('')
        setSelectedIndex(0)
      }
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, filteredItems, selectedIndex, navigate])

  useEffect(() => {
    setSelectedIndex(0)
  }, [query])

  if (!userRole || !isOpen) return null

  function selectItem(item) {
    navigate(item.path)
    setIsOpen(false)
    setQuery('')
    setSelectedIndex(0)
  }

  return (
    <div
      onClick={() => setIsOpen(false)}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.55)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        paddingTop: '15vh',
        zIndex: 9999,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onClick={(event) => event.stopPropagation()}
        style={{
          width: '90%',
          maxWidth: '520px',
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: '12px',
          boxShadow: '0 20px 50px rgba(0,0,0,0.25)',
          overflow: 'hidden',
        }}
      >
        <input
          autoFocus
          type="text"
          placeholder="Search pages..."
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          style={{
            width: '100%',
            padding: '18px',
            border: 'none',
            outline: 'none',
            borderBottom: '1px solid var(--color-border)',
            background: 'transparent',
            color: 'var(--color-text-main)',
            fontSize: '15px',
          }}
        />

        <div style={{ padding: '8px' }}>
          {filteredItems.length > 0 ? (
            filteredItems.map((item, index) => (
              <button
                key={item.path}
                type="button"
                onClick={() => selectItem(item)}
                onMouseEnter={() => setSelectedIndex(index)}
                aria-selected={selectedIndex === index}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '12px',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  backgroundColor:
                    selectedIndex === index
                      ? 'var(--color-primary-light)'
                      : 'transparent',
                  color: 'var(--color-text-main)',
                  fontSize: '14px',
                }}
              >
                {item.label}
              </button>
            ))
          ) : (
            <p style={{ padding: '12px', color: 'var(--color-text-muted)' }}>
              No results found.
            </p>
          )}
        </div>

        <div
          style={{
            padding: '12px',
            borderTop: '1px solid var(--color-border)',
            fontSize: '12px',
            color: 'var(--color-text-muted)',
          }}
        >
          ↑ ↓ Navigate · Enter Select · Esc Close
        </div>
      </div>
    </div>
  )
}
