// src/lib/data/updates.ts — what the "system has been updated" notice says, and the /updates page.
// Write it the way you would tell a friend: what is new, and what it does for them. Every promise in `safe` was
// checked against the database rules; check again before changing one.
// For the next update: change this file (and `voice`), deploy, then insert a `system_update` notification for the
// accounts that already exist (see supabase/migrations/20261223090000_system_update_broadcast.sql).
import { Sparkles, MessageSquare, Bug, Download, Mail, Users, Share2, ShieldCheck, type LucideIcon } from 'lucide-react'

export interface UpdateItem {
  icon: LucideIcon
  title: string
  text: string
  cta: string
  href?: string                            // a page…
  action?: 'ai' | 'install'                // …or something that opens right here
  art?: 'post' | 'chat' | 'exam' | 'spider'  // the little scene on top of a big card
  opened?: boolean                         // it was closed for students until now
}

export const UPDATE = {
  // "Attention survivor…" is said once per device for this name, however often the notice is rewritten or sent again.
  // Change it only for an update that should be announced out loud again.
  voice: '2026-12',
  title: 'السيستم اتحدّث',
  lead: 'الشات والكوميونتي كانوا مقفولين عليكم. دلوقتي مفتوحين للكل، ومعاهم حاجات تانية جديدة.',
  date: '24 ديسمبر 2026',
  // Shown inside the notification itself.
  short: 'الشات والكوميونتي كانوا مقفولين واتفتحوا للكل، والـ AI بقى أقوى.',
  open: 'شوف الجديد',
  // The headline, in the notice and on top of the page, from the moment the owner opens it (Settings → University account).
  university: {
    notice: 'وتقدر تربط إيميل الجامعة بحسابك.',
    card: { icon: ShieldCheck, title: 'اربط إيميل الجامعة بحسابك', cta: 'اربطه دلوقتي', href: '/settings#university',
      text: 'أكّد إن إيميل الجامعة بتاعك، ويظهر على حسابك إنك من AIU فعلاً. مش بنطلب باسورد الجامعة.' } as UpdateItem,
  },
  big: [
    { icon: Users, title: 'الكوميونتي بقى بتاعكم', cta: 'اكتب بوست', href: '/community', art: 'post', opened: true,
      text: 'كان مقفول عليكم، تقروا وتعلّقوا بس. دلوقتي أي طالب يقدر ينزّل بوست بصورة وملفات PDF، ويظهر للكل بعد موافقة الإدارة.' },
    { icon: MessageSquare, title: 'كلّم أي طالب', cta: 'افتح الرسايل', href: '/messages', art: 'chat', opened: true,
      text: 'الشات بين الطلبة كان مقفول واتفتح. النقطة الخضرا جنب الاسم معناها إنه فاتح الموقع دلوقتي. ولو حد ضايقك، دوس Block ومش هيقدر يبعتلك.' },
    { icon: Sparkles, title: 'الـ AI بقى أقوى', cta: 'افتح الـ AI', action: 'ai', art: 'exam',
      text: 'شغال على Claude، وبيجاوبك من ملفات المادة نفسها. المربع بقى أكبر، ويعملك امتحان على المادة كلها. وعلى الكمبيوتر تقدر تفتح الـ PDF جنبه وإنت بتسأل.' },
    { icon: Bug, title: 'العنكبوت وصل', cta: 'روح للـ Dashboard', href: '/dashboard', art: 'spider',
      text: 'صاحبك الجديد في الـ Dashboard. بيتمشى ويلعب، وتقدر تمسكه وتسحبه. ولو الإدارة عايزة تقولك حاجة، هو اللي هيقولهالك وتقدر ترد عليه.' },
  ] satisfies UpdateItem[] as UpdateItem[],
  small: [
    { icon: Share2, title: 'شير', cta: 'افتح الكوميونتي', href: '/community',
      text: 'تحت كل بوست علامة شير. ابعته لصاحبك في أي مكان، وهيفتح عنده حتى لو مش عامل حساب.' },
    { icon: Download, title: 'الموقع بقى برنامج', cta: 'نزّله دلوقتي', action: 'install',
      text: 'نزّل AIU Vanguard على تليفونك أو الكمبيوتر، ويفتح من أيقونة لوحده، والإشعارات توصلك عليه زي أي أبلكيشن.' },
    { icon: Mail, title: 'إيميل لما توصلك حاجة', cta: 'راجع إيميلك', href: '/settings',
      text: 'رسالة جديدة أو ملف نزل في مادة إنت مسجلها: هيوصلك إشعار هنا وإيميل كمان. ولو منزّل البرنامج ومشغّل إشعاراته، بيوصلك عليه بدل الإيميل. لو بتدخل بالـ ID، اكتب إيميلك في Settings.' },
  ] satisfies UpdateItem[] as UpdateItem[],
  safe: {
    title: 'حسابك في أمان',
    points: [
      { title: 'الباسورد', text: 'متخزّن متشفّر. محدش يقدر يقراه، ولا حتى إحنا.' },
      { title: 'رقمك وإيميلك', text: 'مش ظاهرين لأي طالب على الموقع.' },
      { title: 'رسايلك', text: 'مبتتفتحش على الموقع غير ليك وللي بتكلمه.' },
    ],
    text: 'وتقدر تغيّر الباسورد بنفسك من Settings، وتربط جوجل عشان لو نسيته تدخل بيه.',
    promise: 'وكلمة من يوسف: أنا مش بتاع بطاطس 🥔',
    cta: 'افتح Settings', href: '/settings',
  },
}
