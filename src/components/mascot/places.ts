// Where a button under the spider's words can take the student.
export const PLACES: { href: string; pick: string; go: string }[] = [
  { href: '/settings', pick: 'Settings (الباسورد والإيميل)', go: 'افتح Settings' },
  { href: '/courses', pick: 'المواد', go: 'افتح المواد' },
  { href: '/messages', pick: 'الرسايل', go: 'افتح الرسايل' },
  { href: '/community', pick: 'Community', go: 'افتح Community' },
  { href: '/updates', pick: 'الجديد في الموقع', go: 'شوف الجديد' },
]
export const placeName = (href: string) =>
  PLACES.find(p => p.href === href)?.go ?? (href.startsWith('/courses/') ? `افتح ${href.split('/')[2].toUpperCase()}` : 'افتحها')
