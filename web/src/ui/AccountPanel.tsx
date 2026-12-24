import { useState } from 'react'
import { money, reassess, type Entry, type Policy, type Wallet } from '../finance/money'
import type { Space } from '../confirmation/decision'
import type { Command } from '../storage/local'
import { uuid7 } from '../ids'

type Props = {
  accounts: Space['accounts']
  entries: Entry[]
  entry?: Entry
  t: (fa: string, en: string) => string
  busy: boolean
  submit: (command: Command) => void
  close: () => void
}

export function AccountPanel({ accounts, entries, entry, t, busy, submit, close }: Props) {
  const [wallet, setWallet] = useState<Wallet>(entry?.wallet ?? 'wallet')
  const [irr, setIrr] = useState(entry?.irr ?? '')
  const [settings, setSettings] = useState(accounts)
  const [approval, setApproval] = useState(false)
  const amount = money(irr, 'rial')
  const warning =
    entry && 'irr' in amount
      ? reassess(accounts[wallet], entries, entry, amount.irr)
      : null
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
        if (!entry) return submit({ kind: 'accounts', accounts: settings })
        if (!('irr' in amount) || !warning || warning.policy === 'block') return
        if (warning.policy === 'warn' && !approval) return setApproval(true)
        submit({
          kind: 'correct',
          id: entry.id,
          irr: amount.irr,
          operationId: uuid7(),
          approve: approval,
        })
      }}
    >
      {entry ? (
        <>
          <h3>
            {t('اصلاح مبلغ', 'Correct amount')} · {entry.title}
          </h3>
          <p>
            {entry.income
              ? t('گزارش روز اصلی درآمد تغییر می‌کند.', 'This updates the report of the day you received it.')
              : t('گزارش روز اصلی خرید تغییر می‌کند.', 'This updates the original purchase date’s report.')}
          </p>
          <label>
            {t('مبلغ جدید به ریال', 'New amount in rials')}
            <input
              id="correct-irr"
              required
              autoFocus
              dir="ltr"
              inputMode="numeric"
              value={irr}
              maxLength={30}
              onChange={(e) => {
                setApproval(false)
                setIrr(e.target.value)
              }}
            />
          </label>
          {'error' in amount && (
            <p className="err" role="alert">
              {t('مبلغ ریالی معتبر وارد کن.', 'Enter a valid rial amount.')}
            </p>
          )}
          {warning?.policy === 'block' && (
            <p role="alert">
              {t('این حساب اجازهٔ اصلاح با این مبلغ را نمی‌دهد.', 'Account policy blocks this amount.')}
            </p>
          )}
          {approval && (
            <p className="warning" role="alert">
              {warning?.code === 'balance.unknown'
                ? t('مانده نامشخص است. اصلاح شود؟', 'Balance unknown. Save correction?')
                : t('مانده منفی می‌شود. اصلاح شود؟', 'Balance would be negative. Save correction?')}
            </p>
          )}
        </>
      ) : (
        <>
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
        </>
      )}
      <button
        className="primary"
        data-testid={entry ? (approval ? 'approve-correction' : 'apply-correction') : 'apply-settings'}
        disabled={
          busy ||
          (!!entry &&
            (!warning || warning.policy === 'block' || ('irr' in amount && amount.irr === entry.irr)))
        }
      >
        {approval ? t('تأیید اصلاح', 'Confirm correction') : t('ذخیرهٔ تغییر', 'Save changes')}
      </button>
      <button type="button" data-testid="cancel-panel" onClick={close}>
        {t('انصراف', 'Cancel')}
      </button>
    </form>
  )
}
