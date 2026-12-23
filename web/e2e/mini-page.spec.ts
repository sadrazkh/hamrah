import { expect, test, type Page } from '@playwright/test'
import headers from '../../tests/fixtures/web-headers.json' with { type: 'json' }

test.use({ trace: 'off', screenshot: 'off', video: 'off', serviceWorkers: 'block' })
const origin = 'https://hamrah.invalid'
const sdk = 'https://telegram.org/js/telegram-web-app.js'
// A synthetic stand-in for Telegram's script. The real one is never contacted here.
const host = `window.Telegram={WebApp:{initData:window.synthetic??'alpha',ready(){},close(){},onEvent(){},offEvent(){}}}`

async function serve(page: Page, script: 'ok' | 'blocked' | 'silent' = 'ok') {
  const scripts: string[] = [], calls: string[] = [], violations: string[] = []
  page.on('console', message => {
    if (message.text().includes('Content Security Policy')) violations.push(message.text())
  })
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin === 'https://telegram.org') {
      scripts.push(url.href)
      if (script === 'silent') return
      return script === 'blocked' ? route.abort() : route.fulfill({ contentType: 'text/javascript', body: host })
    }
    if (url.origin === 'https://web.telegram.org' || url.origin === 'https://embedder.invalid')
      return route.fulfill({ contentType: 'text/html', body: `<iframe src="${origin}/mini"></iframe>` })
    if (url.origin !== origin) return route.abort()
    if (url.pathname.startsWith('/v1/')) {
      calls.push(url.pathname)
      return route.fulfill({ status: 403 })
    }
    const embedded = url.pathname === '/mini'
    return route.fulfill({
      path: 'dist' + (embedded || ['/', '/mini/'].includes(url.pathname) ? '/index.html' : url.pathname),
      headers: embedded ? headers.mini : headers.shell,
    })
  })
  return { scripts, calls, violations }
}

test('the embedded page loads the Telegram script once, then exchanges its launch data', async ({ page }) => {
  const { scripts, calls, violations } = await serve(page)
  const exchange = page.waitForRequest(request => request.url() === origin + '/v1/telegram/mini/exchange')
  await page.goto(origin + '/mini')
  expect((await exchange).postDataJSON()).toEqual({ initData: 'alpha' })
  await expect(page.getByText(/Reopen Hamrah/)).toBeVisible()
  expect(scripts).toEqual([sdk])
  expect(calls).toEqual(['/v1/telegram/mini/exchange'])
  expect(violations).toEqual([])
})

test('outside Telegram the page explains itself without calling the server', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { synthetic: '' }))
  const { scripts, calls } = await serve(page)
  await page.goto(origin + '/mini')
  await expect(page.getByText(/Reopen Hamrah/)).toBeVisible()
  expect(scripts).toEqual([sdk])
  expect(calls).toEqual([])
})

for (const script of ['blocked', 'silent'] as const) {
  test('a ' + script + ' Telegram script ends in the safe exit', async ({ page }) => {
    await page.clock.install()
    const { scripts, calls } = await serve(page, script)
    await page.goto(origin + '/mini')
    await expect.poll(() => scripts).toEqual([sdk])
    if (script === 'silent') {
      await expect(page.getByText(/Connecting/)).toBeVisible()
      await page.clock.fastForward(11000)
    }
    await expect(page.getByText(/Reopen Hamrah/)).toBeVisible()
    expect(calls).toEqual([])
  })
}

for (const path of ['/', '/mini/']) {
  test('the Telegram script is never requested on ' + path, async ({ page }) => {
    const { scripts } = await serve(page)
    await page.goto(origin + path)
    await expect(path === '/' ? page.locator('#message') : page.getByText(/Reopen Hamrah/)).toBeVisible()
    expect(scripts).toEqual([])
  })
}

for (const [parent, shown] of [['https://web.telegram.org', 1], ['https://embedder.invalid', 0]] as const) {
  test('framing by ' + parent + (shown ? ' is allowed' : ' is refused'), async ({ page }) => {
    await serve(page)
    await page.goto(parent + '/')
    await expect(page.frameLocator('iframe').getByText(/Reopen Hamrah/)).toHaveCount(shown)
    if (!shown) expect(page.frames()[1].url()).toContain('chrome-error:')
  })
}
