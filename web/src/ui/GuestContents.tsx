import { effective } from '../finance/money'
import type { Backup } from '../storage/backup'
import type { GuestLinks } from '../storage/links'

type Text = (fa: string, en: string) => string

/** Counts what a backup or this device holds. A corrected record counts once and a deleted one does not. */
export function GuestContents({ t, data }: { t: Text; data: Backup }) {
  const records = effective(data.entries)
  const received = records.filter(e => e.income).length
  const rows: [number | undefined, string, string, string][] = [
    [data.tasks.length, 'کار', 'task', 'tasks'],
    [records.length - received, 'خرید', 'purchase', 'purchases'],
    [received || undefined, 'درآمد', 'income', 'income'],
    [data.projects?.length, 'پروژه', 'project', 'projects'],
    [data.dues?.length, 'سررسید', 'payment slot', 'payment slots'],
    [data.writings?.length, 'نوشته', 'note', 'notes'],
    [data.routines?.habits.length, 'عادت', 'habit', 'habits'],
  ]
  return <>{rows.filter(([count]) => count !== undefined).map(([count, fa, one, many]) =>
    count!.toLocaleString(t('fa', 'en')) + ' ' + t(fa, count === 1 ? one : many)).join(' · ')}
    {data.routines?.focus && ' · ' + t('زمان تمرکز', 'focus time')}</>
}

/** Tells what else ends with the guest space on this device, and what stays. */
export function GuestLeaves({ t, links, draft }: { t: Text; links?: GuestLinks; draft: boolean }) {
  return <ul className="plain">
    {draft && <li>{t('پیش‌نویس تأییدنشدهٔ دستیار هم حذف می‌شود و در فایل پشتیبان نیست.',
      'The unconfirmed assistant draft is removed too. It is not part of any backup file.')}</li>}
    {links?.backup && <li>{t('پشتیبان خودکار خاموش می‌شود و باید دوباره تنظیم شود. فایل‌های قبلی آن در پوشه می‌مانند.',
      'Automatic backup turns off and has to be set up again. Its earlier files stay in the folder.')}</li>}
    {links?.dues && <li>{t('ساعت یادآوری سررسیدها پاک می‌شود.', 'The reminder time for payments is removed.')}</li>}
    {links?.transfer && <li>{t('انتقال ناتمام به حساب ابری کنار گذاشته می‌شود. آنچه پیش‌تر به حساب رسیده، همان‌جا می‌ماند.',
      'The unfinished transfer to the cloud account is dropped. Items that already reached the account stay there.')}</li>}
    <li>{t('حساب ابری، داده‌های آن، ورود به حساب و قفل برنامه تغییر نمی‌کنند.',
      'The cloud account, its data, your sign-in and the app lock do not change.')}
      {' '}{t('اگر دسترسی آفلاین به حساب ابری روشن است، شاید لازم باشد آن را دوباره روشن کنید.',
        'If offline access to the cloud account is on, you may have to turn it on again.')}</li>
  </ul>
}

export const UnsavedNote = ({ t }: { t: Text }) => <p role="alert">{t('یک یادداشت نیمه‌کاره داری. اول آن را ذخیره کن یا انصراف بده.',
  'You have a half-written note. Save or cancel it first.')}</p>

/** Moves the focus to a message once it appears. Defined once, so a later render does not steal the focus. */
export const focusOnce = (element: HTMLElement | null) => element?.focus()
