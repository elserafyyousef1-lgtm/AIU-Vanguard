import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  // ?v=: a phone that already has the app fetches a changed icon only from a changed address.
  return {
    id: '/',
    name: 'AIU Vanguard',
    short_name: 'Vanguard',
    description: 'The study platform for Alamein International University Computer Science students.',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#0d0d11',
    theme_color: '#0d0d11',
    icons: [
      { src: '/icon-192.png?v=2', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png?v=2', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Messages', url: '/messages' },
      { name: 'Courses', url: '/courses' },
      { name: 'Community', url: '/community' },
    ],
  }
}
