import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }

const passphrase = 'رمز ساختگی آزمون ۱۲۳'
const width = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)

async function start(page: Page, en = false) {
  await page.clock.setFixedTime(new Date(guest.capturedAt))
  await page.goto('/')
  await expect(page.getByTestId('offline-ready')).toBeVisible()
  if (en) await page.getByTestId('lang').click()
}
const press = async (page: Page, ...ids: string[]) => {
  for (const id of ids) await page.getByTestId(id).click()
}

test('income is reviewed, saved, totalled, corrected and restored from a backup', async ({ browser, page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await start(page)
  await expect(page.getByTestId('received')).toHaveText('۰ تومان')
  await page.context().setOffline(true)
  await page.locator('#message').fill('علی بهم ۵۰۰ هزار تومان داد، فردا ساعت ۹ با سارا تماس بگیرم')
  await press(page, 'review')
  await expect(page.getByTestId('type-income')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.review')).toContainText('۵۰۰٬۰۰۰ تومان')
  expect(await width(page)).toBeLessThanOrEqual(1)
  // Received money never lowers the balance, so no warning stands between the review and the record.
  await press(page, 'save-both')
  await expect(page.getByTestId('income-row')).toContainText('۵۰۰٬۰۰۰ تومان')
  await expect(page.getByTestId('expense-row')).toHaveCount(0)
  await expect(page.getByTestId('received')).toHaveText('۵۰۰٬۰۰۰ تومان')
  await expect(page.getByTestId('spent')).toHaveText('۰ تومان')

  await press(page, 'history', 'correct')
  await page.locator('#correct-irr').fill('6000000')
  await press(page, 'apply-correction')
  await expect(page.getByTestId('received')).toHaveText('۶۰۰٬۰۰۰ تومان')
  expect(await width(page)).toBeLessThanOrEqual(1)

  await press(page, 'backup-open')
  await page.getByTestId('backup-password').fill(passphrase)
  await page.getByTestId('backup-again').fill(passphrase)
  const download = page.waitForEvent('download')
  await press(page, 'backup-submit')
  const buffer = await readFile(await (await download).path())
  expect(buffer.subarray(0, 5).toString()).toBe('HMRB6')

  const profile = await browser.newContext({ baseURL, timezoneId: guest.timeZone, viewport: { width: 320, height: 760 } })
  try {
    const restored = await profile.newPage()
    await start(restored, true)
    await press(restored, 'history', 'backup-open', 'backup-switch')
    await restored.getByTestId('backup-file').setInputFiles({ name: 'guest.hmrb', mimeType: 'application/octet-stream', buffer })
    await restored.getByTestId('backup-password').fill(passphrase)
    await press(restored, 'backup-submit')
    await expect(restored.getByTestId('backup-preview')).toContainText('0 purchases · 1 income')
    await press(restored, 'backup-submit')
    await expect(restored.getByTestId('income-row')).toContainText('600,000 tomans')
    await expect(restored.getByTestId('received')).toHaveText('600,000 tomans')
    await restored.reload()
    await expect(restored.getByTestId('received')).toHaveText('600,000 tomans')
  } finally { await profile.close() }
})

test('the person can choose income, and can change a wrong guess in both directions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await start(page, true)
  // The direction of a card to card transfer is unclear, so the person chooses.
  await page.locator('#message').fill('۲ میلیون تومان کارت به کارت کردم')
  await press(page, 'review', 'as-income')
  await expect(page.getByTestId('type-income')).toHaveAttribute('aria-pressed', 'true')
  await press(page, 'save-income')
  await expect(page.getByTestId('received')).toHaveText('2,000,000 tomans')

  await page.locator('#message').fill('۵۰ هزار تومان ناهار')
  await press(page, 'review')
  await expect(page.getByTestId('type-expense')).toHaveAttribute('aria-pressed', 'true')
  await press(page, 'type-income')
  await expect(page.getByTestId('save-income')).toBeVisible()
  await expect(page.locator('.review')).not.toContainText('Food')
  await press(page, 'type-expense')
  await press(page, 'save-expense', 'approve')
  await expect(page.getByTestId('spent')).toHaveText('50,000 tomans')
  await expect(page.getByTestId('received')).toHaveText('2,000,000 tomans')
})

test('a sale without an amount asks for it before saving', async ({ page }) => {
  await start(page)
  await page.locator('#message').fill('گوشیم رو فروختم ۱۰ میلیون')
  await press(page, 'review')
  await expect(page.getByTestId('save-income')).toHaveCount(0)
  await expect(page.locator('.review .choices button')).toHaveText(['خرید', 'درآمد', '۱۰٬۰۰۰٬۰۰۰ تومان', 'مبلغ دیگر'])
  await press(page, 'large', 'save-income')
  await expect(page.getByTestId('received')).toHaveText('۱۰٬۰۰۰٬۰۰۰ تومان')
})

test('an unread clause is shown and a small amount is asked about', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await start(page)
  await page.locator('#message').fill('کرایه تاکسی ۸۰ تومن شد، سلام خوبی، فردا ساعت هفت و نیم ورزش')
  await press(page, 'review')
  await expect(page.getByTestId('unread')).toContainText('سلام خوبی')
  await expect(page.locator('.review')).toContainText('07:30')
  const choices = page.locator('.review .choices button', { hasText: 'تومان' })
  await expect(choices).toHaveText([/۸۰٬۰۰۰ تومان/, /۸۰ تومان/])
  expect(await width(page)).toBeLessThanOrEqual(1)
  await choices.first().click()
  await press(page, 'save-both', 'approve')
  await expect(page.getByTestId('spent')).toHaveText('۸۰٬۰۰۰ تومان')
  await press(page, 'history')
  await expect(page.getByTestId('task-row')).toContainText('ورزش')
})
