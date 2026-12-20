import { expect, test } from '@playwright/test'

test('Telegram draft consent is separate from Today and can be revoked while unavailable', async ({ page }) => {
  const workspaceId = '00000000-0000-4000-8000-000000000001'
  const replica = { workspaceId, epoch: 'example', schemaVersion: 1 }
  const calls: unknown[] = []
  let drafts = false
  await page.route('**/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(4)
    if (path === 'auth/session') return route.fulfill({ json: {
      userId: 'owner', deviceId: 'browser', sessionId: 'session', workspaceIds: [workspaceId],
    } })
    if (path === 'capabilities') return route.fulfill({ json: { supportedSchemas: [1], supportedCommands: [] } })
    if (path === 'sync/snapshot') return route.fulfill({ json: {
      ...replica, records: [], finalCursor: 'zero', asOfRevision: '0',
    } })
    if (path === 'sync/changes') return route.fulfill({ json: {
      ...replica, batches: [], nextCursor: 'zero', hasMore: false,
    } })
    if (path === 'auth/csrf') return route.fulfill({ json: { token: 'test-token' } })
    if (path === 'sync/ack') return route.fulfill({ status: 204 })
    if (path === 'telegram/link') return route.fulfill({ json: {
      subject: '12345', linked: true, today: true, enabled: true, drafts, draftsAvailable: calls.length === 0,
    } })
    if (path === 'telegram/drafts') {
      const body = request.postDataJSON()
      calls.push([path, body, request.headers()['x-csrf-token']])
      drafts = body.enabled
      return route.fulfill({ status: 204 })
    }
    return route.fulfill({ status: 404 })
  })

  await page.goto('/')
  await page.getByTestId('cloud-open').click()
  await page.getByText('اتصال تلگرام', { exact: true }).click()
  await page.getByRole('button', { name: 'بررسی وضعیت اتصال' }).click()
  const enable = page.getByRole('button', { name: 'فعال کردن پیش‌نویس تلگرام', exact: true })
  const disable = page.getByRole('button', { name: 'غیرفعال کردن پیش‌نویس تلگرام', exact: true })
  const password = page.getByLabel('رمز حساب همراه')
  const sample = 'Synthetic-Pass-012345'
  await expect(enable).toBeDisabled()
  await expect(page.getByRole('button', { name: 'غیرفعال کردن گزارش امروز' })).toBeVisible()
  await password.fill(sample)
  await enable.click()
  await expect(disable).toBeDisabled()
  await expect(password).toHaveValue('')
  await password.fill(sample)
  await disable.click()
  await expect(disable).toHaveCount(0)
  await expect(enable).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'غیرفعال کردن گزارش امروز' })).toBeVisible()
  expect(calls).toEqual([true, false].map(enabled =>
    ['telegram/drafts', { subject: '12345', password: sample, enabled }, 'test-token']))
})
