import { expect, test } from '@playwright/test'
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }

test('retires only an old Hamrah shell and preserves a guest edit across activation and offline reload', async ({ page, context }) => {
  const writes: string[] = []
  context.on('request', request => {
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.method())
  })
  const old = 'hamrah-shell-synthetic-previous'
  const unrelated = 'synthetic-other-app-cache'
  await page.addInitScript(() => {
    if (navigator.serviceWorker.controller) return
    const register = navigator.serviceWorker.register.bind(navigator.serviceWorker)
    const activationGate = new Promise<void>(resolve => {
      window.addEventListener('test:register-shell', () => resolve(), { once: true })
    })
    navigator.serviceWorker.register = async (...args) => {
      await activationGate
      return register(...args)
    }
  })

  const f = (id: string) => page.getByTestId(id)
  try {
    await page.clock.setFixedTime(new Date(guest.capturedAt))
    await page.goto('/')
    await expect(page.locator('#message')).toBeVisible()

    await page.evaluate(async ({ old, unrelated }) => {
      await (await caches.open(old)).put('/synthetic-old-shell', new Response('stale'))
      await (await caches.open(unrelated)).put('/synthetic-other-shell', new Response('keep'))
    }, { old, unrelated })

    await page.locator('#message').fill(guest.cases[0].text)
    for (const id of ['review', 'large', 'save-both', 'approve', 'history']) await f(id).click()
    await expect(f('expense-row')).toHaveCount(1)
    await expect(f('task-row')).toContainText(guest.cases[0].taskTitle)
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull()
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event('test:register-shell')))
  }

  await expect(f('offline-ready')).toBeVisible()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')
  const cacheState = await page.evaluate(async unrelated => ({
    keys: await caches.keys(),
    other: await (await caches.open(unrelated)).match('/synthetic-other-shell').then(response => response?.text()),
  }), unrelated)
  expect(cacheState.keys).not.toContain(old)
  expect(cacheState.keys.filter(key => key.startsWith('hamrah-shell-'))).toHaveLength(1)
  expect(cacheState.other).toBe('keep')

  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('#message')).toBeVisible()
  await f('history').click()
  await expect(f('expense-row')).toHaveCount(1)
  await expect(f('task-row')).toContainText(guest.cases[0].taskTitle)
  expect(writes).toEqual([])
})
