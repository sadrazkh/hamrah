import {test, expect} from '@playwright/test'

test('savings uses a reviewed signed allocation and survives an offline reopen',async({page})=>{
  const workspaceId=crypto.randomUUID(),epoch=crypto.randomUUID()
  const actor={workspaceIds:[workspaceId],userId:crypto.randomUUID(),deviceId:crypto.randomUUID(),sessionId:crypto.randomUUID(),
    expiresAt:new Date(Date.now()+3600000).toISOString()}
  const base={workspaceId,epoch,schemaVersion:1}
  const up=(kind:string,id:string,value:object,version='1')=>({kind,id,value,action:'upsert',version})
  const goal={goalId:'g',accountId:'bank',target:'10000',progress:'0'}
  const records=[up('goal','g',{title:'Trip',source:'finance',unit:'IRR',target:'10000'}),
    up('entry','entry',{kind:'income',businessDate:'2027-01-02'}),
    up('ledger_account','bank',{kind:'bank',name:'Card'}),
    up('posting','posting',{accountId:'bank',amount:'1000',entryId:'entry',side:'debit',lineNo:1})]
  const commands:string[]=[]
  let batches:object[]=[],offline=false
  await page.route('**/v1/**',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname.slice(4)
    if(offline)return route.abort()
    if(path==='auth/session')return route.fulfill({json:actor})
    if(path==='auth/csrf')return route.fulfill({json:{token:'test'}})
    if(path==='capabilities')return route.fulfill({json:{supportedSchemas:[1],supportedCommands:['BindSavingGoal','AllocateSaving']}})
    if(path==='sync/snapshot')return route.fulfill({json:{...base,records,asOfRevision:'1',finalCursor:'base'}})
    if(path==='sync/changes'){
      const delta=batches
      batches=[]
      return route.fulfill({json:{...base,batches:delta,hasMore:false,nextCursor:'current'}})
    }
    if(path==='sync/ack')return route.fulfill({status:204})
    if(path==='sync/push'){
      const [cmd]=req.postDataJSON().commands
      const first=commands.length===0
      commands.push(cmd.type)
      expect(cmd.payload).toEqual(first?{accountId:'bank',goalVersion:'1'}:{postingId:'posting',amount:'500'})
      expect(cmd.baseVersion).toBe(first?null:'1')
      const changes=first?[up('saving_goal','g',goal)]:[up('saving_goal','g',{...goal,progress:'500'},'2'),
        up('saving_allocation','a',{savingId:'g',postingId:'posting',amount:'500'})]
      const revision=String(commands.length+1),operationId=cmd.operationId
      batches.push({operationId,revision,changes})
      return route.fulfill({json:{results:[{operationId,revision,epoch,status:'accepted',entityId:'g',
        entityVersion:String(commands.length),resultIds:changes.map(r=>r.id)}]}})
    }
    return route.fulfill({status:404})
  })
  await page.goto('/')
  const panel=page.getByTestId('savings')
  await page.getByTestId('cloud-open').click()
  await page.getByTestId('cloud-offline-enable').click()
  await expect(page.getByTestId('cloud-offline-enable')).toBeChecked()
  await panel.locator('summary').click()
  await panel.locator('select').selectOption('bank')
  await panel.getByText('بررسی',{exact:true}).click()
  expect(commands).toHaveLength(0)
  await page.getByTestId('finance-confirm').click()
  await panel.locator('select[name=choice]').selectOption('posting')
  await panel.locator('input[name=amount]').fill('50')
  await panel.getByText('بررسی',{exact:true}).click()
  expect(commands).toEqual(['BindSavingGoal'])
  await page.getByTestId('finance-confirm').click()
  await expect(panel).toContainText('۹۵۰ تومان')
  await panel.getByText('پنهان کردن').click()
  await expect(panel).not.toContainText('Trip')
  await panel.getByText('نمایش همه').click()
  await panel.locator('input[type=checkbox]').check()
  await expect(panel).toContainText('۹٬۵۰۰ ریال')
  offline=true
  await page.reload()
  await page.getByTestId('cloud-open').click()
  await panel.locator('summary').click()
  await expect(panel).toContainText('۹۵۰ تومان')
  await expect(panel.locator('form')).toHaveCount(0)
  expect(commands).toEqual(['BindSavingGoal','AllocateSaving'])
})
