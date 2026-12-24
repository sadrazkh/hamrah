import { expect, test, type Page } from '@playwright/test'
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }

async function expectNoClipping(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321)
  const controls = await page.locator('button:visible, input:visible, select:visible, textarea:visible').evaluateAll(
    elements => elements.every(element => {
      const bounds = element.getBoundingClientRect()
      const dialog = element.closest('dialog')
      const left = dialog?.getBoundingClientRect().left ?? 0
      const right = dialog?.getBoundingClientRect().right ?? innerWidth
      return bounds.left >= left - 1 && bounds.right <= right + 1
    }),
  )
  expect(controls).toBe(true)
}

for (const item of guest.cases) {
  test(item.id + ' — accessible keyboard review and account at reflow width', async ({ context, page }) => {
    const en = item.locale === 'en'
    const t = (fa: string, english: string) => en ? english : fa
    // A 1280 CSS pixel layout at 400% browser zoom reflows to 320 CSS pixels.
    await page.setViewportSize({ width: 320, height: 800 })
    await page.clock.setFixedTime(new Date(guest.capturedAt))
    await page.goto('/')
    await expect(page.getByTestId('offline-ready')).toBeVisible()
    if (en) await page.getByRole('button', { name: 'English' }).press('Enter')
    await context.setOffline(true)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('dir', en ? 'ltr' : 'rtl')
    await expect(page.getByRole('heading', { name: t('امروز', 'Today'), level: 1 })).toBeVisible()
    const message = page.getByRole('textbox', { name: t('پیام', 'Message'), exact: true })
    await message.fill(item.text)
    await message.press('Control+Enter')
    const heading = page.getByRole('heading', { name: t('بررسی پیشنهادها', 'Review suggestions') })
    await expect(heading).toBeFocused()
    const manual = page.getByRole('button', { name: t('مبلغ دیگر', 'Other amount') })
    await manual.press('Enter')
    const amount = page.getByRole('textbox', { name: t('مبلغ دقیق', 'Exact amount') })
    await expect(amount).toBeFocused()
    await expect(amount).toHaveAttribute('dir', 'ltr')
    await expectNoClipping(page)
    await page.getByRole('button', { name: t('انصراف', 'Cancel'), exact: true }).press('Enter')
    await expect(manual).toBeFocused()
    await manual.press('Enter')
    await amount.fill(guest.amountText)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('combobox', { name: t('واحد', 'Unit') })).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: t('ویرایش مبلغ', 'Edit amount') })).toBeFocused()
    await page.getByRole('button', { name: t('ثبت هر دو مورد', 'Save both') }).press('Enter')
    await expect(page.getByRole('heading', { name: t('ماندهٔ حساب مشخص نیست', 'Balance unknown') })).toBeFocused()
    await expectNoClipping(page)
    await page.getByRole('button', { name: t('با این وضعیت ثبت کن', 'Save anyway') }).press('Enter')
    await expect(message).toBeFocused()
    await page.reload()
    await expect(page.getByTestId('approve')).toHaveCount(0)
    await page.getByRole('button', { name: t('همهٔ ثبت‌ها', 'All records') }).press('Enter')
    const expense = page.getByTestId('expense-row')
    await expect(expense).toHaveCount(1)
    const formattedAmount = (250_000).toLocaleString(item.locale) + t(' تومان', ' tomans')
    await expect(expense.locator('bdi')).toHaveText(formattedAmount)
    await expect(page.getByTestId('task-row')).toHaveCount(1)
    const today = page.getByRole('button', { name: t('امروز', 'Today'), exact: true })
    await today.press('Enter')
    await expect(today).toHaveAttribute('aria-pressed', 'true')

    // The guest review above is offline. Make the separate account focus check
    // independent of browser timing for an offline session request.
    await page.route('**/v1/auth/session', route => route.fulfill({ status: 401 }))
    await context.setOffline(false)
    const account = page.getByRole('button', { name: t('حساب ابری', 'Cloud account') })
    await account.press('Enter')
    const dialog = page.getByRole('dialog', { name: t('حساب ابری', 'Cloud account') })
    const close = dialog.getByRole('button', { name: t('بستن', 'Close') })
    await expect(dialog.getByRole('heading', { name: t('حساب ابری', 'Cloud account') })).toBeFocused()
    await expect(close).toBeEnabled()
    const user = dialog.getByRole('textbox', { name: t('نام کاربری یا ایمیل قبلی', 'Username or existing email') })
    // The browser may start sequential navigation at a different point after
    // focusing a non-tabbable dialog heading. Verify both controls are reachable.
    for (let step = 0; step < 6; step++) {
      await page.keyboard.press('Tab')
      if (await user.evaluate(element => element === document.activeElement)) break
    }
    await expect(user).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(close).toBeFocused()
    await expectNoClipping(page)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(account).toBeFocused()
  })
}

/** Controls a finger can miss. A checkbox is reached through its label. */
const small = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLInputElement>('button, input, select, textarea, summary, a[href]')]
    .filter(element => element.checkVisibility()).flatMap(element => {
      const { width, height } = (element.type === 'checkbox' && element.closest('label') || element).getBoundingClientRect()
      const name = element.dataset.testid || element.getAttribute('aria-label') || element.innerText || element.id
      return width < 44 || height < 44 ? [`${name} ${width}x${height}`] : []
    }))

