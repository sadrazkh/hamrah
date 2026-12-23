import { expect, test, type Page } from '@playwright/test'

test.use({trace:'off',screenshot:'off',video:'off',serviceWorkers:'block'})

const origin = 'https://drafts.invalid'
const id = (n:number) => '00000000-0000-4000-8000-' + String(n).padStart(12,'0')
const workspaceId = id(1), wallet = id(2), category = id(3), operationId = id(4)
const until = (minutes:number) => new Date(Date.now()+minutes*60000).toISOString()

async function open(page:Page) {
  const calls:string[] = []
  const denied:string[] = []
  const receipts:string[] = []
  let launch = 0, revoked = false, edited = false, selected = false, reviewed = false, posted = false
  await page.context().addCookies([{url:origin,name:'browser',value:'synthetic'}])
  await page.addInitScript(()=>{
    const host = {
      initData:'start_param=hamrah_drafts&launch=1',ready(){},close(){},
      onEvent:(event:string,handler:()=>void)=>window.addEventListener(event,handler),
      offEvent:(event:string,handler:()=>void)=>window.removeEventListener(event,handler)
    }
    window.addEventListener('fresh-launch',()=>{
      host.initData='start_param=hamrah_drafts&launch=2'
      window.dispatchEvent(new Event('activated'))
    })
    Object.assign(window,{Telegram:{WebApp:host}})
  })
  await page.route('**/*',async route=>{
    const req = route.request()
    const {pathname,origin:site,search} = new URL(req.url())
    const reject = () => { denied.push(pathname); return route.fulfill({status:403}) }
    if(site!==origin) return reject()
    if(pathname==='/mini') return route.fulfill({path:'dist/index.html'})
    if(pathname.startsWith('/assets/') || ['/mark.svg','/app.webmanifest','/favicon.ico'].includes(pathname))
      return route.fulfill({path:'dist'+pathname})
    const headers = await req.allHeaders()
    if(search || req.method()!=='POST' || headers.cookie || headers.referer ||
        !pathname.startsWith('/v1/telegram/mini/drafts/')) return reject()
    const action = pathname.split('/').at(-1)!
    const body = req.postDataJSON()
    calls.push(action)
    if(action==='exchange') {
      if(headers.authorization || Object.keys(body).join()!=='initData') return reject()
      if(revoked) return route.fulfill({status:403})
      if(body.initData!=='start_param=hamrah_drafts&launch='+(launch+1)) return reject()
      launch++
      return route.fulfill({json:{workspaceId,accessToken:'test-'+launch,expiresAt:until(5)}})
    }
    if(!launch || revoked || headers.authorization!=='MiniDraft test-'+launch || body.workspaceId!==workspaceId)
      return reject()
    const task = {card:id(edited?11:10),version:edited?'2':'1',intent:'CreateTask',state:'ready',
      canConfirm:true,expires:until(10),missing:[],payload:{title:edited?'Call Mina':'Call Sara',
        dueDate:'2030-01-03',dueTime:'09:00',timeZone:'Asia/Tehran'}}
    const expense = {card:id(selected?21:20),version:selected?'2':'1',intent:'RecordExpense',
      state:selected?'ready':'incomplete',canConfirm:true,expires:until(10),missing:selected?[]:['accountId'],
      payload:{amount:'125000',currency:'IRR',occurredAt:'2030-01-03T08:00:00Z',timeZone:'Asia/Tehran',
        categoryId:category,...(selected?{accountId:wallet}:{})}}
    if(action==='current') return route.fulfill({json:{
      items:posted?[task]:[task,expense],
      options:posted?[]:[{field:'accountId',value:wallet,label:'Wallet'},{field:'categoryId',value:category,label:'Food'}],
      operations:reviewed?[{operationId}]:[],
    }})
    if(action==='revise' && body.version==='1') {
      if(!edited && body.card===task.card && body.field==='title' && body.value==='Call Mina') {
        edited=true
        return route.fulfill({json:{card:id(11),version:'2'}})
      }
      if(edited && !selected && body.card===expense.card && body.field==='accountId' && body.value===wallet) {
        selected=true
        return route.fulfill({json:{card:id(21),version:'2'}})
      }
    }
    if(action==='review' && selected && !reviewed && body.card===expense.card && body.version==='2') {
      reviewed=true
      return route.fulfill({json:{card:expense.card,version:'2',operationId}})
    }
    if(action==='confirm' && reviewed && !posted && body.operationId===operationId &&
        body.confirm===true && body.acknowledge===false) {
      posted=true
      return route.abort('connectionreset')
    }
    if(action==='receipt' && posted && body.operationId===operationId) {
      receipts.push(body.operationId)
      return route.fulfill({json:{operationId,status:'accepted'}})
    }
    return reject()
  })
  await page.goto(origin+'/mini')
  await expect(page.getByTestId('mini-task-title')).toHaveValue('Call Sara')
  return {calls,denied,receipts,revoke:()=>{revoked=true}}
}

