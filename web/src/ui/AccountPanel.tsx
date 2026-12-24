import { useState } from 'react'
import type { Policy, Wallet } from '../finance/money'
import type { Space } from '../confirmation/decision'
import type { Command } from '../storage/local'
import { Cancel, Changed, useSeen } from './editing'

type Props = {
  accounts: Space['accounts']
  t: (fa: string, en: string) => string
  busy: boolean
  submit: (command: Command) => void
  close: () => void
}

export function AccountPanel({ accounts, t, busy, submit, close }: Props) {
  const [wallet, setWallet] = useState<Wallet>('wallet')
  const [settings, setSettings] = useState(accounts)
  const dirty = JSON.stringify(settings) !== JSON.stringify(accounts)
  const { changed, accept } = useSeen(JSON.stringify(accounts), dirty, () => setSettings(accounts))
  const picker = (key: 'unknown' | 'negative') => (
    <label>
      {key === 'unknown'
        ? t('وقتی مانده نامعلوم است', 'Unknown balance')
        : t('وقتی مانده منفی می‌شود', 'Negative balance')}
      <select
        id={key}
        value={settings[wallet][key]}
        onChange={(e) =>
          setSettings({
            ...settings,
            [wallet]: { ...settings[wallet], [key]: e.target.value as Policy },
          })
        }
      >
        <option value="warn">{t('هشدار و تأیید', 'Ask before saving')}</option>
        <option value="block">{t('جلوگیری از ثبت', 'Block expense')}</option>
        <option value="allow">{t('مجاز بدون هشدار', 'Allow without warning')}</option>
      </select>
    </label>
  )
  return (
    <form
      className="fields"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && !changed) submit({ kind: 'accounts', accounts: settings })
      }}
    >
      <h3>{t('سیاست ثبت خرید', 'Expense policy')}</h3>
      <label>
        {t('حساب', 'Account')}
        <select
          id="account"
          autoFocus
          value={wallet}
          onChange={(e) => setWallet(e.target.value as Wallet)}
        >
          <option value="wallet">{t('کیف پول', 'Wallet')}</option>
          <option value="bank">{t('کارت بانکی', 'Bank card')}</option>
        </select>
      </label>
      <label>
        {t('ماندهٔ اولیه', 'Opening balance')}
        <select
          id="opening"
          value={settings[wallet].opening === null ? 'unknown' : 'zero'}
          onChange={(e) =>
            setSettings({
              ...settings,
              [wallet]: { ...settings[wallet], opening: e.target.value === 'zero' ? '0' : null },
            })
          }
        >
          <option value="unknown">{t('نامعلوم', 'Unknown')}</option>
          <option value="zero">{t('صفر قطعی', 'Known zero')}</option>
        </select>
      </label>
      {picker('unknown')}
      {picker('negative')}
      <small>
        {t(
          'تغییر ماندهٔ اولیه فقط بر محاسبهٔ مانده و هشدارها اثر دارد. خریدها تغییر نمی‌کنند.',
          'Opening balance affects the balance and warnings. Saved purchases stay unchanged.',
        )}
      </small>
      {changed && <Changed t={t} accept={accept} />}
      <button className="primary" data-testid="apply-settings" disabled={busy || changed}>
        {t('ذخیرهٔ تغییر', 'Save changes')}
      </button>
      <Cancel t={t} dirty={dirty} close={close} />
    </form>
  )
}
