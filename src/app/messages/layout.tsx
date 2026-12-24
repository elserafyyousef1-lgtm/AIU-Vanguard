// src/app/messages/layout.tsx — the page itself runs in the browser, so its title and screen settings live here.
import type { Metadata, Viewport } from 'next'

export const metadata: Metadata = { title: 'Messages' }
// The keyboard makes the chat shorter instead of covering the box where you write (Chrome on Android; iPhones scroll it into view).
export const viewport: Viewport = { interactiveWidget: 'resizes-content' }

export default function MessagesLayout({ children }: { children: React.ReactNode }) { return children }
