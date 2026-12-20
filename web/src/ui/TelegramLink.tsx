import { useState } from 'react'
import { Api, type Access } from '../sync/cloud'

type State = { enabled: boolean; linked: boolean; today?: boolean; drafts?: boolean; draftsAvailable?: boolean; subject?: string | null }
type Props = { api: Api; access: Access; t: (fa: string, en: string) => string }
export function TelegramLink({api,access,t}: Props) {
  const [state,set] = useState<State>()
  const [link,setLink] = useState('')
  const [busy,wait] = useState(false)
  const [message,tell] = useState('')
  const [password,secret] = useState('')
  const [code,answer] = useState('')
  async function act(action: 'status'|'start'|'confirm'|'disconnect'|'today'|'drafts') {
    wait(true)
    tell('')
    secret('')
    answer('')
    try {
      await api.verify(access)
      if (action === 'start') {
        setLink('')
        const {bot,nonce} = await api.call<{bot:string;nonce:string}>('telegram/start',{})
        if (!/^[a-z0-9_]{5,32}$/i.test(bot) || !/^[a-zA-Z0-9_-]{43}$/.test(nonce)) throw Error()
        setLink('https://t.me/'+bot+'?start='+nonce)
        set({enabled:true,linked:false})
        return
      }
      if (action !== 'status') {
        const change = action === 'confirm' ? { code }
          : action === 'today' || action === 'drafts' ? { enabled: !state?.[action] } : {}
        await api.call('telegram/'+action,{subject:state?.subject,password,...change})
        setLink('')
      }
      const result = await api.call<State>('telegram/link')
      set(result)
      if (result.subject || !result.enabled) setLink('')
      if (action==='disconnect') tell(t('اتصال قطع شد.','Disconnected.'))
    } catch {
      tell(t('درخواست انجام نشد. وضعیت اتصال را دوباره بررسی کنید.','Request failed. Check link status again.'))
    } finally { wait(false) }
  }
  return <details onToggle={e=>{if(!e.currentTarget.open){secret('');answer('');setLink('');set(undefined)}}}>
    <summary>{t('اتصال تلگرام','Telegram link')}</summary>
    <fieldset disabled={busy} className="cloud-stack">
      <button type="button" onClick={()=>act('status')}>{t('بررسی وضعیت اتصال','Check link status')}</button>
      {state && !state.enabled && <small>{t('اتصال جدید غیرفعال است.','New links are disabled.')}</small>}
      {state?.enabled && !state.linked && <button type="button" onClick={()=>act('start')}>
        {t('ساخت پیوند پنج‌دقیقه‌ای جدید','Create a new five-minute link')}</button>}
      {link && <>
        <a href={link} target="_blank" rel="noreferrer noopener">{t('باز کردن ربات خصوصی','Open the private bot')}</a>
        <small>{t('ربات را شروع کنید و بعد وضعیت را بررسی کنید. لینک و کد را به کسی ندهید.',
          'Start the bot, then check status. Never share the link or code.')}</small>
      </>}
      {state?.subject && (state.enabled || state.linked) && <>
        <strong>{state.linked?t('تلگرام متصل است','Telegram linked'):t('شناسه را با پیام ربات مقایسه کنید','Match the ID in the bot reply')} · <bdi>{state.subject}</bdi></strong>
        {!state.linked && <label>{t('کد ربات','Bot code')}
          <input value={code} inputMode="numeric" maxLength={8} autoComplete="off" onChange={e=>answer(e.target.value)}/></label>}
        <label>{t('رمز حساب همراه','Hamrah password')}
          <input type="password" autoComplete="current-password" value={password} onChange={e=>secret(e.target.value)}/></label>
        {state.linked && (state.enabled || state.today) && <>
          <small>{t('با فعال‌سازی، دستور /today در چت خصوصی نام کارها، هزینه و سررسیدهای امروز را نشان می‌دهد. پیام‌ها در تلگرام می‌مانند.',
            'Enable /today to show task names, spending and payments due in private chat. Telegram retains messages.')}</small>
          <button type="button" disabled={!password} onClick={()=>act('today')}>
            {state.today?t('غیرفعال کردن گزارش امروز','Disable Today'):t('فعال کردن گزارش امروز','Enable Today')}
          </button>
        </>}
        {state.linked && (state.draftsAvailable || state.drafts) && <>
          <small>{t('با اجازهٔ جداگانه، متن چت خصوصی ربات برای ساخت و ویرایش پیش‌نویس به همراه می‌رسد. تأیید نهایی در همراه انجام می‌شود. پیام‌ها در تلگرام می‌مانند.',
            'With separate consent, private bot messages go to Hamrah to create and edit drafts. Final approval happens in Hamrah. Telegram retains messages.')}</small>
          <button type="button" disabled={!password} onClick={()=>act('drafts')}>
            {state.drafts?t('غیرفعال کردن پیش‌نویس تلگرام','Disable Telegram drafts'):t('فعال کردن پیش‌نویس تلگرام','Enable Telegram drafts')}
          </button>
        </>}
        <button type="button" disabled={!password || (!state.linked && !/^[0-9]{8}$/.test(code))}
          onClick={()=>act(state.linked?'disconnect':'confirm')}>{state.linked?t('قطع اتصال','Disconnect'):t('تأیید اتصال','Confirm link')}</button>
      </>}
      <small role="status">{message}</small>
    </fieldset>
  </details>
}
