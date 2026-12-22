import {expect,test} from '@playwright/test'
import {build} from 'esbuild'

test.use({trace:'off',screenshot:'off',video:'off',serviceWorkers:'block'})
for(const fa of [false,true]) test('Reviewed recurring changes require a complete preview and recover once · '+(fa?'fa':'en'),async({page})=>{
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
            run,t,price:String,commands:['MoveOccurrence','PreviewFutureSeries','ApplyFutureSeries']}}/>
        </>
      }
      refresh(api,access).then(initial=>createRoot(document.querySelector('main')).render(<Harness initial={initial}/>))
    `
  }})
  const base={workspaceId:'ws',epoch:'epoch',schemaVersion:1}
  const up=(kind:string,id:string,value:object,version='1')=>({kind,id,value,version,action:'upsert'})
  const task={ruleId:'rule',title:'Tea',state:'open',dueTime:'08:15',reminderMinutes:30}
  const rule={frequency:'daily',interval:1,monthPolicy:'clamp'}
  const slot={slotKey:'2026-12-01',plannedDate:'2026-12-01',taskId:'task',plannedTime:'08:15',state:'open',timeZone:'Asia/Tehran'}
  const alarm={occurrenceId:'slot',state:'scheduled',triggerAt:'2026-12-01T04:15:00Z',channel:'inApp'}
  const records=[up('task','task',task),up('recurrence','rule',rule),up('occurrence','slot',slot),up('reminder','alarm',alarm),
    up('calendar_state','calendar',{scheduleVersion:'1'})]
  const changes=[up('recurrence','rule',rule,'2'),up('task','task',{...task,reminderMinutes:-1,dueTime:'09:45'},'2'),
    up('occurrence','slot',{...slot,plannedTime:'09:45'},'2'),up('reminder','alarm',{...alarm,state:'cancelled'},'2'),
    up('calendar_state','calendar',{scheduleVersion:'2'},'2')]
  const commands:{type:string;operationId:string;payload:Record<string,unknown>}[]=[]
  let online=false
  await page.route('**/*',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(path==='/') return route.fulfill({contentType:'text/html',body:'<main></main><script src="/test.js"></script>'})
    if(path==='/test.js') return route.fulfill({contentType:'text/javascript',body:output.outputFiles[0].text})
    if(path==='/sync/snapshot') return route.fulfill({json:{...base,records,asOfRevision:'5',finalCursor:'first'}})
    if(path==='/sync/changes') return route.fulfill({json:{...base,nextCursor:'next',hasMore:false,
      batches:online?[{operationId:commands.at(-1)?.operationId,revision:'6',changes}]:[]}})
    if(path==='/sync/ack')return route.fulfill({json:{}})
    if(path==='/sync/push'){
      const cmd=req.postDataJSON().commands[0]
      commands.push(cmd)
      if(cmd.type==='PreviewFutureSeries')return route.fulfill({json:{results:[{operationId:cmd.operationId,
        epoch:'epoch',status:'preview',code:'series.review',entityId:commands.length===1?'other':'rule',entityVersion:'1',
        seriesReview:{observedRevision:commands.length===2?'4':'5'},previewChanges:changes,resultIds:changes.map(r=>r.id)}]}})
      return route.fulfill({status:503})
    }
    if(path==='/sync/receipts/'+commands.at(-1)?.operationId)
      return online?route.fulfill({json:{epoch:'epoch',status:'accepted',revision:'6',operationId:commands.at(-1)?.operationId,entityId:'rule'}}):route.fulfill({status:503})
    return route.abort()
  })
  await page.goto('https://planning.example.invalid/')
  await page.locator('summary').click()
  const select=page.locator('select')
  await select.first().selectOption('slot')
  await expect(select.nth(1)).toHaveValue('one')
  const preview=page.getByRole('button',{name:fa?'پیش‌نمایش':'Preview'})
  const confirm=page.getByRole('button',{name:fa?'تأیید تغییر':'Confirm change'})
  await page.locator('input[type=time]').fill('')
  await preview.click()
  await expect(confirm).toBeVisible()
  expect(commands).toHaveLength(0)
  await select.nth(1).selectOption('future')
  await page.locator('input[type=time]').fill('09:45')
  await expect(page.getByRole('spinbutton')).toHaveValue('30')
  await page.getByRole('spinbutton').fill('-1')
  for(let i=0;i<2;i++){
    await preview.click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(confirm).toHaveCount(0)
  }
  await preview.click()
  await expect(confirm).toBeVisible()
  await expect(page.locator('li').last()).toContainText(fa?'خاموش':'Off')
  await expect(page.locator('output')).toHaveText('5/1')
  await confirm.click()
  const retry=page.getByTestId('plan-receipt')
  await expect(retry).toBeVisible()
  online=true
  await retry.click()
  await expect(page.locator('output')).toHaveText('6/0')
  expect(commands.map(c=>c.type)).toEqual(['PreviewFutureSeries','PreviewFutureSeries','PreviewFutureSeries','ApplyFutureSeries'])
  expect(commands[3].operationId).not.toEqual(commands[2].operationId)
  expect(commands[3].payload).toEqual({...commands[2].payload,previewId:commands[2].operationId,reminderMinutes:-1})
})
