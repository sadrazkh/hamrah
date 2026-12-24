import { expect, test, type Page } from '@playwright/test'
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }

// Every scenario works without a network. Records are read back from the browser database, not from the page.
async function start(page: Page, en = false) {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.clock.setFixedTime(new Date(guest.capturedAt))
  await page.goto('/')
  await expect(page.getByTestId('offline-ready')).toBeVisible()
  if (en) await page.getByTestId('lang').click()
  await page.context().setOffline(true)
}
const press = async (page: Page, ...ids: string[]) => {
  for (const id of ids) await page.getByTestId(id).click()
}
const say = async (page: Page, message: string, ...ids: string[]) => {
  await page.locator('#message').fill(message)
  await press(page, 'review', ...ids)
}
const rows = (page: Page, store: string) => page.evaluate(name => new Promise<Record<string, unknown>[]>((resolve, reject) => {
  const open = indexedDB.open('hamrah-local')
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const request = open.result.transaction(name).objectStore(name).getAll()
    request.onsuccess = () => { open.result.close(); resolve(request.result) }
  }
}), store)
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)

test('a saved task is corrected, moved to another day and found there after a reload', async ({ page }) => {
  await start(page)
  await say(page, 'امروز ساعت ۱۸ با سارا تماس بگیرم', 'save-task')
  await page.getByTestId('task-edit').click()
  const title = page.getByLabel('عنوان کار')
  await expect(title).toBeFocused()
  await expect(page.getByTestId('task-save')).toBeDisabled()
  await title.fill('تماس با سمیرا')
  // Opening another view does not discard what was typed.
  await press(page, 'history', 'home')
  await expect(title).toHaveValue('تماس با سمیرا')
  expect(await overflow(page)).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: 'انتقال به فردا' }).click()
  await expect(page.getByLabel('تاریخ', { exact: true })).toHaveValue('۱۴۰۵/۰۹/۲۷')
  await page.getByLabel('ساعت تهران').fill('10:30')
  await press(page, 'task-save')
  await expect(page.getByRole('status')).toContainText('تغییر کار ذخیره شد.')
  // The row left today's list, so the message takes the focus.
  await expect(page.getByRole('status')).toBeFocused()
  await expect(page.getByTestId('task-row')).toHaveCount(0)
  await page.reload()
  await press(page, 'history')
  await expect(page.getByTestId('task-row')).toContainText('تماس با سمیرا')
  await expect(page.getByTestId('task-row')).toContainText('فردا 10:30')
  expect(await rows(page, 'tasks')).toMatchObject([{ title: 'تماس با سمیرا', dueDate: '2026-12-18', dueTime: '10:30', done: false }])
})

test('deleting a task needs a second step and can be cancelled', async ({ page }) => {
  await start(page, true)
  await say(page, guest.cases[1].text, 'save-task')
  await press(page, 'history')
  const edit = page.getByRole('button', { name: /^Edit task/ })
  await expect(edit).toHaveAccessibleName(/Call Sara · Tomorrow · 09:00/)
  await edit.click()
  await press(page, 'task-delete')
  await expect(page.getByRole('button', { name: 'Keep the task' })).toBeFocused()
  await expect(page.getByTestId('task-delete-ask')).toContainText('Call Sara')
  await page.getByRole('button', { name: 'Keep the task' }).click()
  await press(page, 'cancel-panel')
  await expect(edit).toBeFocused()
  expect(await rows(page, 'tasks')).toHaveLength(1)

  await edit.click()
  await press(page, 'task-delete', 'task-delete-confirm')
  await expect(page.getByRole('status')).toContainText('Task deleted.')
  await expect(page.getByTestId('task-row')).toHaveCount(0)
  expect(await rows(page, 'tasks')).toHaveLength(0)
  expect(await rows(page, 'occurrences')).toHaveLength(0)
  // The unfinished expense of the same message is untouched.
  await expect(page.getByTestId('large')).toBeVisible()
})

test('a task changed in another tab keeps the typed title and is never saved on the old version', async ({ context, page }) => {
  await start(page, true)
  await say(page, 'Call Sara today at 6 pm', 'save-task')
  const second = await context.newPage()
  await second.clock.setFixedTime(new Date(guest.capturedAt))
  await second.goto('/')
  await page.getByTestId('task-edit').click()
  await page.getByLabel('Task title').fill('Call Sara about the trip')
  await second.getByTestId('task-row').getByRole('button', { name: /^Completed/ }).click()
  await expect(page.getByTestId('record-changed')).toContainText('Call Sara · Today · 18:00')
  await expect(page.getByLabel('Task title')).toHaveValue('Call Sara about the trip')
  await expect(page.getByTestId('task-save')).toBeDisabled()
  await page.getByRole('button', { name: 'Continue with the current version' }).click()
  await press(page, 'task-save')
  await expect(page.getByTestId('task-edit')).toBeFocused()
  await expect.poll(() => rows(page, 'tasks')).toMatchObject([{ title: 'Call Sara about the trip', done: true }])

  await page.getByTestId('task-edit').click()
  await page.getByLabel('Task title').fill('Never saved')
  await press(second, 'task-edit', 'task-delete', 'task-delete-confirm')
  await expect(page.getByTestId('task-panel').getByRole('alert')).toContainText('deleted elsewhere')
  await expect(page.getByLabel('Task title')).toHaveValue('Never saved')
  await expect(page.getByTestId('task-save')).toBeDisabled()
  await press(page, 'cancel-panel')
  await expect(page.getByTestId('task-panel')).toHaveCount(0)
})

test('a half-written note survives opening and saving another form', async ({ page }) => {
  await start(page, true)
  await say(page, 'Call Sara today at 6 pm', 'save-task')
  await press(page, 'history')
  await page.getByText('Notes and journal').click()
  await page.getByRole('button', { name: 'New note' }).click()
  await page.getByLabel('Writing title').fill('Half written')
  await press(page, 'home')
  await expect(page.getByLabel('Writing title')).toBeHidden()
  await page.getByTestId('task-edit').click()
  await page.getByRole('button', { name: 'Move to tomorrow' }).click()
  await press(page, 'task-save', 'history')
  await expect(page.getByLabel('Writing title')).toHaveValue('Half written')
})
