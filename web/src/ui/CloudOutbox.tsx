import { currentTarget, repropose, type Pending } from '../sync/outbox'
import type { CloudData } from '../sync/cloud'

type Props = {
  cloud: CloudData; items: Pending[]; busy: boolean; offline: boolean
  decide: (item: Pending, keep: boolean) => void; t: (fa: string, en: string) => string
}

export function CloudOutbox({cloud, items, busy, offline, decide, t}: Props) {
  if (!items.length) return null
  return <section className="cloud-stack" data-testid="cloud-outbox">
    <strong>{t('تغییرات محلی در انتظار بررسی', 'Pending local changes')}</strong>
    {items.map(item => {
      const row = currentTarget(cloud,item.desired)
      const title = cloud.rows.get('task/' + item.parent)?.value?.title
      const d = item.desired
      const state = (s: unknown) => s === 'done' ? t('انجام شد','Done') : t('باز','Open')
      const proposal = d.type === 'SetTaskProject' ?
        [d.unlink ? t('جداسازی از پروژه','Unlink from project') : t('اتصال به پروژه','Link to project'),
          d.projectTitle, t('نسخه','Version'), d.projectVersion].join(' · ')
        : d.type === 'TrashTask' ? t('حذف کار و همهٔ نوبت‌ها','Trash task and all occurrences')
        : d.type === 'MoveOccurrence' ? [d.date, d.time, d.zone].join(' ') : state(d.state)
      return <div key={item.operationId} className="cloud-stack">
        <span dir="auto">{d.title} · {proposal}</span>
        {item.status === 'review' && <>
          <small role="alert">{item.recovery === 'confirmed' ? t('ثبت تأیید شد','Confirmed write')
            : item.recovery === 'conflict' ? t('تعارض با نسخهٔ بازیابی‌شده','Conflicting write')
            : item.recovery === 'unresolved' ? t('نتیجهٔ تغییر نامشخص است','Unresolved write')
            : t('تغییر تأیید نشد. آخرین نسخه را بررسی کن.', 'Unconfirmed edit. Compare with the current version.')}</small>
          <small>{t('نسخهٔ سرور', 'Server version')} · <bdi>{row ? [title, row.version,
            row.value?.plannedDate, row.value?.plannedTime, state(row.value?.state)].join(' ') :
            t('موردی پیدا نشد','Record unavailable')}</bdi></small>
          {d.type === 'SetTaskProject' && <small>{t(
            'پروژه یا کار را دوباره بررسی کن. کنار گذاشتن درخواست، خود کار را حذف نمی‌کند.',
            'Review the task and project again. Discarding this request keeps the task.')}</small>}
          {repropose(cloud,item) && <button className="primary" data-testid="cloud-queue-apply" disabled={busy || offline}
            onClick={() => decide(item,true)}>{d.type === 'TrashTask' ?
            t('تأیید حذف کل کار فعلی و همهٔ نوبت‌ها','Confirm trashing current task and every occurrence') :
            t('اعمال تغییر من روی نسخهٔ فعلی','Apply my change to this version')}</button>}
        </>}
        {item.status === 'checking' ?
          <small>{t('رسید باید بررسی شود. دوباره ارسال نمی‌شود.', 'Awaiting receipt check. Will not send again.')}</small> :
          <button data-testid="cloud-queue-drop" className="subtle" disabled={busy} onClick={() => decide(item,false)}>
            {item.recovery ? t('بررسی کردم، بدون ارسال ببند','Reviewed, close without sending') :
              t('کنار گذاشتن تغییر محلی','Discard local change')}</button>}
      </div>
    })}
  </section>
}
