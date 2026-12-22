import { test, expect } from '@playwright/test'

for(const en of [true,false]) test('cloud assistant reviews one selected draft without consuming the other '+(en?'en':'fa'),async({page})=>{
  const workspaceId='00000000-0000-4000-8000-000000000001'
  const first='00000000-0000-4000-8000-000000000002'
  const second='00000000-0000-4000-8000-000000000003'
  const replica={workspaceId,epoch:'test',schemaVersion:1}
  const draft=(id:string,title:string)=>({id,kind:'draft_item',action:'upsert',version:'1',
    value:{captureId:workspaceId,state:'incomplete',intent:'CreateTask',missing:['dueTime'],payload:{title,dueDate:'2030-01-02'}}})
  const records=[draft(first,'Call'),draft(second,'Walk')]
  const commands=['CaptureText','PreviewAssistantChanges','ConfirmAssistantChanges']
  const sent:string[]=[]
  let changed=false
  await page.route('**/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname
    const json=(body:unknown)=>route.fulfill({json:body})
    if(path==='/v1/auth/session') return json({userId:'owner',deviceId:'dev',sessionId:'session',workspaceIds:[workspaceId]})
    if(path==='/v1/auth/csrf') return json({token:'synthetic'})
    if(path==='/v1/capabilities') return json({supportedSchemas:[1],supportedCommands:commands})
    if(path==='/v1/sync/snapshot') return json({...replica,records,finalCursor:'zero',asOfRevision:'0'})
    if(path==='/v1/sync/push'){
      const [cmd]=route.request().postDataJSON().commands
      sent.push(cmd.type)
      const {entityId,operationId}=cmd
      const base={operationId,entityId,epoch:replica.epoch,entityVersion:'1'}
      if(cmd.type===commands[1]){
        expect(operationId).toBe(entityId)
        expect(cmd.payload.items[0].changes).toEqual({field:'dueTime',mode:'choice',value:'08:30'})
        return json({results:[{...base,status:'preview',code:'assistant.review',resultIds:[first]}]})
      }
      expect(cmd.type).toBe(commands[2])
      expect(cmd.payload.selected).toEqual([first])
      changed=true
      return json({results:[{...base,status:'accepted',revision:'1',resultIds:[first]}]})
    }
    if(path==='/v1/sync/changes'){
      const updated={...records[0],version:'2',value:{...records[0].value,state:'ready',missing:[],
        payload:{...records[0].value.payload,dueTime:'08:30'}}}
      const apply=changed && new URL(route.request().url()).searchParams.get('cursor')==='zero'
      return json({...replica,batches:apply?[{revision:'1',changes:[updated]}]:[],nextCursor:changed?'one':'zero',hasMore:false})
    }
    return route.fulfill({status:204})
  })
  await page.goto('/')
  const id=(key:string)=>page.getByTestId(key)
  if(en) await id('lang').click()
  await id('cloud-open').click()
  await id('assistant-open').click()
  await id('changes').getByRole('button').click()
  for(let step=0;step<2;step++){
    await id('changes-target').selectOption(first)
    await id('changes').locator('input[type=time]').fill('08:30')
    await id('changes-add').click()
    await expect(id('changes')).toContainText(en?'Missing':'نامشخص')
    await expect(id('changes')).toContainText('08:30')
    await id('changes-preview').click()
    await expect(id('changes-confirm')).toBeDisabled()
    await id('changes').getByRole('checkbox').check()
    await expect(id('changes-confirm')).toBeEnabled()
    if(!step) await id('changes-cancel').click()
    await expect(id('assistant-item')).toHaveCount(2)
    expect(changed).toBe(false)
  }
  await id('changes-confirm').click()
  await expect(id('assistant-item').filter({hasText:'Call'})).toContainText('08:30')
  await expect(id('assistant-item').filter({hasText:'Walk'})).not.toContainText('08:30')
  expect(sent).toEqual([commands[1],commands[1],commands[2]])
})

test('expense correction freezes a scoped warning and changing accounts drops it on older servers',async({page})=>{
  const workspaceId='00000000-0000-4000-8000-000000000010'
  const root='00000000-0000-4000-8000-000000000011'
  const wallet='00000000-0000-4000-8000-000000000012'
  const replica={workspaceId,epoch:'epoch',schemaVersion:1}
  const row=(kind:string,id:string,value:object)=>({kind,id,value,action:'upsert',version:'1'})
  const records=[
    row('ledger_account',wallet,{kind:'bank',name:'Card'}),
    row('balance_policy','policy',{accountId:wallet,openingState:'unknown'}),
    row('entry',root,{kind:'expense',description:'Synthetic',rootEntryId:root,chainVersion:'1',businessDate:'2029-01-03'}),
    row('posting','first',{lineNo:1,accountId:'category',entryId:root,side:'debit',amount:'1000'}),
    row('posting','second',{lineNo:2,accountId:wallet,entryId:root,side:'credit',amount:'1000'}),
  ]
  const commands=['CaptureText','PreviewAssistantChanges','ConfirmAssistantChanges']
  let switched=false
  const sent:string[]=[]
  await page.route('**/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname
    const json=(body:unknown)=>route.fulfill({json:body})
    if(path==='/v1/auth/session') return json({userId:switched?'new':'owner',deviceId:'dev',sessionId:'session',workspaceIds:[workspaceId]})
    if(path==='/v1/auth/csrf') return json({token:'synthetic'})
    if(path==='/v1/capabilities') return json({supportedSchemas:[1],supportedCommands:switched?commands.slice(0,2):commands})
    if(path==='/v1/sync/snapshot') return json({...replica,records,finalCursor:'zero',asOfRevision:'0'})
    if(path==='/v1/sync/changes') return json({...replica,batches:[],nextCursor:'zero',hasMore:false})
    if(path==='/v1/sync/push'){
      const [cmd]=route.request().postDataJSON().commands
      sent.push(cmd.type)
      const {entityId,operationId}=cmd
      if(cmd.type===commands[1]){
        expect(cmd.payload.items[0].changes).toEqual({effectiveEntryId:root,amount:'2000',currency:'IRR'})
        return json({results:[{operationId,entityId,epoch:replica.epoch,entityVersion:'1',status:'preview',
          code:'assistant.review',resultIds:[root]}]})
      }
      expect(cmd.warnings).toBeUndefined()
      return json({results:[{operationId,status:'needsConfirmation',warning:{
        accountId:wallet,observedRevision:'0',policyVersion:'1',code:'balance.unknown'}}]})
    }
    return route.fulfill({status:204})
  })
  const id=(key:string)=>page.getByTestId(key)
  await page.goto('/')
  await id('lang').click()
  await id('cloud-open').click()
  await id('assistant-open').click()
  await id('changes').getByRole('button').click()
  await id('changes-target').selectOption(root)
  await id('changes').getByLabel('Amount').fill('۲۰۰')
  await expect(id('changes-add')).toBeDisabled()
  await id('changes').getByLabel('Unit').selectOption('toman')
  await id('changes-add').click()
  await expect(id('changes')).toContainText('2029-01-03')
  await id('changes-preview').click()
  await id('changes').getByRole('checkbox').check()
  await id('changes-confirm').click()
  await expect(id('changes')).toContainText('Balance unknown.')
  await expect(id('changes').getByRole('checkbox')).toBeDisabled()
  await expect(id('changes-warning')).toBeEnabled()
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click()
  switched=true
  await id('cloud-open').click()
  await id('assistant-open').click()
  await expect(id('assistant-text')).toBeVisible()
  await expect(id('changes')).toHaveCount(0)
  expect(sent).toEqual([commands[1],commands[2]])
})
