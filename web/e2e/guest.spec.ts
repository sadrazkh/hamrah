import { chromium, expect, test, type Page } from '@playwright/test'
import { preview } from 'vite'
import headers from '../../tests/fixtures/web-headers.json' with { type: 'json' }
import guest from '../../tests/fixtures/guest.json' with { type: 'json' }

const stores = ['entries', 'postings', 'tasks', 'occurrences', 'consumed', 'receipts']

// Inspect the persisted result, independent of the UI totals or in-memory state.
async function records(page: Page) {
  return page.evaluate(
    (names) =>
      new Promise<Record<string, Record<string, unknown>[]>>((resolve, reject) => {
        const open = indexedDB.open('hamrah-local')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(names)
          const rows: Record<string, Record<string, unknown>[]> = {}
          for (const name of names) {
            const req = tx.objectStore(name).getAll()
            req.onsuccess = () => {
              rows[name] = req.result
            }
          }
          tx.oncomplete = () => {
            db.close()
            resolve(rows)
          }
          tx.onabort = () => reject(tx.error)
        }
      }),
    stores,
  )
}

async function start(page: Page, en: boolean) {
  await page.clock.setFixedTime(new Date(guest.capturedAt))
  await page.goto('/')
  await expect(page.getByTestId('offline-ready')).toBeVisible()
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  if (en) await page.getByTestId('lang').click()
  await expect(page.locator('html')).toHaveAttribute('dir', en ? 'ltr' : 'rtl')
}

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1)
}

for (const item of guest.cases) {
  test(item.id + ' — offline confirmation survives closing the tab', async ({ context, page }) => {
    const en = item.locale === 'en'
    const errors: string[] = []
    const external: string[] = []
    context.on('request', (req) => {
      const url = new URL(req.url())
      if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1') external.push(url.origin)
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setViewportSize({ width: en ? 1250 : 360, height: 850 })
    await start(page, en)
    await context.setOffline(true)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('dir', en ? 'ltr' : 'rtl')
    await page.locator('#message').fill(item.text)
    await page.getByTestId('review').click()
    await expect(page.getByTestId('large')).toBeVisible()
    await noOverflow(page)
    if (en) {
      await page.getByTestId('manual').click()
      await page.locator('#amount').fill('12,34')
      await page.getByTestId('apply').click()
      await expect(page.locator('#amount')).toBeVisible()
      await page.locator('#amount').fill(guest.amountText)
      await page.locator('#unit').selectOption(guest.unit)
      await page.getByTestId('apply').click()
    } else {
      await page.getByTestId('large').click()
    }
    await page.getByTestId('save-both').click()
    await expect(page.getByTestId('approve')).toBeVisible()
    await noOverflow(page)
    const before = await records(page)
    for (const name of stores) expect(before[name]).toHaveLength(0)
    await page.getByTestId('approve').click()
    await expect.poll(async () => (await records(page)).receipts.length).toBe(1)
    await page.close()
    const opened = await context.newPage()
    await opened.clock.setFixedTime(new Date(guest.capturedAt))
    await opened.goto('/')
    await opened.getByTestId('history').click()
    await expect(opened.getByTestId('expense-row')).toHaveCount(1)
    await expect(opened.getByTestId('task-row')).toContainText(item.taskTitle)
    const rows = await records(opened)
    const ref = guest.expected
    expect(rows.entries).toHaveLength(ref.entries)
    expect(rows.entries[0]).toMatchObject({ irr: ref.amountIrr, businessDate: ref.businessDate })
    expect(rows.postings).toHaveLength(ref.postings)
    expect(rows.postings.map((p) => p.side).sort()).toEqual(['credit', 'debit'])
    for (const line of rows.postings)
      expect(line).toMatchObject({ entryId: rows.entries[0].id, irr: ref.amountIrr })
    expect(rows.tasks).toHaveLength(ref.tasks)
    expect(rows.tasks[0]).toMatchObject({
      title: item.taskTitle,
      dueDate: ref.dueDate,
      dueTime: ref.dueTime,
    })
    expect(rows.occurrences).toHaveLength(ref.occurrences)
    expect(rows.occurrences[0]).toMatchObject({
      taskId: rows.tasks[0].id,
      slot: 'once',
      zone: guest.timeZone,
    })
    expect(rows.consumed).toHaveLength(ref.consumedItems)
    expect(new Set(rows.consumed.map((row) => row.operationId)).size).toBe(1)
    expect(errors).toEqual([])
    expect(external).toEqual([])
  })
}

test('saving only the task preserves the ambiguous purchase after reload', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await start(page, false)
  await page.locator('#message').fill(guest.cases[0].text)
  await page.getByTestId('review').click()
  await page.getByTestId('save-task').click()
  await expect.poll(async () => (await records(page)).tasks.length).toBe(1)
  await page.reload()
  await expect(page.getByTestId('large')).toBeVisible()
  await noOverflow(page)
  expect((await records(page)).entries).toHaveLength(0)
  await page.getByTestId('large').click()
  await page.getByTestId('save-expense').click()
  await page.getByTestId('approve').click()
  await expect.poll(async () => (await records(page)).receipts.length).toBe(2)
  const rows = await records(page)
  expect(rows.tasks).toHaveLength(1)
  expect(rows.entries).toHaveLength(1)
  expect(rows.consumed).toHaveLength(2)
})

test('the review shows the named day and saves the expense on it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await start(page, false)
  await page.locator('#message').fill('دیروز ۲۰۰ هزار تومان ناهار خریدم')
  await page.getByTestId('review').click()
  await expect(page.locator('.review')).toContainText('چهارشنبه ۲۵ آذر')
  await page.getByTestId('save-expense').click()
  await page.getByTestId('approve').click()
  await expect.poll(async () => (await records(page)).entries.length).toBe(1)
  expect((await records(page)).entries[0]).toMatchObject({ irr: '2000000', businessDate: '2026-12-16' })
  await expect(page.getByTestId('expense-row')).toHaveCount(0)
  await page.getByTestId('history').click()
  await expect(page.getByTestId('expense-row')).toContainText('چهارشنبه ۲۵ آذر')
})

