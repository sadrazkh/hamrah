// Run from web/ only against the disposable Hamrah.ClientFixture.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'

const {run,url}=JSON.parse(await readFile(join(process.env.HAMRAH_FIXTURE,'run.json'),'utf8'))
if(!/^https:\/\/127\.0\.0\.1:\d+$/.test(url)||!/^[0-9a-f]{32}$/.test(run))throw Error('Invalid local fixture')
const browser=await chromium.launch({channel:process.env.HAMRAH_BROWSER||undefined})
try{
  const page=await browser.newPage({ignoreHTTPSErrors:true,serviceWorkers:'block',timezoneId:'Asia/Tehran'})
  page.setDefaultTimeout(15000)
  let chunks=0, previews=0, lost=false
  await page.route('**/*',async route=>{
    const location=new URL(route.request().url())
    if(location.origin!==url)return route.abort()
    if(location.pathname==='/v1/guest/preview') previews++
    if(location.pathname==='/v1/guest/chunks'){
      chunks++
      const response=await route.fetch()
      if(response.ok()&&!lost){
        lost=true
        return route.abort()
      }
      return route.fulfill({response})
    }
    return route.continue()
  })
  const field=id=>page.getByTestId(id)
  const click=name=>field('cloud-'+name).click()
  await page.goto(url)
  await field('lang').click()
  const panel=field('dues')
  await panel.locator('summary').click()
  await panel.getByText('New payment schedule').click()
  await panel.getByLabel('Obligation').selectOption('rent')
  await panel.getByLabel('Payment title').fill('House')
  await panel.getByLabel('Amount each').fill('12300')
  await panel.getByLabel('First due date').fill('2024-01-31')
  await panel.getByLabel('Monthly payments').fill('2')
  await panel.getByText('Schedule without spending').click()
  await panel.getByRole('button',{name:'Review',exact:true}).first().click()
  await panel.getByText('Record payment despite warning').click()
  await expect(field('expense-row')).toHaveCount(1)
  await click('open')
  await click('register')
  await field('cloud-username').fill('rent_'+run.slice(0,20))
  await field('cloud-password').fill('Synthetic-'+run)
  await click('complete')
  const checkbox=page.getByRole('checkbox',{name:/Payment schedule.*House/})
  await expect(checkbox).toBeVisible({timeout:15000})
  await expect(checkbox).not.toBeChecked()
  expect(previews).toBe(0)
  await checkbox.check()
  await click('preview')
  await click('approve')
  await click('warning-confirm')
  await expect.poll(()=>lost,{timeout:15000}).toBe(true)
  await page.reload()
  await click('open')
  await click('resume')
  await expect(field('cloud-preview')).toBeEnabled({timeout:15000})
  await expect(field('cloud-expense')).toHaveCount(1)
  await expect(field('expense-row')).toHaveCount(1)
  await field('cloud-dues').locator('summary').first().click()
  await expect(field('cloud-dues')).toContainText('2024-02-29')
  await expect(field('cloud-dues').getByRole('button',{name:'Review payment',exact:true})).toHaveCount(1)
  expect(chunks).toBe(2)
  await checkbox.check()
  await click('preview')
  await expect(page.getByText('Link existing',{exact:true})).toHaveCount(4)
  await click('cancel')
  expect(chunks).toBe(2)
  console.log('Paid guest plan, recovery and duplicate review passed')
}finally{await browser.close()}
