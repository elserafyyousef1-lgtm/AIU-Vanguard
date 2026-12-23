// src/app/dev/layout.tsx — internal preview pages: open while developing, 404 on the live site.
import { notFound } from 'next/navigation'

export default function DevLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV === 'production') notFound()
  return <>{children}</>
}
