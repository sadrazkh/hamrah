import {test,expect} from '@playwright/test'
import {build} from 'esbuild'

// Build only this test harness in memory. All HTTPS requests are intercepted.
// Do not persist trace payloads, form values or screenshots, even for synthetic proofs.
test.use({trace:'off',screenshot:'off',video:'off',serviceWorkers:'block'})
test('isolated account review verifies possession, fences before POST and requires login after cancellation',async({page})=>{
  const output=await build({bundle:true,write:false,jsx:'automatic',platform:'browser',stdin:{
    resolveDir:process.cwd(),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client'
      import {useState} from 'react'
      import {ClosureExperiment} from './src/ui/ClosureExperiment'
      import {Api} from './src/sync/cloud'
      const api=new Api()
      function Test(){
        const [access,set]=useState({workspaceId:'a',actor:{userId:'owner',deviceId:'dev',sessionId:'session',workspaceIds:['a']}})
        return <ClosureExperiment api={api} access={access} enabled={true} busy={false}
          run={fn=>navigator.locks.request('hamrah-account',fn)} t={(_,en)=>en}
          stop={async()=>{document.body.dataset.stopped='true';set(undefined)}}/>
      }
      createRoot(document.querySelector('main')).render(<Test/>)
    `
  }})
  let closes=0,cancels=0
  await page.route('**/*',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<main></main><script src="/test.js"></script>'})
    if(path==='/test.js')return route.fulfill({contentType:'text/javascript',body:output.outputFiles[0].text})
    if(path==='/v1/capabilities')return route.fulfill({json:{experimentalAccountSuspension:true}})
    if(path==='/v1/auth/session')return route.fulfill({json:{userId:'owner',deviceId:'dev',sessionId:'session',workspaceIds:['a']}})
    if(path==='/v1/auth/csrf')return route.fulfill({json:{token:'synthetic'}})
    if(path==='/v1/auth/close'||path==='/v1/auth/cancel-closure'){
      expect(await page.evaluate(()=>document.body.dataset.stopped)).toBe('true')
      expect(req.headers()['x-csrf-token']==='synthetic').toBe(true)
      if(path.endsWith('/close')){closes++;return route.fulfill({status:202})}
      cancels++
      return route.fulfill({status:204})
    }
    return route.abort()
  })
  await page.goto('https://127.0.0.1:49189/')
  await page.getByText('Close test account').click()
  const code=await page.locator('bdi').innerText()
  await page.getByLabel('I saved the recovery code').check()
  await expect(page.locator('bdi')).toHaveCount(0)
  await page.getByLabel('Current password').fill('Synthetic-password-2026')
  await page.getByLabel('Saved code',{exact:true}).fill('x'.repeat(43))
  await expect(page.getByLabel('I confirm closure of my cloud account')).toBeDisabled()
  await page.getByLabel('Saved code',{exact:true}).fill(code)
  await page.getByLabel('I confirm closure of my cloud account').check()
  await page.getByText('Request cloud closure').click()
  await expect(page.getByText(/Cloud stopped/)).toBeVisible()
  await page.getByText('Cancel test closure').click()
  await page.getByLabel('Username or email').fill('owner')
  await page.getByLabel('Saved code',{exact:true}).fill(code)
  await page.getByLabel('Current password').fill('Synthetic-password-2026')
  await page.getByText('Cancel cloud closure').click()
  await expect(page.getByText(/Cancelled. Sign in again/)).toBeVisible()
  expect([closes,cancels]).toEqual([1,1])
  expect(await page.evaluate(()=>localStorage.length+sessionStorage.length)).toBe(0)
})
