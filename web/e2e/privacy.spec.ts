import { test, expect } from '@playwright/test'

test('without a lock a pagehide event preserves in-progress input', async ({page}) => {
  await page.goto('/')
  const field = page.locator('#message')
  await field.fill('Still composing a reminder')
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted:true })))
  await page.getByTestId('history').waitFor()
  await expect(field).toHaveValue('Still composing a reminder')
})

test('browser lock survives restart and cannot be disabled with a wrong password', async ({page}) => {
  const f = (name:string) => page.getByTestId(name)
  const password = 'Synthetic-demo-123'
  await page.goto('/')
  await f('history').click()
  await f('privacy').click()
  await f('privacy-secret').fill(password)
  await f('privacy-again').fill(password)
  await f('privacy-submit').click()
  await expect(f('gate-unlock')).toBeVisible()
  await page.reload()
  await expect(page.locator('#message')).toHaveCount(0)
  await f('gate-password').fill('other-demo')
  await f('gate-unlock').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await f('gate-password').fill(password)
  await f('gate-unlock').click()
  await f('history').click()
  await f('privacy').click()
  await expect(f('lock-now')).toBeVisible()
  await f('privacy-secret').fill('other-demo')
  await f('privacy-submit').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await f('privacy-secret').fill(password)
  await f('privacy-submit').click()
  await expect(f('lock-now')).toHaveCount(0)
  await expect(page.locator('#message')).toBeVisible()
  await page.reload()
  await expect(page.locator('#message')).toBeVisible()
})

test('scheduled file goes to a chosen directory, restart respects interval and stop forgets key', async ({page}) => {
  // Browser's origin-private filesystem supplies a real serializable directory without a system dialog.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: () => navigator.storage.getDirectory(), configurable:true })
  })
  const f = (name:string) => page.getByTestId(name)
  await page.goto('/')
  await f('history').click()
  await f('privacy').click()
  await f('privacy-switch').click()
  for (const id of ['privacy-secret','privacy-again']) await f(id).fill('Synthetic-backup-1234')
  await f('privacy-submit').click()
  await expect(f('schedule-off')).toBeVisible()
  async function files() {
    return page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory()
      const headers = []
      for await (const name of (dir as unknown as {keys(): AsyncIterable<string>}).keys()) {
        if (name.endsWith('.hmrb')) {
          const file = await (await dir.getFileHandle(name)).getFile()
          headers.push(await file.slice(0,5).text())
        }
      }
      return headers
    })
  }
  expect(await files()).toEqual(['HMRB1'])
  await page.reload()
  await f('history').click()
  await f('privacy').click()
  await f('privacy-switch').click()
  await f('schedule-off').click()
  await expect(f('schedule-off')).toHaveCount(0)
  expect(await files()).toEqual(['HMRB1'])
})
