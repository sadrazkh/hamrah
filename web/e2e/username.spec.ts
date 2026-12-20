import { expect, test } from '@playwright/test'

test('username validation, conflicts and legacy email sign-in use separate payloads', async ({page}) => {
  const f = (name:string) => page.getByTestId('cloud-' + name)
  const calls: unknown[] = []
  await page.route('**/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/v1/auth/session') return route.fulfill({ status:401 })
    if (path === '/v1/auth/csrf') return route.fulfill({ json:{ token:'test-token' } })
    calls.push([path, request.postDataJSON()])
    if (path === '/v1/auth/register') return route.fulfill({ status:409, json:{code:'username.unavailable'} })
    return route.fulfill({ status:401 })
  })
  await page.goto('/')
  await f('open').click()
  await f('register').click()
  const password = 'Synthetic-Pass-012345'
  await f('username').fill('bad@name')
  await f('password').fill(password)
  await f('complete').click()
  await expect(page.getByRole('alert')).toContainText('زیرخط')
  expect(calls).toEqual([])
  await f('username').fill('Alpha_01')
  await f('complete').click()
  await expect(page.getByRole('alert')).toContainText('در دسترس نیست')
  expect(calls).toEqual([['/v1/auth/register',{username:'Alpha_01',password}]])
  await f('register').click()
  await f('username').fill('old@example.invalid')
  await f('password').fill(password)
  await f('login').click()
  await expect(page.getByRole('alert')).toContainText('رمز عبور')
  expect(calls[1]).toEqual(['/v1/auth/login',{email:'old@example.invalid',password,channel:'web'}])
})
