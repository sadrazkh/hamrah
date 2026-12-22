import { expect,test,type Page } from '@playwright/test'

test.use({trace:'off',screenshot:'off',video:'off',serviceWorkers:'block'})
const origin='https://embedded.invalid'
async function intercept(page:Page){
  const launches:string[]=[], unexpected:string[]=[]
  let workspace='',name=''
  await page.context().addCookies([{url:origin,name:'browser',value:'synthetic'}])
  await page.route('**/*',async route=>{
    const req=route.request()
    const {pathname,origin:site}=new URL(req.url())
    if(site!==origin) return route.abort()
    if(pathname==='/mini')return route.fulfill({path:'dist/index.html'})
    if(pathname.startsWith('/assets/')||pathname==='/mark.svg'||pathname==='/app.webmanifest')
      return route.fulfill({path:'dist'+pathname})
    const headers=await req.allHeaders()
    if(headers.cookie||req.method()!=='POST'||headers.referer) unexpected.push(pathname)
    if(pathname==='/v1/telegram/mini/exchange'){
      const input=req.postDataJSON()
      if(headers.authorization||Object.keys(input).join()!=='initData') unexpected.push(pathname)
      if(!['alpha','beta','gamma'].includes(input.initData)||launches.includes(input.initData))
        return route.fulfill({status:403})
      name=input.initData
      launches.push(name)
      workspace='00000000-0000-4000-8000-00000000000'+launches.length
      return route.fulfill({json:{workspaceId:workspace,accessToken:'test-'+name,
        expiresAt:new Date(await page.evaluate(()=>Date.now())+120000).toISOString()}})
    }
    if(pathname==='/v1/graphql'){
      const {operationName,variables}=req.postDataJSON()
      if(variables.ws!==workspace||headers.authorization!=='Mini test-'+name) unexpected.push(pathname)
      const snapshot={workspaceId:workspace}, pageInfo={hasNextPage:false}
      if(operationName==='Today'&&variables.money===false) return route.fulfill({json:{data:{
        today:{snapshot,tasks:{pageInfo,nodes:[{title:name+' '+variables.day,occurrenceId:'t',state:'open'}]}}
      }}})
      if(operationName==='ReviewMoney') return route.fulfill({json:{data:{finances:{snapshot,
        accounts:[{id:'a',name:'Wallet',balanceKnown:true,balance:'1200'}],
        entries:{pageInfo,nodes:[]},netExpense:'200'}}}})
    }
    unexpected.push(pathname)
    return route.abort()
  })
  return {launches,unexpected}
}

async function emit(page:Page,event:string){
  await page.evaluate(name=>window.dispatchEvent(new Event(name)),event)
}

test('no host gives a safe exit without booting the guest app',async({page})=>{
  const {launches,unexpected}=await intercept(page)
  await page.goto(origin+'/mini')
  await expect(page.getByRole('button',{name:/Close/})).toBeVisible()
  expect(launches).toEqual([])
  expect(unexpected).toEqual([])
  expect(await page.evaluate(()=>indexedDB.databases())).toEqual([])
})

test('verified embedded launch isolates reads, navigation and expiry across subjects',async({page})=>{
  const {launches,unexpected}=await intercept(page)
  await page.clock.install()
  await page.addInitScript(()=>{
    const host={
      initData:'alpha',ready(){},close(){document.body.dataset.closed='yes'},
      onEvent:(name:string,handler:()=>void)=>window.addEventListener(name,handler),
      offEvent:(name:string,handler:()=>void)=>window.removeEventListener(name,handler)
    }
    window.addEventListener('switch',()=>{host.initData='beta'})
    window.addEventListener('renew',()=>{host.initData='gamma'})
    Object.assign(window,{Telegram:{WebApp:host}})
  })
  await page.goto(origin+'/mini')
  await expect(page.getByText(/^alpha /)).toBeVisible()
  await expect(page.getByRole('main')).toHaveAttribute('dir','rtl')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  await click('English')
  await expect(page.getByRole('main')).toHaveAttribute('dir','ltr')
  await click('Calendar')
  await page.getByLabel('Day').fill('2026-10-19')
  await expect(page.getByText('alpha 2026-10-19')).toBeVisible()
  await click('Account')
  await expect(page.getByText(/Wallet · 120 tomans/)).toBeVisible()
  await click('Report')
  await expect(page.getByText(/Net expenses · 20 tomans/)).toBeVisible()
  await page.setViewportSize({width:320,height:560})
  await emit(page,'viewportChanged')
  await expect(page.locator('main section')).toHaveCSS('padding','7.5px')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await emit(page,'backButtonClicked')
  await expect(page.getByText(/^alpha /)).toBeVisible()
  await emit(page,'deactivated')
  await expect(page.getByText(/^alpha /)).toHaveCount(0)
  await emit(page,'activated')
  await expect(page.getByText(/Reopen Hamrah/)).toBeVisible()
  await expect(page.getByText(/^alpha /)).toHaveCount(0)
  await emit(page,'switch')
  await emit(page,'activated')
  await expect(page.getByText(/^beta /)).toBeVisible()
  await expect(page.getByText(/^alpha /)).toHaveCount(0)
  await page.clock.fastForward(121000)
  await expect(page.getByText(/Session expired/)).toBeVisible()
  await expect(page.getByText(/^beta /)).toHaveCount(0)
  await emit(page,'renew')
  await emit(page,'activated')
  await expect(page.getByText(/^gamma /)).toBeVisible()
  await page.getByRole('button',{name:'بستن'}).click()
  await expect(page.locator('body')).toHaveAttribute('data-closed','yes')
  await emit(page,'activated')
  await expect(page.getByText(/^gamma /)).toHaveCount(0)
  expect(launches).toEqual(['alpha','beta','gamma'])
  expect(unexpected).toEqual([])
  expect(await page.evaluate(async()=>[(await indexedDB.databases()).length,localStorage.length,sessionStorage.length])).toEqual([0,0,0])
})