test('an own transfer is not drafted, and an unread day must be chosen before saving', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await start(page, true)
  await page.locator('#message').fill('۲ میلیون تومان کارت به کارت کردم')
  await page.getByTestId('review').click()
  await expect(page.getByTestId('as-purchase')).toBeVisible()
  await expect(page.locator('.review')).toHaveCount(0)
  await page.locator('#message').fill('هر روز ۵۰ هزار تومان قهوه خریدم')
  await page.getByTestId('review').click()
  await page.getByTestId('as-purchase').click()
  await expect(page.locator('.review')).toContainText('No day yet')
  await expect(page.getByTestId('save-expense')).toHaveCount(0)
  await noOverflow(page)
  await page.getByTestId('expense-day').click()
  const day = page.getByLabel('Expense date')
  const apply = page.getByRole('button', { name: 'Apply changes' })
  await expect(apply).toBeDisabled()
  await day.fill('2026-12-18')
  await expect(apply).toBeDisabled()
  await day.fill('2026-12-10')
  await noOverflow(page)
  await apply.click()
  await expect(page.locator('.review')).toContainText('Thursday, December 10')
  await page.getByTestId('save-expense').click()
  await page.getByTestId('approve').click()
  await expect.poll(async () => (await records(page)).entries.length).toBe(1)
  expect((await records(page)).entries[0]).toMatchObject({ irr: '500000', businessDate: '2026-12-10' })
})