for(const locale of ['fa','en']) test('Mini shared edits and lost expense confirmation · '+locale,async({page})=>{
  const {calls,denied,receipts} = await open(page)
  if(locale==='en') await page.getByRole('button',{name:'English',exact:true}).click()
  await expect(page.getByRole('main')).toHaveAttribute('dir',locale==='en'?'ltr':'rtl')
  const field = page.getByTestId('mini-task-title')
  await field.fill('Call Mina')
  const nextVersion = (card:string) => page.waitForResponse(async response=>{
    if(!response.url().endsWith('/drafts/current') || !response.ok()) return false
    const {items} = await response.json()
    return items.some((item:{card:string})=>item.card===card)
  })
  const revised = nextVersion(id(11))
  await page.getByTestId('mini-task-save').click()
  await revised
  await expect(field).toHaveValue('Call Mina')
  const ready = nextVersion(id(21))
  await page.getByTestId('mini-wallet').selectOption(wallet)
  await ready
  await page.getByTestId('mini-review').last().click()
  await expect(page.getByTestId('mini-confirm')).toBeVisible()
  expect(calls.filter(action=>action==='confirm')).toHaveLength(0)
  const lost = page.waitForEvent('requestfailed',{predicate:req=>req.url().endsWith('/drafts/confirm')})
  await page.getByTestId('mini-confirm').click()
  await lost
  await page.evaluate(()=>window.dispatchEvent(new Event('deactivated')))
  await expect(field).toHaveCount(0)
  await page.evaluate(()=>window.dispatchEvent(new Event('fresh-launch')))
  await expect(page.getByTestId('mini-receipt')).toBeVisible()
  await expect(field).toHaveValue('Call Mina')
  await expect(page.getByTestId('mini-wallet')).toHaveCount(0)
  await expect(page.getByTestId('mini-confirm')).toHaveCount(0)
  expect(calls.slice(calls.lastIndexOf('exchange'))).toContain('receipt')
  expect(receipts).toContain(operationId)
  expect(calls.filter(action=>action==='confirm')).toHaveLength(1)
  expect(denied).toEqual([])
  expect(await page.evaluate(async()=>[(await indexedDB.databases()).length,localStorage.length,sessionStorage.length])).toEqual([0,0,0])
})

test('Mini hides offline drafts and rejects a revoked relaunch',async({page})=>{
  const {calls,revoke,denied} = await open(page)
  revoke()
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')))
  await expect(page.getByTestId('mini-task-title')).toHaveCount(0)
  await expect(page.getByTestId('mini-wallet')).toHaveCount(0)
  const resume = page.waitForResponse(r=>r.url().endsWith('/drafts/exchange'))
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  expect((await resume).status()).toBe(403)
  await expect(page.getByTestId('mini-task-title')).toHaveCount(0)
  expect(calls.filter(action=>action==='current')).toHaveLength(1)
  expect(denied).toEqual([])
})
