// Run from web/ against the local Hamrah.ClientFixture only. This never targets staging.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'

const dir = process.env.HAMRAH_FIXTURE
const { run, url } = JSON.parse(await readFile(join(dir, 'run.json'), 'utf8'))
if (!/^https:\/\/127\.0\.0\.1:\d+$/.test(url) || !/^[0-9a-f]{32}$/.test(run)) throw Error('Invalid test fixture')
const cross = process.argv.includes('--android')
const username = (cross ? 'android_' : 'web_') + run.slice(0,20)
const password = 'Synthetic-' + run
const guest = JSON.parse(await readFile('../tests/fixtures/guest.json', 'utf8'))
const browser = await chromium.launch({ channel: process.env.HAMRAH_BROWSER || undefined })
const context = await browser.newContext({
  ignoreHTTPSErrors: true, serviceWorkers: 'block', timezoneId: 'Asia/Tehran',
  viewport: { width: 360, height: 800 }
})
const page = await context.newPage()
page.setDefaultTimeout(15000)
const field = name => page.getByTestId(name)
const click = name => field('cloud-' + name).click()
const ready = () => expect(field('cloud-ready')).toBeVisible({ timeout: 15000 })
const requests = []
const errors = []
let dropped = false
let stateReplyLost = false
page.on('pageerror', e => errors.push(e.name))
await page.route('**/*', async route => {
  const request = route.request()
  const address = new URL(request.url())
  if (address.origin !== url) return route.abort()
  const path = address.pathname
  if (path.startsWith('/v1/')) requests.push(path)
  if (cross && path === '/v1/sync/push' && !stateReplyLost) {
    const response = await route.fetch()
    if (response.status() === 200) {
      stateReplyLost = true
      return route.abort()
    }
    return route.fulfill({ response })
  }
  if (path === '/v1/guest/chunks' && request.postDataJSON().balanceReview && !dropped) {
    // Drop a genuine committed response, then close and reopen the connection panel.
    const response = await route.fetch()
    if (response.status() === 200) {
      dropped = true
      return route.abort()
    }
    return route.fulfill({ response })
  }
  return route.continue()
})
page.on('response', r => {
  if (r.url().includes('/v1/')) console.log(r.status(), new URL(r.url()).pathname.replace(/[a-f0-9-]{36}/g, '<id>'))
})
try {
  await page.goto(url)
  await page.locator('#message').fill(guest.cases[0].text)
  await field('review').click()
  await field('large').click()
  await field('save-both').click()
  await field('approve').click()
  await expect(field('approve')).toHaveCount(0)
  expect(requests).toEqual([])
  await click('open')
  if (!cross) await click('register')
  await field('cloud-username').fill(username)
  await field('cloud-password').fill(password)
  await click(cross ? 'login' : 'complete')
  await ready()
  expect(requests.filter(path => path === '/v1/auth/register')).toHaveLength(cross ? 0 : 1)
  expect(requests).not.toContain('/v1/auth/email')
  expect(requests).not.toContain('/v1/auth/complete')
  await expect(field('cloud-preview')).toBeEnabled()
  expect(requests.filter(path => path.startsWith('/v1/guest/'))).toEqual([])
  const before = cross ? 1 : 0
  await expect(field('cloud-task')).toHaveCount(before)
  await expect(field('cloud-expense')).toHaveCount(before)
  if (cross) {
    // Reopen the exact occurrence completed on Android before adding the independent web pair.
    const action = field('cloud-task-toggle')
    await expect(action).toHaveAttribute('aria-pressed', 'true')
    await field('cloud-offline-enable').click()
    await expect(field('cloud-offline-enable')).toBeChecked()
    await expect(field('cloud-offline-enable')).toBeEnabled()
    await context.setOffline(true)
    await expect(field('cloud-offline')).toBeVisible()
    await action.click()
    await expect(field('cloud-outbox')).toBeVisible()
    expect(requests).not.toContain('/v1/sync/push')
    await context.setOffline(false)
    await expect(action).toHaveAttribute('aria-pressed', 'false', { timeout: 15000 })
    await expect(field('cloud-outbox')).toHaveCount(0)
    expect(stateReplyLost).toBe(true)
    expect(requests.some(p => p.startsWith('/v1/sync/receipts/'))).toBeTruthy()
    await expect(field('cloud-expense')).toHaveCount(1)
    expect(requests.filter(path => path === '/v1/sync/push')).toHaveLength(1)
  }
  await click('preview')
  await click('cancel')
  await click('preview')
  await click('approve')
  await expect(field('cloud-warning-confirm')).toBeVisible({ timeout: 12000 })
  await expect(field('cloud-expense')).toHaveCount(before)
  await click('warning-confirm')
  await expect.poll(() => dropped).toBe(true)
  await page.reload()
  await click('open')
  await ready()
  await click('resume')
  await expect(field('cloud-preview')).toBeEnabled({ timeout: 15000 })
  await click('refresh')
  await expect(field('cloud-refresh')).toBeEnabled()
  await expect(field('cloud-expense')).toHaveCount(before + 1)
  await expect(field('cloud-task')).toHaveCount(before + 1)
  expect(requests.some(p => p.startsWith('/v1/sync/receipts/'))).toBeTruthy()
  expect(requests).toContain('/v1/sync/ack')
  expect(requests.filter(p => p === '/v1/guest/chunks')).toHaveLength(2)
  expect(await page.locator('dialog').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  if (!cross) {
    await click('task-move')
    await field('cloud-move-date').fill('2031-02-20')
    await field('cloud-move-time').fill('10:45')
    await click('edit-confirm')
    await expect(field('cloud-edit-confirm')).toHaveCount(0)
    await click('task-trash')
    await click('edit-confirm')
    await expect(field('cloud-task')).toHaveCount(0)
    await click('trash-open')
    await click('task-restore')
    await click('edit-confirm')
    await expect(field('cloud-task')).toHaveCount(1)
    await expect(field('cloud-expense')).toHaveCount(1)
    await field('finance-new').click()
    await field('finance-mode').selectOption('wallet')
    await field('finance-name').fill('Field wallet')
    await field('finance-amount').fill('200000')
    await field('finance-review').click()
    await field('finance-confirm').click()
    await expect(field('cloud-wallet')).toHaveCount(2)
    await field('cloud-offline-enable').click()
    await expect(field('cloud-offline-enable')).toBeChecked()
    await expect(field('cloud-offline-enable')).toBeEnabled()
    const pushes = () => requests.filter(path => path === '/v1/sync/push').length
    const previousPushes = pushes()
    await context.setOffline(true)
    await expect(field('cloud-offline')).toBeVisible()
    await field('finance-new').click()
    await field('finance-mode').selectOption('expense')
    await field('finance-source').selectOption({ label: 'Field wallet' })
    await field('finance-target').selectOption({ index: 1 })
    await field('finance-amount').fill('2500')
    await field('finance-name').fill('Bus')
    await field('finance-review').click()
    await field('finance-confirm').click()
    await expect(field('finance-outbox')).toContainText('Bus')
    await expect(field('finance-discard')).toBeEnabled()
    await expect(field('finance-send')).toBeDisabled()
    await expect(field('cloud-expense')).toHaveCount(1)
    expect(pushes()).toBe(previousPushes)
    await context.setOffline(false)
    await expect(field('cloud-offline')).toHaveCount(0, {timeout: 15000})
    await expect(field('finance-send')).toBeEnabled()
    // A foreground refresh must not post the draft without explicit approval.
    await click('refresh')
    await expect(field('finance-send')).toBeEnabled()
    await expect(field('finance-outbox')).toContainText('Bus')
    await expect(field('cloud-expense')).toHaveCount(1)
    expect(pushes()).toBe(previousPushes)
    await field('finance-send').click()
    await expect(field('finance-outbox')).toHaveCount(0)
    await expect(field('cloud-expense')).toHaveCount(2)
    await expect(field('cloud-expense').filter({hasText:'Bus'})).toHaveCount(1)
    expect(pushes()).toBe(previousPushes + 1)
    await field('finance-report').click()
    await field('report-period').selectOption('month')
    await field('budget-new').click()
    await field('budget-limit').fill('50000')
    await field('budget-save').click()
    await expect(field('budget-row')).toHaveCount(1)
    page.once('dialog', dialog => dialog.accept())
    await field('budget-remove').click()
    await expect(field('budget-row')).toHaveCount(0)
    await field('report-period').selectOption('all')
    await expect(field('report-net')).toBeVisible()
    const policy = field('cloud-wallet').filter({hasText:'Field wallet'}).getByTestId('finance-policy')
    await policy.click()
    await field('finance-policy-negative').selectOption('block')
    await field('finance-policy-review').click()
    await field('finance-confirm').click()
    await expect(field('finance-confirm')).toHaveCount(0)
    await policy.click()
    await expect(field('finance-policy-negative')).toHaveValue('block')
  }
  await click('logout')
  await expect(field('cloud-login')).toBeVisible()
  await page.reload()
  await field('history').click()
  await expect(field('expense-row')).toHaveCount(1)
  await expect(field('task-row')).toHaveCount(1)
  expect(errors).toEqual([])
  console.log(cross ? 'Android to web reconciliation passed' : 'Browser registration and recovery passed')
} catch (error) {
  console.error('Visible messages:', await page.locator('[role=alert]').allTextContents().catch(() => []), errors)
  throw error
} finally {
  await browser.close()
}
