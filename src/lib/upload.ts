// src/lib/upload.ts — course files: what is allowed, and an upload that survives a weak connection.
import type { SupabaseClient } from '@supabase/supabase-js'

export const MAX_COURSE_FILE_MB = 50          // the most the storage plan allows per file (also set on the bucket)
const RESUMABLE_FROM = 6 * 1024 * 1024        // up to 6 MB goes in one request; above it, in 6 MB pieces that can be retried
const PIECE = 6 * 1024 * 1024                 // Supabase accepts exactly this size

const KINDS: Record<string, string> = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  ppt: 'application/vnd.ms-powerpoint',
  pps: 'application/vnd.ms-powerpoint',
}
export const COURSE_FILE_ACCEPT = Object.keys(KINDS).map(k => `.${k}`).join(',') + ',application/pdf'
export const COURSE_FILE_EXT = /\.(pdf|pptx|ppsx|ppt|pps)$/i

/** The content type to store a course file under, or null if this kind is not accepted. */
export function courseFileType(file: File): string | null {
  const ext = file.name.match(COURSE_FILE_EXT)?.[1].toLowerCase()
  // Some phones hand over a file with no extension in its name; trust the type then.
  return ext ? KINDS[ext] : Object.values(KINDS).includes(file.type) ? file.type : null
}

/** The file's name with an extension, which is how the rest of the site knows what it is. */
export const withExtension = (name: string, contentType: string) =>
  COURSE_FILE_EXT.test(name) ? name : `${name}.${Object.keys(KINDS).find(k => KINDS[k] === contentType)}`

export async function uploadCourseFile(
  supabase: SupabaseClient, path: string, file: File, contentType: string, onProgress: (percent: number) => void,
): Promise<void> {
  const bucket = 'course-materials'
  if (file.size <= RESUMABLE_FROM) {
    const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType })
    if (error) throw error
    return
  }
  const tus = await import('tus-js-client')
  await new Promise<void>((resolve, reject) => {
    new tus.Upload(file, {
      endpoint: process.env.NEXT_PUBLIC_SUPABASE_URL!.replace('.supabase.co', '.storage.supabase.co') + '/storage/v1/upload/resumable',
      retryDelays: [0, 2000, 5000, 10000, 20000],
      chunkSize: PIECE,
      uploadDataDuringCreation: true,
      storeFingerprintForResuming: false,
      metadata: { bucketName: bucket, objectName: path, contentType, cacheControl: '3600' },
      // Asked before every piece, so a long upload keeps working after the sign-in token is renewed.
      onBeforeRequest: async (req) => {
        const { data: { session } } = await supabase.auth.getSession()
        req.setHeader('authorization', `Bearer ${session?.access_token ?? ''}`)
      },
      onProgress: (sent, total) => onProgress(Math.floor((sent / total) * 100)),
      onSuccess: () => resolve(),
      onError: reject,
    }).start()
  })
}

/** Path inside the bucket for a public course-file URL, or null when the URL is something else. */
export function courseFilePath(url?: string | null): string | null {
  const p = url?.split('/storage/v1/object/public/course-materials/')[1]?.split(/[?#]/)[0]
  try { return p ? decodeURIComponent(p) : null } catch { return null }
}

/** A link somebody typed: adds https:// when it is missing. null = not a web address. */
export function webUrl(raw?: string | null): string | null {
  const s = (raw || '').trim()
  if (/^\/(?![/\\])/.test(s)) return s                       // a page of this site
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(s) && !/^[\w.-]+:\d/.test(s) ? s : `https://${s}`)
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') ? u.href : null
  } catch { return null }
}
