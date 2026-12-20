import { expect, test } from '@playwright/test'

test('assistant name and tone persist locally and reset without changing the composer',async({page})=>{
  await page.goto('/')
  const panel=page.locator('.composer')
  const toggle=panel.getByTestId('style-open')
  await toggle.click()
  await panel.getByTestId('style-name').fill('سام')
  await panel.getByTestId('style-tone').selectOption('warm')
  await page.reload()
  await expect(panel.locator('h2')).toContainText('سام · بیا')
  await panel.locator('textarea').fill('۱۰ تومان')
  await toggle.click()
  await panel.getByTestId('style-reset').click()
  await expect(panel.locator('h2')).toHaveText('امروز چه خبر؟')
  await expect(panel.locator('textarea')).toHaveValue('۱۰ تومان')
})
