// src/app/layout.tsx
import type { Metadata, Viewport } from 'next'
import { Toaster } from 'react-hot-toast'
import { AmbientBackdrop } from '@/components/layout/AmbientBackdrop'
import { ErrorOverlay } from '@/components/ui/ErrorOverlay'
import { ErrorReporterMount } from '@/components/ui/ErrorReporterMount'
import { ServiceWorker } from '@/components/ui/ServiceWorker'
import '@/styles/globals.css'

// The picture under a link of the site when somebody sends it (WhatsApp, Facebook, Telegram…), whatever the page.
const card = { url: '/og.jpg', width: 1200, height: 630, alt: 'AIU Vanguard' }

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://aiu-hub.vercel.app'),
  title: { default: 'AIU Vanguard', template: '%s | AIU Vanguard' },
  description: 'The ultimate study platform for Alamein International University — Computer Science',
  keywords: ['AIU', 'Alamein', 'CS', 'Computer Science', 'Study', 'Database Systems', 'Differential Equations'],
  authors: [{ name: 'Yousef Elserafy' }],
  robots: 'index, follow',
  appleWebApp: { capable: true, title: 'Vanguard', statusBarStyle: 'black' },
  openGraph: {
    type: 'website',
    title: 'AIU Vanguard',
    description: 'Elite study platform for AIU CS students',
    siteName: 'AIU Vanguard',
    images: [card],
  },
  twitter: { card: 'summary_large_image', images: [card] },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0d0d11',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        {/* The browser offers to install only once, often before React has loaded: keep the offer for the Install button. */}
        <script dangerouslySetInnerHTML={{ __html: "addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__installEvent=e;dispatchEvent(new Event('aiu-installable'))})" }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Sora:wght@400;500;600;700;800&family=Instrument+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Noto+Kufi+Arabic:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <ErrorOverlay />
        <ErrorReporterMount />
        <ServiceWorker />
        <AmbientBackdrop />
        {children}
        <Toaster
          position="bottom-right"
          toastOptions={{
            style: {
              background: '#17171e',
              color: '#f4f3f6',
              border: '1px solid rgba(244,243,246,0.1)',
              borderRadius: '12px',
              fontFamily: "'Instrument Sans', 'Noto Kufi Arabic', sans-serif",
              fontSize: '14px',
            },
          }}
        />
      </body>
    </html>
  )
}
