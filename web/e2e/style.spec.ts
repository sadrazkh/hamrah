import { expect, test } from '@playwright/test'
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }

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

test('reply language and hidden tools preserve ambiguous amounts, warnings and saved records', async ({page}) => {
  await page.clock.setFixedTime(new Date(guest.capturedAt))
  await page.goto('/')
  const toggle = page.getByTestId('style-open')
  await toggle.click()
  await page.getByTestId('style-language').selectOption('en')
  await page.getByLabel('پنهان کردن پیام نمونه').check()
  await page.getByLabel('پنهان کردن خلاصهٔ دستیار').check()
  await page.getByLabel('پاسخ کوتاه').check()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'fa')
  await expect(page.locator('.composer h2')).toHaveText('What’s happening today?')
  await expect(page.getByRole('button', {name:'پیام نمونه'})).toHaveCount(0)
  await page.locator('#message').fill(guest.cases[0].text)
  await page.getByTestId('review').click()
  await expect(page.getByText('Complete the missing details.')).toBeVisible()
  await page.getByTestId('save-task').click()
  await expect(page.getByText('Task saved', {exact:true})).toBeVisible()
  await page.reload()
  await page.getByTestId('manual').click()
  await expect(page.getByRole('combobox', {name:'واحد'})).toBeVisible()
  await page.locator('#amount').fill(guest.amountText)
  await page.locator('#unit').selectOption(guest.unit)
  await page.getByTestId('apply').click()
  await page.getByTestId('save-expense').click()
  await expect(page.getByTestId('warning')).toBeVisible()
  await page.getByTestId('approve').click()
  await expect(page.getByText('Expense saved', {exact:true})).toBeVisible()
  await toggle.click()
  await page.getByTestId('style-reset').click()
  await expect(page.getByRole('button', {name:'پیام نمونه'})).toBeVisible()
  await page.getByTestId('history').click()
  await expect(page.getByTestId('task-row')).toHaveCount(1)
  await expect(page.getByTestId('expense-row')).toHaveCount(1)
})

test('cloud assistant workspace switch does not reuse a nickname', async ({page}) => {
  const one = '00000000-0000-4000-8000-000000000001'
  const two = '00000000-0000-4000-8000-000000000002'
  let workspaceId = one
  await page.route('**/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    const replica = { workspaceId, epoch: 'example', schemaVersion: 1 }
    if (path === '/v1/auth/session') return route.fulfill({ json: {
      userId: 'owner', deviceId: 'browser', sessionId: 'session', workspaceIds: [workspaceId],
    } })
    if (path === '/v1/capabilities') return route.fulfill({ json: {supportedSchemas:[1], supportedCommands:['CaptureText']} })
    if (path === '/v1/sync/snapshot') return route.fulfill({ json: {...replica, records:[], finalCursor:'zero', asOfRevision:'0'} })
    if (path === '/v1/sync/changes') return route.fulfill({ json: {...replica, batches:[], nextCursor:'zero', hasMore:false} })
    if (path === '/v1/auth/csrf') return route.fulfill({ json:{token:'test-token'} })
    return route.fulfill({status:204})
  })
  await page.goto('/')
  const open = async () => {
    await page.getByTestId('cloud-open').click()
    await page.getByTestId('assistant-open').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByTestId('style-open').click()
    return dialog
  }
  const first = await open()
  await first.getByTestId('style-name').fill('سام')
  await first.getByRole('button', {name:'بستن', exact:true}).click()
  workspaceId = two
  const second = await open()
  await expect(second.getByTestId('style-name')).toHaveValue('')
  await second.getByTestId('style-reset').click()
  await second.getByRole('button', {name:'بستن', exact:true}).click()
  workspaceId = one
  await expect((await open()).getByTestId('style-name')).toHaveValue('سام')
})
