import { expect, test } from '@playwright/test'
import { seal } from '../src/storage/backup'
import { readFile } from 'node:fs/promises'
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }

test('download locally, preview in a fresh profile and restore guest history offline', async ({ browser, page, baseURL }) => {
  const passphrase = 'رمز ساختگی آزمون ۱۲۳'
  const field = (name: string) => page.getByTestId(name)
  await page.setViewportSize({ width: 360, height: 800 })
  await page.clock.setFixedTime(new Date(guest.capturedAt))
  await page.goto('/')
  await expect(field('offline-ready')).toBeVisible()
  await page.context().setOffline(true)
  await page.locator('#message').fill(guest.cases[0].text)
  for (const id of ['review', 'large', 'save-both', 'approve', 'history']) await field(id).click()
  await expect(field('expense-row')).toHaveCount(1)
  await expect(field('task-row')).toContainText(guest.cases[0].taskTitle)
  await field('backup-open').click()
  await field('backup-password').fill(passphrase)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await field('backup-again').fill(passphrase + 'x')
  await expect(field('backup-submit')).toBeDisabled()
  await field('backup-again').fill(passphrase)
  const download = page.waitForEvent('download')
  await field('backup-submit').click()
  const archive = await download
  expect(archive.suggestedFilename()).toMatch(/\.hmrb$/)
  const buffer = await readFile(await archive.path())
  expect(buffer.includes(guest.cases[0].taskTitle)).toBe(false)
  const profile = await browser.newContext({ baseURL, timezoneId: guest.timeZone, viewport: {width: 320, height: 760} })
  try {
    const restored = await profile.newPage()
    const row = (name: string) => restored.getByTestId(name)
    await restored.clock.setFixedTime(new Date(guest.capturedAt))
    await restored.goto('/')
    await expect(row('offline-ready')).toBeVisible()
    await restored.evaluate(async () => { await navigator.serviceWorker.ready })
    await profile.setOffline(true)
    for (const id of ['lang', 'history', 'backup-open', 'backup-switch']) await row(id).click()
    await row('backup-file').setInputFiles({ name: archive.suggestedFilename(), mimeType: 'application/octet-stream', buffer })
    expect(await restored.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
    await row('backup-password').fill(passphrase + 'x')
    await row('backup-submit').click()
    await expect(restored.getByText('Invalid password or file.')).toBeVisible()
    await expect(row('backup-preview')).toHaveCount(0)
    await row('backup-password').fill(passphrase)
    await row('backup-submit').click()
    await expect(row('backup-preview')).toContainText('1 task')
    await expect(row('backup-preview')).toContainText('1 purchase')
    await expect(row('expense-row')).toHaveCount(0)
    await expect(row('task-row')).toHaveCount(0)
    await row('backup-submit').click()
    await expect(row('expense-row')).toHaveCount(1)
    await expect(row('task-row')).toContainText(guest.cases[0].taskTitle)
    await restored.reload()
    await row('history').click()
    await expect(row('expense-row')).toContainText('250,000')
    await expect(row('task-row')).toContainText(guest.cases[0].taskTitle)
  } finally { await profile.close() }
})

test('guest project preview can be cancelled and archived history is reviewable after restart', async ({page}) => {
  const account = {opening:null, negative:'warn' as const, unknown:'warn' as const}
  const password = 'Synthetic guest project'
  const buffer = Buffer.from(await seal({
    id:crypto.randomUUID(), savedAt:'2028-03-01T10:00:00Z', tasks:[], entries:[],
    accounts:{wallet:account, bank:account},
    projects:[{id:crypto.randomUUID(), title:'Read books', archived:true, taskIds:[], start:null, deadline:null,
      goals:[{id:crypto.randomUUID(), title:'Chapters', unit:'chapters', target:'20', source:'manual', due:null,
        history:[{id:crypto.randomUUID(), sequence:1, day:'2028-02-29', amount:'12'}]}]}],
  }, password))
  const field = (name: string) => page.getByTestId(name)
  await page.goto('/')
  await expect(field('offline-ready')).toBeVisible()
  await page.context().setOffline(true)
  for (const id of ['lang','history']) await field(id).click()
  for (const cancel of [true,false]) {
    await field('backup-open').click()
    await expect(page.getByText('Guest projects including archived', {exact:false})).toHaveCount(0)
    await field('backup-switch').click()
    await field('backup-file').setInputFiles({name:'guest.hmrb', mimeType:'application/octet-stream', buffer})
    await field('backup-password').fill(password)
    await field('backup-submit').click()
    await expect(field('backup-preview')).toContainText('1 project')
    if (cancel) await page.getByRole('button',{name:'Close', exact:true}).click()
    else await field('backup-submit').click()
  }
  await expect(page.getByText('Guest data restored.')).toBeVisible()
  await page.reload()
  for (const id of ['history','backup-open']) await field(id).click()
  await page.getByText('Guest projects including archived', {exact:false}).click()
  await page.getByText('Read books · Archived').click()
  await expect(page.getByText('Chapters · 12 / 20 chapters')).toBeVisible()
})
