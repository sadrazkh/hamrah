import {expect,test} from '@playwright/test'
import {build} from 'esbuild'

test.use({trace:'off',screenshot:'off',video:'off',serviceWorkers:'block'})
for(const fa of [false,true]) test('Selected calendar move reconciles by receipt · '+(fa?'fa':'en'),async({page})=>{
  const output=await build({bundle:true,write:false,jsx:'automatic',platform:'browser',stdin:{
    resolveDir:process.cwd(),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client'
      import {useState} from 'react'
      import {CloudPlanning} from './src/ui/CloudPlanning'
      import {refresh} from './src/sync/cloud'
      import {reminders} from './src/planning/reminders'
      const access={workspaceId:'ws',actor:{userId:'owner',deviceId:'dev',sessionId:'session',workspaceIds:['ws']}}
      const api={call:async(path,body)=>{
        const res=await fetch('/'+path,{method:'POST',body:JSON.stringify(body)})
        if(!res.ok) throw Error('offline')
        return res.json()
      }}
      function Harness({initial}){
        const [cloud,setCloud]=useState(initial)
        const [busy,setBusy]=useState(false)
        const [notice,setNotice]=useState('')
        const run=async fn=>{setBusy(true);try{await fn()}catch{setNotice('offline')}finally{setBusy(false)}}
        const t=(fa,en)=>${fa} ?fa:en
        return <>
          <output>{cloud.revision+'/'+reminders(access,cloud).length}</output>
          <div>{notice}</div>
          <CloudPlanning {...{api,access,cloud,setCloud,busy,blocked:false,source:'local',setNotice,setError:setNotice,
            run,t,price:String,commands:['CreateBlock','ProposeMoves','ApplyProposal']}}/>
        </>
      }
      refresh(api,access).then(initial=>createRoot(document.querySelector('main')).render(<Harness initial={initial}/>))
    `
  }})
  const base={workspaceId:'ws',epoch:'epoch',schemaVersion:1}
  const up=(kind:string,id:string,value:object,version='1')=>({kind,id,value,version,action:'upsert'})

  const block={title:'Review',locked:false,status:'active',startAt:'2026-12-17T09:00:00+03:30',endAt:'2026-12-17T10:00:00+03:30',timeZone:'Asia/Tehran'}
  const proposal={calendarVersion:'1'}
  const move={proposalId:'p',blockId:'a',expectedVersion:'1',proposedStart:'2026-12-17T08:00:00+03:30',proposedEnd:'2026-12-17T09:00:00+03:30'}
  const records=[up('block','a',block),up('calendar_state','calendar',{scheduleVersion:'1'}),
    up('proposal','sibling',proposal),up('proposed_move','m2',{...move,proposalId:'sibling'})]
  const preview=[up('proposal','p',proposal),up('proposed_move','m',move)]
  const changes=[up('block','a',{...block,startAt:move.proposedStart,endAt:move.proposedEnd},'2'),
    up('proposal','p',{...proposal,confirmedAt:'2026-12-15T12:00:00Z'},'2'),up('calendar_state','calendar',{scheduleVersion:'2'},'2')]
  const commands:{type:string;operationId:string;entityId:string;payload:Record<string,unknown>}[]=[]
  let online=false
  await page.route('**/*',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(path==='/') return route.fulfill({contentType:'text/html',body:'<main></main><script src="/test.js"></script>'})
    if(path==='/test.js') return route.fulfill({contentType:'text/javascript',body:output.outputFiles[0].text})
    if(path==='/sync/snapshot') return route.fulfill({json:{...base,records,asOfRevision:'5',finalCursor:'first'}})

    if(path==='/sync/changes') return route.fulfill({json:{...base,nextCursor:'next',hasMore:false,
      batches:online?[{operationId:commands[1].operationId,revision:'7',changes}]:
        commands.length?[{operationId:commands[0].operationId,revision:'6',changes:preview}]:[]}})
    if(path==='/sync/ack')return route.fulfill({json:{}})
    if(path==='/sync/push'){
      const cmd=req.postDataJSON().commands[0]
      commands.push(cmd)
      if(cmd.type==='ProposeMoves') {
        preview[0].id=cmd.entityId
        move.proposalId=cmd.entityId
        changes[1].id=cmd.entityId
        return route.fulfill({json:{results:[{operationId:cmd.operationId,entityId:cmd.entityId,entityVersion:'1',
          epoch:'epoch',status:'accepted',revision:'6',resultIds:[cmd.entityId,'m']}]}})
      }
      return route.fulfill({status:503})
    }
    const last=commands.at(-1)
    if(path==='/sync/receipts/'+last?.operationId)
      return online?route.fulfill({json:{epoch:'epoch',status:'accepted',revision:'7',operationId:last?.operationId,
        entityId:last?.entityId,entityVersion:'2',resultIds:[last?.entityId,'a','calendar']}}):route.fulfill({status:503})
    return route.abort()
  })
  await page.goto('https://planning.example.invalid/')
  await page.getByTestId('block-open').click()
  const card=page.getByTestId('block-review')
  await expect(card).toHaveCount(1)
  await page.getByTestId('block-select').selectOption({index:1})
  await page.getByTestId('block-preview').first().click()
  await expect(card).toHaveCount(2)
  await card.first().getByRole('button').last().click()
  await expect(card).toHaveCount(1)
  expect(commands).toHaveLength(1)
  await expect(card).toContainText('09:00–10:00')
  await expect(card).toContainText('08:00–09:00')
  await expect(card).toContainText(fa?'یادآوری کار تغییری نمی‌کند':'Task reminders stay unchanged')
  await card.getByRole('button').first().click()
  const retry=page.getByTestId('plan-receipt')
  await expect(retry).toBeVisible()
  online=true
  await retry.click()
  await expect(page.locator('output')).toHaveText('7/0')
  await expect(retry).toHaveCount(0)
  await expect(card).toHaveCount(0)
  expect(commands.map(c=>c.type)).toEqual(['ProposeMoves','ApplyProposal'])
  expect(commands[1].entityId).toBe(commands[0].entityId)
  expect(commands[1].payload).toEqual({calendarVersion:'1',targets:[{kind:'block',id:'a',version:'1'}]})
})
