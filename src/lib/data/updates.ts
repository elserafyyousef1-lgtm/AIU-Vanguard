// src/lib/data/updates.ts — what the "system has been updated" notice says, and the /updates page.
// Keep it simple: the feature's name and one short line that says what it is. No details of how it was made.
// For the next update: change this file, deploy, then insert a `system_update` notification for the
// accounts that already exist (see supabase/migrations/20261223090000_system_update_broadcast.sql).
import { Sparkles, MessageSquare, Bug, Download, Mail, KeyRound, Search, FileText, Users, Share2, ShieldCheck, type LucideIcon } from 'lucide-react'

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
  short: 'شات بين الطلبة، بوستات للكل، AI أقوى، وأكتر. دوس وشوف الجديد.',
  // The headline, in the notice and on top of the page, from the moment the owner opens it (Settings → University account).
  university: {
    notice: 'اربط إيميل الجامعة بحسابك.',
    card: { icon: ShieldCheck, title: 'اربط إيميل الجامعة بحسابك', cta: 'اربطه دلوقتي', href: '/settings#university',
      text: 'بتسجّل من صفحة مايكروسوفت نفسها، وبيظهر على حسابك إنك من AIU فعلاً. إحنا مش بنشوف الباسورد ولا رسايلك.' } as UpdateItem,
  },
  items: [
    { icon: Users, title: 'الكوميونتي للكل', cta: 'اكتب بوست', href: '/community',
      text: 'أي طالب يقدر ينزّل بوست، وبيظهر بعد موافقة الإدارة.' },
    { icon: Share2, title: 'شير', cta: 'افتح الكوميونتي', href: '/community',
      text: 'ابعت أي بوست لصاحبك، حتى لو مش على الموقع.' },
    { icon: MessageSquare, title: 'الشات', cta: 'افتح الرسايل', href: '/messages',
      text: 'كلّم أي طالب على الموقع.' },
    { icon: Sparkles, title: 'الـ AI بقى أقوى', cta: 'افتح الـ AI', action: 'ai',
      text: 'بيشرحلك من ملفات المادة ويعملك امتحانات.' },
    { icon: Bug, title: 'العنكبوت', cta: 'روح للـ Dashboard', href: '/dashboard',
      text: 'صاحبك الجديد في الـ Dashboard، وبيوصّلك رسايل الإدارة.' },
    { icon: Download, title: 'الموقع بقى برنامج', cta: 'نزّله دلوقتي', action: 'install',
      text: 'نزّله على تليفونك أو الكمبيوتر.' },
    { icon: Mail, title: 'إشعارات على الإيميل', cta: 'راجع إيميلك', href: '/settings',
      text: 'يوصلك إيميل لما تجيلك رسالة أو ينزل حاجة جديدة.' },
    { icon: FileText, title: 'ملفات أكبر', cta: 'افتح المواد', href: '/courses',
      text: 'المواد بقت تقبل ملفات أكبر وPowerPoint.' },
    { icon: Search, title: 'البحث', cta: 'جرّب البحث', action: 'search',
      text: 'دوّر على أي مادة بالكود أو الاسم.' },
    { icon: KeyRound, title: 'حسابك في أمان', cta: 'افتح Settings', href: '/settings',
      text: 'غيّر الباسورد بنفسك، واربط جوجل عشان لو نسيته.' },
  ] satisfies UpdateItem[] as UpdateItem[],
}
