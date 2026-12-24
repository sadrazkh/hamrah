import {test, expect} from '@playwright/test'
import {readFileSync} from 'node:fs'

const fixture=JSON.parse(readFileSync(new URL('../../tests/fixtures/today_summary.json',import.meta.url),'utf8'))
test.use({trace:'off',screenshot:'off',video:'off'})
test('Cloud Today separates drafts and corrected spending, with an offline grant and delayed sign-out',async({page})=>{
  const {workspace:workspaceId,reads}=fixture
  const {snapshot}=reads.page1.response.data.today
  const actor={expiresAt:'2026-03-20T21:00:00Z',workspaceIds:[workspaceId],userId:crypto.randomUUID(),deviceId:crypto.randomUUID(),sessionId:crypto.randomUUID()}
  const base={workspaceId,epoch:snapshot.epoch,schemaVersion:1}
  const writes:string[]=[],queries:string[]=[]
  const records=reads.draft.response.data.draft.items.map((v:{id:string;state:string})=>({
    kind:'draft_item',id:v.id,version:'1',action:'upsert',value:{state:v.state}
  }))
  records.push({kind:'journal',id:'private',version:'1',action:'upsert',value:{text:'JOURNAL-EXCLUDED'}})
  let changed=false,delayed=false,release!:()=>void
  const wait=new Promise<void>(resolve=>{release=resolve})
  await page.clock.install({time:new Date(snapshot.asOf)})
  await page.route('**/v1/**',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname.slice(4)
    if(path==='auth/session') return route.fulfill({json:changed?{...actor,sessionId:'other'}:actor})
    if(path==='auth/csrf') return route.fulfill({json:{token:'test'}})
    if(path==='auth/logout'||path==='sync/ack')return route.fulfill({status:204})
    if(path==='capabilities') return route.fulfill({json:{supportedSchemas:[1],supportedCommands:[]}})
    if(path==='sync/snapshot')return route.fulfill({json:{...base,records,asOfRevision:'17',finalCursor:'c'}})
    if(path==='sync/changes')return route.fulfill({json:{...base,batches:[],hasMore:false,nextCursor:'c'}})
    if(path==='graphql'){
      const {operationName,variables}=req.postDataJSON()
      expect(req.headers()['x-csrf-token']).toBe('test')
      const ref=operationName==='ReviewMoney'?'money':variables.after?'page2':'page1'
      expect(variables).toEqual(reads[ref].variables)
      queries.push(ref)
      if(delayed) await wait
      return route.fulfill({json:reads[ref].response})
    }
    if(req.method()==='POST') writes.push(path)
    return route.fulfill({status:404})
  })
  await page.goto('/')
  await page.getByTestId('cloud-open').click()
  const toggle=page.getByTestId('connected-today')
  await expect(toggle).toBeVisible()
  expect(queries).toEqual([])
  await page.getByTestId('cloud-offline-enable').click()
  await expect(page.getByTestId('cloud-offline-enable')).toBeChecked()
  await toggle.click()
  const panel=toggle.locator('..')
  await expect(panel.locator('dd').last()).toContainText('۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳')
  await expect(panel.locator('dd').nth(1)).toHaveText('۲')
  await expect(panel.locator('dd').nth(4)).toHaveText('۱')
  await expect(panel.locator('dd').nth(5)).toHaveText('۱')
  await expect(panel).not.toContainText('JOURNAL')
  await expect(panel).not.toContainText('Coffee')
  expect(queries).toEqual(['page1','page2','money'])
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')))
  await expect(panel).toContainText('خلاصهٔ آفلاین')
  await expect(panel.locator('dd').last()).toContainText('۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳')
  await page.getByTestId('cloud-refresh').click()
  await expect(page.getByTestId('cloud-offline')).toHaveCount(0)
  // The panel stays open and reads the summary again after reconnecting.
  await expect(toggle).toHaveAttribute('aria-expanded','true')
  await expect.poll(()=>queries.length).toBe(6)
  await expect(panel).not.toContainText('خلاصهٔ آفلاین')
  await expect(panel.locator('dd').last()).toContainText('۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳')
  await toggle.click()
  changed=true
  await toggle.click()
  await expect(panel).toContainText('خلاصه در دسترس نیست')
  await expect(panel.locator('dd')).toHaveCount(0)
  changed=false
  delayed=true
  await panel.getByText('دریافت دوبارهٔ خلاصه').click()
  await expect.poll(()=>queries.length).toBe(10)
  await page.getByTestId('cloud-logout').click()
  await expect(toggle).toHaveCount(0)
  release()
  await expect(page.getByText('خلاصهٔ امروز',{exact:true})).toHaveCount(0)
  expect(writes).toEqual([])
})
