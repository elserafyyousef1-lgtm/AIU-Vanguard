// src/lib/data/updates.ts — what the "system has been updated" notice says, and the /updates page.
// For the next update: change this file, deploy, then insert a `system_update` notification for the
// accounts that already exist (see supabase/migrations/20261223090000_system_update_broadcast.sql).
import { Sparkles, MessageSquare, Bug, Download, Mail, KeyRound, Search, FileText, type LucideIcon } from 'lucide-react'

export interface UpdateItem {
  icon: LucideIcon
  title: string
  text: string
  cta: string
  href?: string                          // a page…
  action?: 'ai' | 'search' | 'install'   // …or something that opens right here
}

export const UPDATE = {
  title: 'السيستم اتحدّث 🎉',
  date: '23 ديسمبر 2026',
  // Shown inside the notification itself.
  short: 'AI أقوى بمربع أكبر، كلّم أي طالب، نزّل الموقع برنامج على تليفونك، وإيميل لما توصلك حاجة. دوس وشوف كل الجديد.',
  items: [
    { icon: Sparkles, title: 'الـ AI بقى أقوى', cta: 'افتح الـ AI', action: 'ai',
      text: 'شغال على Claude، وبيجاوبك من ملفات المادة نفسها. المربع بقى أكبر، وتقدر تفتح الـ PDF جنبه وإنت بتسأل، ويعملك امتحان على المادة كلها.' },
    { icon: MessageSquare, title: 'كلّم أي طالب', cta: 'افتح الرسايل', href: '/messages',
      text: 'تقدر تبعت رسالة لأي حد على الموقع. النقطة الخضرا جنب الاسم معناها إنه فاتح الموقع دلوقتي. ولو حد ضايقك، دوس Block ومش هيقدر يبعتلك.' },
    { icon: Bug, title: 'العنكبوت وصل', cta: 'روح للـ Dashboard', href: '/dashboard',
      text: 'صاحبك الجديد في الـ Dashboard. بيتمشى ويلعب، وتقدر تمسكه وتسحبه. ولو الإدارة عايزة تقولك حاجة، هو اللي هيقولهالك وتقدر ترد عليه.' },
    { icon: Download, title: 'الموقع بقى برنامج', cta: 'نزّله دلوقتي', action: 'install',
      text: 'نزّل AIU Vanguard على تليفونك أو الكمبيوتر، ويفتح من أيقونة لوحده زي أي برنامج.' },
    { icon: Mail, title: 'إيميل لما توصلك حاجة', cta: 'راجع إيميلك', href: '/settings',
      text: 'رسالة جديدة، بوست جديد، أو ملف نزل في مادة إنت مسجلها: هيوصلك إشعار هنا وإيميل كمان. لو بتدخل بالـ ID، اكتب إيميلك في Settings عشان يوصلك.' },
    { icon: FileText, title: 'ملفات أكبر وكل أنواع PowerPoint', cta: 'افتح المواد', href: '/courses',
      text: 'المواد بقت تقبل ملفات لحد 50 ميجا، والـ PowerPoint القديم والجديد، والـ AI بيقرا الاتنين.' },
    { icon: Search, title: 'دوّر على أي مادة', cta: 'جرّب البحث', action: 'search',
      text: 'البحث بقى بيلاقي المواد بالكود أو بالاسم، ويفتحهالك على طول.' },
    { icon: KeyRound, title: 'غيّر الباسورد بنفسك', cta: 'افتح Settings', href: '/settings',
      text: 'لو بتدخل بالـ ID وباسورد، تقدر تغيّره من Settings في أي وقت.' },
  ] satisfies UpdateItem[] as UpdateItem[],
}
