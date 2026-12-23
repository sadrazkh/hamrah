import {expect, test} from '@playwright/test'

test('a connected reminder displays once while visible, with no writes', async ({page}) => {
  const instant = Date.parse('2030-01-03T05:20:00Z')
  const workspaceId = '00000000-0000-4000-8000-000000000001'
  const actor = {userId:'owner', deviceId:'device', sessionId:'session', workspaceIds:[workspaceId],
    expiresAt:new Date(instant + 14 * 60_000).toISOString()}
  const base = {workspaceId, epoch:'fixture', schemaVersion:1}
  const records = ['timed','untimed'].flatMap(id => [
    {kind:'task', id, action:'upsert', version:'1', value:{state:'open', title:id + ' synthetic task'}},
    {kind:'occurrence', id, action:'upsert', version:'1', value:{state:'open', taskId:id,
      ...(id === 'timed' ? {plannedTime:'09:00', timeZone:'Asia/Tehran'} : {})}},
    {kind:'reminder', id, action:'upsert', version:'1', value:{state:'scheduled', channel:'inApp',
      occurrenceId:id, triggerAt:new Date(instant).toISOString()}},
  ])
  const writes: string[] = []
  await page.clock.install({time:instant - 60_000})
  await page.addInitScript(() => {
    let hidden = false
    Object.defineProperty(document, 'visibilityState', {get: () => hidden ? 'hidden' : 'visible'})
    window.addEventListener('fixture-toggle-visibility', () => {
      hidden = !hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
  })
  await page.route('**/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(4)
    if (path === 'auth/session') return route.fulfill({json:actor})
    if (path === 'auth/csrf') return route.fulfill({json:{token:'fixture'}})
    if (path === 'capabilities') return route.fulfill({json:{supportedSchemas:[1], supportedCommands:[]}})
    if (path === 'sync/snapshot') return route.fulfill({json:{...base, records, asOfRevision:'1', finalCursor:'one'}})
    if (path === 'sync/changes') return route.fulfill({json:{...base, batches:[], hasMore:false, nextCursor:'one'}})
    if (path === 'sync/ack' || path === 'auth/logout') return route.fulfill({status:204})
    if (request.method() !== 'GET') writes.push(path)
    return route.fulfill({status:404})
  })
  const id = (name:string) => page.getByTestId(name)
  const toggle = () => page.evaluate(() => window.dispatchEvent(new Event('fixture-toggle-visibility')))
  await page.goto('/')
  await id('cloud-open').click()
  await expect(id('cloud-refresh')).toBeEnabled()
  const notices = id('cloud-due-reminders')
  await expect(notices).toHaveCount(0)
  await toggle()
  await page.clock.fastForward(61_000)
  await expect(notices).toHaveCount(0)
  await toggle()
  await expect(notices).toBeVisible()
  await expect(notices.getByText('timed synthetic task', {exact:true})).toHaveCount(1)
  await expect(notices.getByText('untimed synthetic task', {exact:true})).toHaveCount(0)
  await id('cloud-refresh').click()
  await expect(id('cloud-refresh')).toBeEnabled()
  expect(await notices.getByText('timed synthetic task', {exact:true}).count()).toBeLessThanOrEqual(1)
  await page.clock.fastForward(14 * 60_000)
  await expect(notices).toHaveCount(0)
  await page.clock.fastForward(61_000)
  await expect(notices).toHaveCount(0)
  await id('cloud-logout').click()
  await expect(id('cloud-logout')).toHaveCount(0)
  await expect(notices).toHaveCount(0)
  expect(writes).toEqual([])
})
