import { expect, test } from '@playwright/test'

const pages = [
  { path: '/help/index.html', lang: 'fa', dir: 'rtl' },
  { path: '/help/en.html', lang: 'en', dir: 'ltr' },
] as const

for (const [index, start] of pages.entries()) {
  test('bilingual help round trip from ' + start.lang, async ({ page, context, baseURL }) => {
    const other = pages[1 - index]
    const origin = new URL(baseURL!).origin
    const external: string[] = []
    const helpRequests: string[] = []
    let onHelp = true
    await context.route('**/*', async route => {
      const target = new URL(route.request().url())
      if (target.origin !== origin) {
        external.push(target.origin)
        await route.abort()
        return
      }
      if (onHelp) helpRequests.push(target.pathname + target.search)
      await route.continue()
    })

    await page.goto(start.path)
    await expect(page.locator('html')).toHaveAttribute('lang', start.lang)
    await expect(page.locator('html')).toHaveAttribute('dir', start.dir)

    await page.keyboard.press('Tab')
    await expect(page.locator('header a')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(origin + other.path)
    await expect(page.locator('html')).toHaveAttribute('lang', other.lang)
    await expect(page.locator('html')).toHaveAttribute('dir', other.dir)

    await page.keyboard.press('Tab')
    await expect(page.locator('header a')).toHaveAttribute('href', start.path)
    await expect(page.locator('header a')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.locator('main a[href="/"]')).toBeFocused()
    expect(helpRequests).toContain(start.path)
    expect(helpRequests).toContain(other.path)
    expect(helpRequests.every(path => path === start.path || path === other.path || path === '/help/help.css')).toBe(true)
    expect(await context.cookies()).toEqual([])
    onHelp = false

    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(origin + '/')
    await expect(page.locator('main')).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(origin + other.path)
    await expect(page.locator('html')).toHaveAttribute('lang', other.lang)
    await expect(page.locator('html')).toHaveAttribute('dir', other.dir)
    expect(external).toEqual([])
  })
}
