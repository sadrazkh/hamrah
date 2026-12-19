import { test, expect } from '@playwright/test'

test('service worker writes due backups only without app lock and unlock resumes in the page', async ({page,context}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', {value: () => navigator.storage.getDirectory(), configurable:true})
  })
  const f = (name:string) => page.getByTestId(name)
  const password = 'Synthetic-Worker-123'
  const configure = async () => {
    for (const id of ['privacy-secret','privacy-again']) await f(id).fill(password)
    await f('privacy-submit').click()
  }
  async function backups() {
    return page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory()
      const result = []
      for await (const name of (dir as unknown as {keys(): AsyncIterable<string>}).keys()) {
        if (!name.endsWith('.hmrb')) continue
        const file = await (await dir.getFileHandle(name)).getFile()
        result.push(await file.slice(0,5).text())
      }
      return result
    })
  }
  await page.goto('/')
  await f('history').click()
  await f('privacy').click()
  await f('privacy-switch').click()
  await configure()
  await expect(f('schedule-off')).toBeVisible()
  expect(await backups()).toEqual(['HMRB1'])
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  const worker = context.serviceWorkers().find(w => w.url().endsWith('/sw.js'))!
  // Simulate only the deadline and browser wake-up. The installed production worker
  // runs its own event listener, lock checks, encryption and file writer.
  const dispatchDue = () => worker.evaluate(async () => {
    await new Promise<void>((resolve,reject) => {
      const request = indexedDB.open('hamrah-local-settings')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('options','readwrite')
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onabort = () => { db.close(); reject(tx.error) }
        const store = tx.objectStore('options')
        const item = store.get('backup')
        item.onsuccess = () => store.put({...item.result,last:0},'backup')
      }
    })
    const work: Promise<unknown>[] = []
    self.dispatchEvent(Object.assign(new Event('periodicsync'), {
      tag:'hamrah-backup-v1', waitUntil:(result:Promise<unknown>)=>work.push(result),
    }))
    await Promise.all(work)
    return work.length
  })
  expect(await dispatchDue()).toBe(1)
  expect(await backups()).toEqual(['HMRB1','HMRB1'])
  await f('privacy-switch').click()
  await configure()
  await expect(f('gate-unlock')).toBeVisible()
  expect(await dispatchDue()).toBe(1)
  expect(await backups()).toEqual(['HMRB1','HMRB1'])
  await f('gate-password').fill(password)
  await f('gate-unlock').click()
  await expect(page.locator('#message')).toBeVisible()
  await expect.poll(backups).toEqual(['HMRB1','HMRB1','HMRB1'])
})
