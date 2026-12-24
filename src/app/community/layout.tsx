// src/app/community/layout.tsx — the feed itself runs in the browser, so its title lives here.
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Community' }

export default function CommunityLayout({ children }: { children: React.ReactNode }) {
  return children
}
