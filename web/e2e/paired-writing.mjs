// Between Android live passes, with a disposable loopback fixture and synthetic records only.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'

const {run,url}=JSON.parse(await readFile(join(process.env.HAMRAH_FIXTURE,'run.json'),'utf8'))
if(!/^https:\/\/127\.0\.0\.1:\d+$/.test(url)||!/^[0-9a-f]{32}$/.test(run))throw Error('Invalid loopback fixture')
const browser=await chromium.launch({channel:process.env.HAMRAH_BROWSER||undefined})
try{
  const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'})
  const page=await context.newPage()
  const field=id=>page.getByTestId(id)
  const limited=[]
  page.on('response',response=>{if(response.status()===429)limited.push(new URL(response.url()).pathname)})
  await page.route('**/*',route=>new URL(route.request().url()).origin===url?route.continue():route.abort())
  await page.goto(url)
  await field('cloud-open').click()
  await field('cloud-username').fill('android_'+run.slice(0,20))
  await field('cloud-password').fill('Synthetic-'+run)
  await field('cloud-login').click()
  await field('cloud-offline-enable').click()
  await expect(field('cloud-offline-enable')).toBeChecked({timeout:15000})
  const panel=field('private-writing')
  await panel.getByRole('button').first().click()
  await panel.getByText('Shared journal',{exact:false}).first().click()
  await expect(panel.locator('textarea')).toHaveValue('Original')
  await expect(field('cloud-refresh')).toBeEnabled()
  await context.setOffline(true)
  await expect(field('cloud-offline')).toBeVisible()
  await panel.locator('textarea').fill('Browser offline')
  await panel.getByRole('button',{name:/Save draft|ذخیرهٔ پیش/}).click()
  const upload=panel.getByRole('button',{name:/Confirm upload|تأیید ارسال/})
  await expect(upload).toBeDisabled()
  await context.setOffline(false)
  await expect(field('cloud-offline')).toHaveCount(0,{timeout:15000})
  const reopen=panel.getByRole('button',{name:/Cloud private writing|نوشته‌های خصوصی ابری/})
  await expect(panel).toBeVisible()
  if(await reopen.isVisible())await reopen.click()
  await upload.click()
  await expect(upload).toHaveCount(0,{timeout:15000})
  expect(limited).toEqual([])
  console.log('Private browser draft sent after explicit confirmation')
}finally{await browser.close()}