test('expense alone survives dismissal of its remaining task and a language switch', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await start(page, false)
  await page.locator('#message').fill(guest.cases[0].text)
  await page.getByTestId('review').click()
  await page.getByTestId('manual').click()
  await page.locator('#amount').fill(guest.amountText)
  await page.getByTestId('lang').click()
  await expect(page.locator('#amount')).toHaveValue(guest.amountText)
  await page.getByTestId('apply').press('Enter')
  await page.getByTestId('save-expense').click()
  await page.getByTestId('approve').click()
  await page.getByTestId('discard').click()
  await page.getByTestId('dismiss-task').click()
  await expect(page.locator('#message')).toBeVisible()
  await page.reload()
  const rows = await records(page)
  expect(rows.tasks).toHaveLength(0)
  expect(rows.occurrences).toHaveLength(0)
  expect(rows.entries).toHaveLength(1)
  expect(rows.consumed).toHaveLength(1)
  expect(rows.postings).toHaveLength(2)
  for (const row of rows.postings) expect(row.irr).toBe(guest.expected.amountIrr)
  await noOverflow(page)
})

test('blocked expense cannot consume the task or post a line', async ({ page }) => {
  await start(page, false)
  await page.getByTestId('history').click()
  await page.getByTestId('settings').click()
  await page.locator('#opening').selectOption('zero')
  await page.locator('#negative').selectOption('block')
  await page.getByTestId('apply-settings').click()
  await expect(page.getByTestId('apply-settings')).toBeHidden()
  await page.getByTestId('home').click()
  await page.locator('#message').fill(guest.cases[0].text)
  await page.getByTestId('review').click()
  await page.getByTestId('large').click()
  await page.getByTestId('save-both').click()
  await expect(page.getByTestId('warning')).toHaveAttribute('data-code', 'balance.negative')
  await expect(page.getByTestId('warning')).toHaveAttribute('data-policy', 'block')
  await expect(page.getByTestId('approve')).toHaveCount(0)
  expect((await records(page)).consumed).toHaveLength(0)
  await page.getByTestId('save-task').click()
  await expect.poll(async () => (await records(page)).tasks.length).toBe(1)
  expect((await records(page)).postings).toHaveLength(0)
})

test('correction preserves the original day and balances all three vouchers', async ({ page }) => {
  await start(page, true)
  await page.locator('#message').fill(guest.cases[1].text)
  await page.getByTestId('review').click()
  await page.getByTestId('large').click()
  await page.getByTestId('save-both').click()
  await page.getByTestId('approve').click()
  await page.getByTestId('history').click()
  await expect(page.getByTestId('expense-row')).toHaveCount(1)
  await page.clock.setFixedTime(new Date('2026-12-18T12:00:00+03:30'))
  await page.getByTestId('correct').click()
  await page.locator('#correct-irr').fill('2800000')
  await page.getByTestId('apply-correction').click()
  await expect(page.getByTestId('approve-correction')).toBeVisible()
  expect((await records(page)).entries).toHaveLength(1)
  await page.getByTestId('approve-correction').click()
  await expect.poll(async () => (await records(page)).entries.length).toBe(3)
  const rows = await records(page)
  expect(rows.postings).toHaveLength(6)
  expect(rows.tasks).toHaveLength(1)
  for (const entry of rows.entries) {
    expect(entry.businessDate).toBe(guest.expected.businessDate)
    const lines = rows.postings.filter((p) => p.entryId === entry.id)
    expect(lines).toHaveLength(2)
    expect(lines[0].irr).toBe(lines[1].irr)
    expect(lines[0].side).not.toBe(lines[1].side)
  }
  expect(
    rows.postings
      .filter((p) => p.account === 'wallet')
      .reduce((total, p) => total + (p.side === 'credit' ? 1n : -1n) * BigInt(String(p.irr)), 0n),
  ).toBe(2800000n)
  await expect(page.getByTestId('expense-row')).toHaveCount(1)
})

