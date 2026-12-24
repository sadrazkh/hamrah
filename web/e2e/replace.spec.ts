import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { seal, unseal } from '../src/storage/backup'
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }

const password = 'Synthetic restore password'
const account = { opening: null, negative: 'warn' as const, unknown: 'warn' as const }
const task = (title: string) => ({ id: crypto.randomUUID(), title, dueDate: '2026-12-17', dueTime: '', done: false })
const archive = async (id: string = crypto.randomUUID()) => Buffer.from(await seal({
  id, savedAt: '2026-12-10T10:00:00Z', accounts: { wallet: account, bank: account }, entries: [],
  tasks: [task('Restored task'), task('Second restored task')],
}, password))

async function start(page: Page) {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.clock.setFixedTime(new Date(guest.capturedAt))
  await page.goto('/')
  await expect(page.getByTestId('offline-ready')).toBeVisible()
  await page.getByTestId('lang').click()
  await page.context().setOffline(true)
  await page.locator('#message').fill('Call Sara today at 6 pm')
  for (const id of ['review', 'save-task', 'history']) await page.getByTestId(id).click()
}
async function choose(page: Page, buffer: Buffer) {
  for (const id of ['backup-open', 'backup-switch']) await page.getByTestId(id).click()
  await page.getByTestId('backup-file').setInputFiles({ name: 'x.hmrb', mimeType: 'application/octet-stream', buffer })
  await page.getByTestId('backup-password').fill(password)
  await page.getByTestId('backup-submit').click()
}
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)

test('a backup replaces existing data only after a safety copy and a second confirmation', async ({ context, page }) => {
  await start(page)
  const second = await context.newPage()
  await second.clock.setFixedTime(new Date(guest.capturedAt))
  await second.goto('/')
  await choose(page, await archive())
  await expect(page.getByTestId('backup-preview')).toContainText('2 tasks · 0 purchases')
  await expect(page.getByTestId('backup-current')).toContainText('1 task · 0 purchases')
  await expect(page.getByTestId('backup-replace')).toHaveCount(0)
  expect(await overflow(page)).toBeLessThanOrEqual(1)

  let download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Make a safety copy and continue' }).click()
  const copy = await download
  expect(copy.suggestedFilename()).toBe('hamrah-before-restore-2026-12-17.hmrb')
  const saved = await unseal(new Uint8Array(await readFile(await copy.path())), password)
  expect(saved.tasks.map(t => t.title)).toEqual(['Call Sara'])
  await expect(page.getByTestId('backup-keep')).toBeFocused()
  await expect(page.getByTestId('backup-ask')).toContainText(copy.suggestedFilename())
  expect(await overflow(page)).toBeLessThanOrEqual(1)
  await expect(page.getByTestId('task-row')).toHaveCount(1)

  // A change in another tab after the copy stops the replacement.
  await second.getByTestId('task-row').getByRole('button', { name: /^Completed/ }).click()
  await expect(page.getByTestId('task-row').getByRole('button', { name: /^Completed/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('backup-replace').click()
  await expect(page.getByText('The data changed after the safety copy', { exact: false })).toBeVisible()
  await expect(page.getByTestId('task-row')).toHaveCount(1)

  download = page.waitForEvent('download')
  await page.getByTestId('backup-submit').click()
  await download
  await page.getByTestId('backup-replace').click()
  await expect(page.getByText('It replaced the earlier data on this device.', { exact: false })).toBeFocused()
  await expect(page.getByTestId('task-row')).toHaveCount(2)
  await expect(page.getByText('Call Sara')).toHaveCount(0)
  await expect(second.getByTestId('task-row')).toHaveCount(2)
  await page.reload()
  await page.getByTestId('history').click()
  await expect(page.getByTestId('task-row').first()).toContainText('estored task')
})

test('a failed safety copy is said plainly and keeping the data is one tap', async ({ page }) => {
  await start(page)
  await choose(page, await archive())
  await expect(page.getByTestId('backup-current')).toBeVisible()
  await page.evaluate(() => { crypto.subtle.encrypt = () => Promise.reject(Error('synthetic')) })
  await page.getByTestId('backup-submit').click()
  await expect(page.getByTestId('backup-ask')).toContainText('The safety copy could not be made')
  await page.getByTestId('backup-keep').click()
  await expect(page.getByTestId('task-row')).toContainText('Call Sara')
  await expect(page.getByTestId('backup-preview')).toHaveCount(0)
})

test('a half-written note holds back replacing and erasing until it is saved or cancelled', async ({ page }) => {
  await start(page)
  await page.getByText('Notes and journal').click()
  await page.getByRole('button', { name: 'New note' }).click()
  await page.getByLabel('Writing title').fill('Half written')
  await choose(page, await archive())
  await expect(page.getByTestId('backup-submit')).toBeDisabled()
  await expect(page.getByText('You have a half-written note.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByTestId('erase-open').click()
  await expect(page.getByTestId('erase-next')).toBeDisabled()
  await expect(page.getByLabel('Writing title')).toHaveValue('Half written')
  await page.getByRole('button', { name: 'Save writing' }).click()
  await expect(page.getByTestId('erase-contents')).toContainText('1 note')
  await page.getByTestId('erase-next').click()
  await expect(page.getByTestId('erase-confirm')).toBeEnabled()
})

test('erasing guest data takes three deliberate steps and leaves a usable, empty app', async ({ page }) => {
  await start(page)
  await page.locator('#message').fill(guest.cases[1].text)
  await page.getByTestId('review').click()
  await page.getByTestId('erase-open').click()
  await expect(page.getByTestId('erase-contents')).toContainText('1 task')
  await expect(page.getByTestId('erase-panel')).toContainText('unconfirmed assistant draft')
  await expect(page.getByTestId('erase-panel')).toContainText('cloud account, its data, your sign-in and the app lock do not change')
  await page.getByTestId('erase-next').click()
  await expect(page.getByTestId('erase-keep')).toBeFocused()
  expect(await overflow(page)).toBeLessThanOrEqual(1)
  await page.getByTestId('erase-keep').click()
  await expect(page.getByTestId('task-row')).toHaveCount(1)

  for (const id of ['erase-open', 'erase-next', 'erase-confirm']) await page.getByTestId(id).click()
  await expect(page.getByText('All guest data was erased from this device.')).toBeFocused()
  await expect(page.getByTestId('task-row')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('#message')).toBeVisible()
  await page.locator('#message').fill('Call Nima today at 6 pm')
  for (const id of ['review', 'save-task']) await page.getByTestId(id).click()
  await expect(page.getByTestId('task-row')).toContainText('Call Nima')
})
