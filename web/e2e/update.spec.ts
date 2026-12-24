import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import headers from '../../tests/fixtures/web-headers.json' with { type: 'json' }

const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml',
  png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json', txt: 'text/plain' }

/** The built app on its own origin. A release changes the version inside the worker, as a real build does. */
async function host() {
  let release = ''
  const server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://x').pathname
    void readFile('dist' + (path === '/' ? '/index.html' : path)).then(file => {
      response.writeHead(200, { ...headers.shell, 'Content-Type': types[path.split('.').pop()!] ?? 'text/html' })
      response.end(path === '/sw.js' ? file.toString().replace(/(const name = prefix \+ '\w+)/, '$1' + release) : file)
    }, () => response.writeHead(404).end())
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/', publish: (name: string) => { release = name },
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }) }
}
const shells = (page: Page) => page.evaluate(async () => (await caches.keys()).filter(key => key.startsWith('hamrah-shell-')))
async function open(page: Page, url: string) {
  await page.goto(url)
  await expect(page.getByTestId('offline-ready')).toBeVisible()
}

test('a new version is offered after an hour, keeps the typed message and reaches other tabs', async ({ context, page }) => {
  const app = await host()
  try {
    await page.clock.install()
    await open(page, app.url)
    await page.getByTestId('lang').click()
    const second = await context.newPage()
    await open(second, app.url)
    await page.locator('#message').fill('Half a message')
    await page.clock.runFor(30 * 60_000)
    app.publish('next')
    await expect(page.getByTestId('update-notice')).toHaveCount(0)
    await page.clock.runFor(45 * 60_000)
    await expect(page.getByTestId('update-notice')).toContainText('A new version of Hamrah is ready.')
    await expect(second.getByTestId('update-notice')).toBeVisible()
    // Nothing switches by itself.
    await expect(page.locator('#message')).toHaveValue('Half a message')
    await page.getByTestId('update-later').click()
    await expect(page.getByTestId('update-notice')).toHaveCount(0)

    await page.reload()
    await expect(page.locator('#message')).toHaveValue('')
    await page.locator('#message').fill('Half a message')
    await page.getByTestId('update-apply').click()
    await expect(page.getByTestId('update-notice')).toHaveCount(0)
    await expect(page.locator('#message')).toHaveValue('Half a message')
    await expect.poll(() => shells(page)).toEqual([expect.stringMatching(/next$/)])
    expect(await page.evaluate(() => sessionStorage.length)).toBe(0)

    // The other tab was not reloaded behind the person's back.
    await expect(second.getByTestId('update-notice')).toContainText('Hamrah was updated in another tab')
    await second.getByTestId('update-apply').click()
    await expect(second.getByTestId('offline-ready')).toBeVisible()
    await expect(second.getByTestId('update-notice')).toHaveCount(0)
  } finally { await app.close() }
})

test('an update warns about unsaved text in another form before it reloads', async ({ page }) => {
  const app = await host()
  try {
    await open(page, app.url)
    await page.getByTestId('lang').click()
    await page.locator('#message').fill('Call Sara today at 6 pm')
    for (const id of ['review', 'save-task', 'task-edit']) await page.getByTestId(id).click()
    await page.getByLabel('Task title').fill('Half a title')
    app.publish('next')
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update() })
    await page.getByTestId('update-apply').click()
    await expect(page.getByTestId('update-notice')).toContainText('is not saved yet')
    await expect(page.getByLabel('Task title')).toHaveValue('Half a title')
    await page.getByTestId('task-save').click()
    await expect(page.getByTestId('task-row')).toContainText('Half a title')
    await page.getByTestId('update-apply').click()
    await expect(page.getByTestId('update-notice')).toHaveCount(0)
    await expect(page.getByTestId('task-row')).toContainText('Half a title')
    await expect.poll(() => shells(page)).toEqual([expect.stringMatching(/next$/)])
  } finally { await app.close() }
})

test('the browser is asked once to keep the data and the answer is shown as it is', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { asked: 0, kept: false }
    Object.assign(window, { storageState: state })
    Object.defineProperty(navigator.storage, 'persisted', { value: async () => state.kept })
    Object.defineProperty(navigator.storage, 'persist', { value: async () => { state.asked++; return state.kept } })
  })
  const state = (kept?: boolean) => page.evaluate(next => {
    const { storageState } = window as unknown as { storageState: { asked: number; kept: boolean } }
    if (next !== undefined) storageState.kept = next
    return storageState.asked
  }, kept)
  await page.goto('/')
  await page.getByTestId('lang').click()
  await page.locator('#message').fill('Call Sara today at 6 pm')
  await page.getByTestId('review').click()
  await expect(page.getByTestId('save-task')).toBeVisible()
  expect(await state()).toBe(0)
  for (const id of ['save-task', 'history']) await page.getByTestId(id).click()
  await expect.poll(() => state()).toBe(1)
  await expect(page.getByTestId('storage-status')).toContainText('The browser may clear')
  await page.getByTestId('task-row').getByRole('button', { name: /^Completed/ }).click()
  await expect(page.getByTestId('task-row').getByRole('button', { name: /^Completed/ })).toHaveAttribute('aria-pressed', 'true')
  expect(await state()).toBe(1)
  await page.getByTestId('storage-ask').click()
  await expect(page.getByTestId('storage-status')).toContainText('The browser did not agree.')
  await state(true)
  await page.getByTestId('storage-ask').click()
  await expect(page.getByTestId('storage-status')).toContainText('The browser agreed not to clear')
  await expect(page.getByTestId('storage-status')).toContainText('Keep a backup file.')
  await expect(page.getByTestId('storage-ask')).toHaveCount(0)
})