for (const item of guest.cases) {
  test(item.id + ' — reopen after full browser exit with the server stopped', async ({}) => {
    const app = await preview({
      preview: { host: '127.0.0.1', port: 4192, strictPort: true, headers: headers.shell },
    })
    const baseURL = 'http://127.0.0.1:4192/'
    // Keep Chromium cache paths below the Windows path length limit.
    const profile = 'test-results/p-' + crypto.randomUUID().slice(0, 8)
    const launch = () =>
      chromium.launchPersistentContext(profile, {
        baseURL,
        channel: process.env.HAMRAH_BROWSER || undefined,
        timezoneId: guest.timeZone,
      })
    try {
      const first = await launch()
      try {
        const page = await first.newPage()
        await start(page, item.locale === 'en')
        await first.setOffline(true)
        await page.locator('#message').fill(item.text)
        await page.getByTestId('review').click()
        await page.getByTestId('large').click()
        await page.getByTestId('save-both').click()
        await page.getByTestId('approve').dblclick()
        await expect.poll(async () => (await records(page)).receipts.length).toBe(1)
      } finally {
        await first.close()
      }
    } finally {
      await app.close()
    }
    const second = await launch()
    try {
      const opened = await second.newPage()
      await opened.clock.setFixedTime(new Date(guest.capturedAt))
      await opened.goto('/')
      await expect(opened.getByTestId('offline-ready')).toBeVisible()
      const rows = await records(opened)
      expect(rows.entries).toHaveLength(guest.expected.entries)
      expect(rows.entries[0]).toMatchObject({
        businessDate: guest.expected.businessDate,
        irr: guest.expected.amountIrr,
      })
      expect(rows.postings).toHaveLength(2)
      expect(rows.postings.map((row) => row.side).sort()).toEqual(['credit', 'debit'])
      for (const row of rows.postings) expect(row.irr).toBe(guest.expected.amountIrr)
      expect(rows.tasks).toHaveLength(1)
      expect(rows.tasks[0]).toMatchObject({
        title: item.taskTitle,
        dueDate: guest.expected.dueDate,
        dueTime: guest.expected.dueTime,
      })
      expect(rows.occurrences).toHaveLength(1)
      expect(rows.occurrences[0]).toMatchObject({
        taskId: rows.tasks[0].id,
        slot: 'once',
        zone: guest.timeZone,
      })
      expect(rows.consumed).toHaveLength(2)
      expect(new Set(rows.consumed.map((row) => row.operationId)).size).toBe(1)
      expect(rows.receipts).toHaveLength(1)
    } finally {
      await second.close()
    }
  })
}

test('evicting the shell preserves data and clears the offline-ready indicator', async ({ page }) => {
  await start(page, false)
  await page.locator('#message').fill(guest.cases[0].text)
  await page.getByTestId('review').click()
  await page.getByTestId('save-task').click()
  await expect.poll(async () => (await records(page)).tasks.length).toBe(1)
  await page.evaluate(async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('hamrah-shell-')) await caches.delete(key)
    }
  })
  await page.reload()
  await expect(page.getByTestId('large')).toBeVisible()
  await expect(page.getByTestId('offline-pending')).toBeVisible()
  expect((await records(page)).tasks).toHaveLength(1)
})

test('simulated quota failure during posting rolls back both items and allows retry', async ({
  page,
}) => {
  await start(page, false)
  await page.locator('#message').fill(guest.cases[0].text)
  await page.getByTestId('review').click()
  await page.getByTestId('large').click()
  await page.getByTestId('save-both').click()
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'postings') throw new DOMException('Simulated quota', 'QuotaExceededError')
      return add.apply(this, args)
    }
  })
  await page.getByTestId('approve').click()
  await expect(page.getByText(/فضای مرورگر را بررسی/)).toBeVisible()
  for (const rows of Object.values(await records(page))) expect(rows).toHaveLength(0)
  await page.reload()
  await page.getByTestId('save-both').click()
  await page.getByTestId('approve').click()
  await expect.poll(async () => (await records(page)).receipts.length).toBe(1)
  const rows = await records(page)
  expect(rows.entries).toHaveLength(1)
  expect(rows.postings).toHaveLength(2)
  expect(rows.tasks).toHaveLength(1)
})
