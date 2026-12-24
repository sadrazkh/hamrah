import { expect, test, type Page } from '@playwright/test'
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }

async function start(page: Page) {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.clock.setFixedTime(new Date(guest.capturedAt))
  await page.goto('/')
  await expect(page.getByTestId('offline-ready')).toBeVisible()
  await page.context().setOffline(true)
}
const row = (page: Page, store: string) => page.evaluate(name => new Promise<Record<string, unknown>>((resolve, reject) => {
  const open = indexedDB.open('hamrah-local')
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const request = open.result.transaction(name).objectStore(name).getAll()
    request.onsuccess = () => { open.result.close(); resolve(request.result[0]) }
  }
}), store)

test('a Persian day is typed, explained and stored as the same ISO day', async ({ page }) => {
  await start(page)
  await page.locator('#message').fill('فردا ساعت ۹ با سارا تماس بگیرم')
  await page.getByTestId('review').click()
  await page.getByRole('button', { name: 'ویرایش کار' }).click()
  const day = page.getByLabel('تاریخ', { exact: true })
  const apply = page.getByRole('button', { name: 'اعمال تغییر' })
  await expect(day).toHaveValue('۱۴۰۵/۰۹/۲۷')

  await day.fill('۱۴۰۵/۷/۳۱')
  await expect(day).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText('تاریخ را مثل ۱۴۰۵/۱۰/۰۵ بنویس.')).toBeVisible()
  await expect(apply).toBeDisabled()
  // The unreadable text stays for correction, also after the field loses focus.
  await page.getByLabel('ساعت تهران').focus()
  await expect(day).toHaveValue('۱۴۰۵/۷/۳۱')

  await day.fill('1405/10/5')
  await expect(page.getByText('شنبه ۵ دی ۱۴۰۵')).toBeVisible()
  await page.getByLabel('ساعت تهران').focus()
  await expect(day).toHaveValue('۱۴۰۵/۱۰/۰۵')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await apply.click()
  await page.getByTestId('save-task').click()
  await expect(page.getByRole('status')).toContainText('کار ثبت شد')
  expect(await row(page, 'tasks')).toMatchObject({ dueDate: '2026-12-26', dueTime: '09:00' })
})

test('the day of an expense cannot be typed into the future', async ({ page }) => {
  await start(page)
  await page.locator('#message').fill('دیروز ۲۰۰ هزار تومان ناهار خریدم')
  await page.getByTestId('review').click()
  await page.getByRole('button', { name: 'ویرایش خرید' }).click()
  const day = page.getByLabel('تاریخ خرید')
  await day.fill('۱۴۰۵/۰۹/۲۷')
  await expect(page.getByText('تاریخ پس از بازهٔ مجاز است.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'اعمال تغییر' })).toBeDisabled()
  await day.fill('۱۴۰۵/۰۹/۲۰')
  await page.getByRole('button', { name: 'اعمال تغییر' }).click()
  await page.getByTestId('save-expense').click()
  await page.getByTestId('approve').click()
  await expect(page.getByRole('status')).toContainText('خرید ثبت شد')
  expect(await row(page, 'entries')).toMatchObject({ businessDate: '2026-12-11' })
})
