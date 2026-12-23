import { expect, test, type Page } from '@playwright/test'
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }
import headers from '../../tests/fixtures/web-headers.json' with { type: 'json' }

// Every spec in this directory runs the built bundle under these headers. This one fails on any violation.
async function watch(page: Page) {
  const violations: string[] = []
  const external: string[] = []
  await page.exposeFunction('violated', (text: string) => { violations.push(text) })
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event =>
      (window as unknown as { violated(text: string): void }).violated(event.effectiveDirective + ' ' + event.blockedURI))
  })
  page.on('console', message => {
    if (message.text().includes('Content Security Policy')) violations.push(message.text())
  })
  page.context().on('request', request => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1') external.push(url.origin)
  })
  return { violations, external }
}

test('the production shell, font, worker, offline start and backup work inside the policy', async ({ page, context }) => {
  const { violations, external } = await watch(page)
  const field = (name: string) => page.getByTestId(name)
  await page.clock.setFixedTime(new Date(guest.capturedAt))
  const response = await page.goto('/')
  for (const [name, value] of Object.entries(headers.shell))
    expect(await response!.headerValue(name)).toBe(value)
  await expect(field('offline-ready')).toBeVisible()
  await expect(page.locator('body')).toHaveCSS('margin', '0px')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(243, 245, 239)')
  expect(await page.evaluate(async () => (await document.fonts.load("15px 'Vazirmatn Variable'", 'همراه')).length)).toBeGreaterThan(0)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  await expect(field('offline-ready')).toBeVisible()
  await page.locator('#message').fill(guest.cases[0].text)
  for (const id of ['review', 'large', 'save-both', 'approve', 'history']) await field(id).click()
  await expect(field('expense-row')).toHaveCount(1)
  await field('backup-open').click()
  for (const id of ['backup-password', 'backup-again']) await field(id).fill('Synthetic-Policy-123')
  const download = page.waitForEvent('download')
  await field('backup-submit').click()
  expect((await download).suggestedFilename()).toMatch(/\.hmrb$/)
  await context.setOffline(false)
  await page.goto('/help/en.html')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(violations).toEqual([])
  expect(external).toEqual([])
})

test('injected code and foreign connections are refused', async ({ page }) => {
  const { violations } = await watch(page)
  await page.goto('/')
  await expect(page.locator('#message')).toBeVisible()
  const ran = await page.evaluate(async () => {
    const inline = document.createElement('script')
    inline.textContent = 'window.injected = true'
    document.head.append(inline)
    // Change hints use a socket on the same origin. 'self' must cover it.
    new WebSocket(location.origin.replace('http', 'ws') + '/hubs/v1/changes')
    const sent = await fetch('https://collector.invalid/', { mode: 'no-cors' }).then(() => true, () => false)
    return [(window as { injected?: boolean }).injected === true, sent]
  })
  expect(ran).toEqual([false, false])
  await expect.poll(() => violations.join('\n')).toMatch(/script-src-elem inline[\s\S]*connect-src https:\/\/collector\.invalid/)
  expect(violations.join('\n')).not.toContain('ws://')
})

for (const [name, policy, shown] of [['refused', headers.shell, 0], ['shown without the policy', {}, 1]] as const) {
  test('a foreign page framing the shell is ' + name, async ({ page }) => {
    await page.route('**/*', route => {
      const { hostname, pathname } = new URL(route.request().url())
      if (hostname === 'embedder.invalid')
        return route.fulfill({ contentType: 'text/html', body: '<iframe src="https://app.invalid/"></iframe>' })
      return route.fulfill({ path: 'dist' + (pathname === '/' ? '/index.html' : pathname), headers: { ...policy } })
    })
    await page.goto('https://embedder.invalid/')
    await expect(page.frameLocator('iframe').locator('#root')).toHaveCount(shown)
    if (!shown) expect(page.frames()[1].url()).toContain('chrome-error:')
  })
}