for (const en of [false, true]) {
  test('guest screens in ' + (en ? 'English' : 'Persian') + ' name every item and have reachable controls at 320 pixels', async ({ page }) => {
    const t = (fa: string, english: string) => en ? english : fa
    const press = async (...ids: string[]) => { for (const id of ids) await page.getByTestId(id).click() }
    const checked = async (place: string) => {
      expect(await small(page), place).toEqual([])
      await expectNoClipping(page)
    }
    const say = async (text: string, ...ids: string[]) => {
      await page.locator('#message').fill(text)
      await press('review', ...ids)
    }
    await page.setViewportSize({ width: 320, height: 800 })
    await page.clock.setFixedTime(new Date(guest.capturedAt))
    await page.goto('/')
    await expect(page.getByTestId('offline-ready')).toBeVisible()
    if (en) await press('lang')
    await page.context().setOffline(true)
    await checked('home')
    await page.locator('#message').fill(guest.cases[+en].text)
    await press('review')
    await checked('review')
    await press('manual')
    await checked('amount')
    await press('back', 'large', 'save-both')
    await checked('balance question')
    await press('approve')
    await say('علی بهم ۵۰۰ هزار تومان داد', 'save-income')

    const amount = (250_000).toLocaleString(en ? 'en' : 'fa')
    await expect(page.getByTestId('expense-row')).toHaveAccessibleName(
      new RegExp(`^${t('خرید', 'Expense')} · .+ · ${amount} ${t('تومان · امروز · کیف پول', 'tomans · Today · Wallet')}$`))
    await expect(page.getByTestId('income-row')).toHaveAccessibleName(new RegExp('^' + t('درآمد', 'Income') + ' · '))
    await press('history')
    const task = page.getByTestId('task-row')
    await expect(task).toHaveAccessibleName(new RegExp(`^${guest.cases[+en].taskTitle} · .+ · ${t('انجام‌نشده', 'Open')}$`))
    await checked('records')
    await press('task-edit')
    await checked('task form')
    await press('task-delete')
    await checked('delete question')
    await page.getByRole('button', { name: t('نگه داشتن کار', 'Keep the task') }).click()
    await press('cancel-panel')
    await page.getByTestId('correct').first().click()
    await checked('correction')
    await press('cancel-panel', 'settings')
    await checked('settings')
    await press('cancel-panel', 'privacy')
    await checked('lock')
    await press('privacy', 'erase-open', 'erase-next')
    await checked('erase')
    await press('erase-keep', 'backup-open')
    await checked('backup')
    for (const section of await page.locator('summary:visible').all()) await section.click()
    await page.getByRole('button', { name: t('برنامهٔ پرداخت جدید', 'New payment schedule') }).click()
    await page.getByRole('button', { name: t('یادداشت جدید', 'New note') }).click()
    await page.getByRole('button', { name: t('افزودن مورد چک‌لیست', 'Add checklist item') }).click()
    await checked('payments, notes and habits')

    // A day later the open task says that it is late, in the row and to a screen reader.
    await page.clock.setFixedTime(new Date('2026-12-20T10:00:00+03:30'))
    await page.reload()
    await press('history')
    await expect(task).toContainText(t('عقب‌افتاده', 'Overdue'))
    await expect(task).toHaveAccessibleName(new RegExp(t('عقب‌افتاده', 'Overdue') + '$'))
    await task.getByRole('button', { name: new RegExp('^' + t('انجام شد', 'Completed')) }).press('Enter')
    await expect(task).toHaveAccessibleName(new RegExp(t('انجام‌شده', 'Done') + '$'))
    await expect(task).not.toContainText(t('عقب‌افتاده', 'Overdue'))
  })
}

test('enabling the local lock removes saved records from a second open tab', async ({ context, page }) => {
  await page.clock.setFixedTime(new Date(guest.capturedAt))
  await page.goto('/')
  await page.getByRole('textbox', { name: 'پیام', exact: true }).fill(guest.cases[0].text)
  await page.getByTestId('review').click()
  await page.getByTestId('save-task').click()
  await expect(page.getByRole('status')).toContainText('کار ثبت شد')
  const second = await context.newPage()
  await second.goto('/')
  await second.getByTestId('history').click()
  await expect(second.getByTestId('task-row')).toContainText(guest.cases[0].taskTitle)

  await page.getByTestId('history').click()
  await page.getByTestId('privacy').click()
  for (const id of ['privacy-secret', 'privacy-again'])
    await page.getByTestId(id).fill('Synthetic-local-lock')
  await page.getByTestId('privacy-submit').click()
  await expect(second.getByTestId('gate-unlock')).toBeVisible()
  await expect(second.getByRole('textbox', { name: 'پیام', exact: true })).toHaveCount(0)
  await expect(second.getByText(guest.cases[0].taskTitle, { exact: true })).toHaveCount(0)

  await second.reload()
  await expect(second.getByTestId('gate-unlock')).toBeVisible()
  await second.getByTestId('gate-password').fill('Synthetic-local-lock')
  await second.getByTestId('gate-unlock').click()
  await second.getByTestId('history').click()
  await expect(second.getByTestId('task-row')).toContainText(guest.cases[0].taskTitle)
  await expect(page.getByTestId('gate-unlock')).toBeVisible()
})
