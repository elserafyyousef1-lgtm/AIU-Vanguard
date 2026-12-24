'use client'
// src/components/ui/Confirm.tsx — "are you sure?" for anything that cannot be undone.
import { useCallback, useRef } from 'react'
import { Modal } from './Modal'

export interface Ask { title: string; text: string; yes: string; run: () => void }

export function Confirm({ ask, onClose }: { ask: Ask | null; onClose: () => void }) {
  const latest = useRef(onClose)
  latest.current = onClose
  const close = useCallback(() => latest.current(), [])     // Modal moves the focus again whenever this changes
  if (!ask) return null
  return (
    <Modal title={ask.title} onClose={close} size="sm" footer={<>
      <button type="button" className="btn-subtle btn-sm" onClick={close} data-autofocus>Cancel</button>
      <button type="button" className="btn-danger btn-sm" onClick={() => { close(); ask.run() }}>{ask.yes}</button>
    </>}>
      <p style={{ fontSize: 14.5, lineHeight: 1.6, color: 'var(--t2)' }}>{ask.text}</p>
    </Modal>
  )
}
