import { expect, test } from '@playwright/test'

test('payment alert opt-in supports generic worker wake and foreground catch-up', async ({page, context}) => {
  const before = Date.parse('2026-12-31T20:34:59Z')
  const due = Date.parse('2026-12-31T20:35:00Z')
  await page.clock.setFixedTime(before)
  await context.grantPermissions(['notifications'])
  await page.goto('/')
  await expect(page.getByTestId('offline-ready')).toBeVisible()
  await page.getByTestId('lang').click()
  const panel = page.getByTestId('dues')
  await panel.locator('summary').click()
  await panel.getByText('New payment schedule').click()
  await panel.getByLabel('Payment title').fill('Private synthetic payment')
  await panel.getByLabel('Amount each').fill('39217')
  await panel.getByLabel('First due date').fill('2027-01-01')
  await panel.getByText('Schedule without spending').click()
  const remind = panel.getByLabel('Reminder time for all due payments in Tehran')
  await remind.fill('00:05')
  const enable = panel.getByRole('button', {name:'Enable payment notifications'})
  await enable.click()
  await expect(panel.getByRole('button', {name:'Turn off payment notifications'})).toBeVisible()
  const worker = context.serviceWorkers().find(w => w.url().endsWith('/sw.js'))!
  // Keep the worker path real, while avoiding dependence on the host OS notification center.
  const calls = await worker.evaluateHandle(() => {
    const recorded: string[] = []
    const registration = (self as unknown as {registration: ServiceWorkerRegistration}).registration
    registration.showNotification = async (_, options) => {
      recorded.push(options?.body ?? '')
    }
    return recorded
  })
  const wake = () => worker.evaluate(async instant => {
    Date.now = () => instant
    const work: Promise<unknown>[] = []
    self.dispatchEvent(Object.assign(new Event('periodicsync'), {
      tag:'hamrah-payment-due-v1', waitUntil: (result: Promise<unknown>) => work.push(result),
    }))
    await Promise.all(work)
    return work.length
  }, due)
  expect(await wake()).toBe(1)
  expect(await wake()).toBe(1)
  expect(await calls.jsonValue()).toEqual(['Open Hamrah to review due payments.'])
  await page.clock.setFixedTime(due + 31 * 60_000)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(panel.getByText('Open payments are due for review.')).toBeVisible()
  await expect(page.getByTestId('expense-row')).toHaveCount(0)
  await panel.getByRole('button', {name:'Turn off payment notifications'}).click()
  await expect(enable).toBeVisible()
  expect(await wake()).toBe(1)
  expect(await calls.jsonValue()).toEqual(['Open Hamrah to review due payments.'])
})

test('refused notification permission keeps the in-app due review available', async ({page}) => {
  await page.addInitScript(() => {
    Notification.requestPermission = async () => 'denied'
  })
  await page.goto('/')
  await page.getByTestId('lang').click()
  const panel = page.getByTestId('dues')
  await panel.locator('summary').click()
  await panel.getByLabel('Reminder time for all due payments in Tehran').fill('09:00')
  await panel.getByRole('button', {name:'Enable payment notifications'}).click()
  await expect(panel.getByText('Notifications were not allowed. Due payments are available in Hamrah.')).toBeVisible()
  await expect(panel.getByRole('button', {name:'New payment schedule'})).toBeVisible()
})
