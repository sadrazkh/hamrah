import { expect, test } from '@playwright/test'

for (const [file, language, direction] of [
  ['index.html', 'fa', 'rtl'], ['en.html', 'en', 'ltr'],
]) {
  test('public help opens directly in ' + language, async ({ page }) => {
    const calls: string[] = []
    page.on('request', request => calls.push(new URL(request.url()).pathname))
    await page.setViewportSize({ width: 320, height: 700 })
    const result = await page.goto('/help/' + file)
    expect(result?.status()).toBe(200)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    await expect(page.locator('html')).toHaveAttribute('dir', direction)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await page.keyboard.press('Tab')
    await expect(page.locator('header a')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.locator('main a[href="/"]')).toBeFocused()
    expect(calls.every(path => path.startsWith('/help/'))).toBe(true)
    expect(await page.evaluate(async () => ({
      keys: localStorage.length,
      dbs: (await indexedDB.databases()).length,
      workers: (await navigator.serviceWorker.getRegistrations()).length,
    }))).toEqual({ keys: 0, dbs: 0, workers: 0 })
  })
}
