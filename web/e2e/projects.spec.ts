import {test,expect} from '@playwright/test'

test('offline project link stays separate from the task when its project is archived on reconnect',async({page})=>{
  const workspaceId='00000000-0000-4000-8000-000000000001'
  const project='00000000-0000-4000-8000-000000000002'
  const task='00000000-0000-4000-8000-000000000003'
  const base={workspaceId,epoch:'epoch',schemaVersion:1}
  const projectRow={kind:'project',id:project,action:'upsert',version:'1',value:{state:'active',title:'Reading'}}
  const taskRow={kind:'task',id:task,action:'upsert',version:'1',value:{title:'Read',state:'open'}}
  let archived=false,pushes=0
  await page.route('**/v1/**',async route=>{
    const url=new URL(route.request().url()),path=url.pathname
    const json=(body:unknown)=>route.fulfill({json:body})
    if(path==='/v1/auth/session') return json({userId:'owner',deviceId:'dev',sessionId:'session',
      expiresAt:new Date(Date.now()+900000).toISOString(),workspaceIds:[workspaceId]})
    if(path==='/v1/auth/csrf') return json({token:'synthetic'})
    if(path==='/v1/capabilities') return json({supportedSchemas:[1],supportedCommands:['CreateProject','SetTaskProject']})
    if(path==='/v1/sync/snapshot')return json({...base,records:[taskRow,projectRow],finalCursor:'zero',asOfRevision:'0'})
    if(path==='/v1/sync/changes'){
      const changed=archived&&url.searchParams.get('cursor')==='zero'
      return json({...base,nextCursor:archived?'one':'zero',hasMore:false,batches:changed?[{revision:'1',
        changes:[{...projectRow,version:'2',value:{state:'archived',title:'Reading'}}]}]:[]})
    }
    if(path==='/v1/sync/push') pushes++
    return route.fulfill({status:204})
  })
  const id=(key:string)=>page.getByTestId(key)
  await page.goto('/')
  await id('lang').click()
  await id('cloud-open').click()
  await id('cloud-offline-enable').click()
  await expect(id('cloud-offline-enable')).toBeChecked()
  await page.context().setOffline(true)
  await expect(id('cloud-offline')).toBeVisible()
  await id('projects').locator('summary').first().click()
  await id('project-picker').selectOption(project)
  await id('project-task').selectOption({index:1})
  await id('project-link').click()
  await expect(id('cloud-outbox')).toContainText('Reading')
  archived=true
  await page.context().setOffline(false)
  await expect(id('cloud-outbox')).toContainText('Unconfirmed edit',{timeout:15000})
  await expect(id('cloud-queue-apply')).toHaveCount(0)
  await id('cloud-queue-drop').click()
  await expect(id('cloud-task')).toContainText('Read')
  await id('projects').locator('summary').first().click()
  await id('projects').getByLabel('Show archived projects').check()
  await id('project-picker').selectOption(project)
  await expect(id('project-task')).toHaveCount(0)
  expect(pushes).toBe(0)
})
