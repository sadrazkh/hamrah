import {expect, test} from '@playwright/test'

for (const scenario of ['focus', 'open', 'ignore'] as const) {
  test('payment notification safely routes to the root: ' + scenario, async ({page, context}) => {
    const writes: string[] = []
    page.on('request', req => {
      if (!['GET', 'HEAD'].includes(req.method())) writes.push(req.method())
    })
    await page.goto('/')
    await expect(page.getByTestId('offline-ready')).toBeVisible()
    const worker = context.serviceWorkers().find(candidate => candidate.url().endsWith('/sw.js'))
    expect(worker).toBeDefined()
    const calls = await worker!.evaluate(async mode => {
      const observed: string[] = []
      const scope = self as unknown as {clients: {matchAll: () => Promise<{url:string; focus:() => Promise<number>}[]>; openWindow: (path:string) => Promise<null>}}
      scope.clients.matchAll = async () => {
        observed.push('match')
        const help = {url: self.location.origin + '/help/en.html', focus: async () => observed.push('help')}
        const root = {url: self.location.origin + '/', focus: async () => observed.push('focus')}
        return (mode === 'focus' ? [help, root] : [help])
      }
      scope.clients.openWindow = async path => {
        observed.push(path)
        return null
      }
      const work: Promise<unknown>[] = []
      self.dispatchEvent(Object.assign(new Event('notificationclick'), {
        notification: {
          tag: mode === 'ignore' ? 'other-alert' : 'hamrah-payment-due-v1',
          data: {account: 'synthetic-account', receipt: 'synthetic-receipt', amount: 741},
          close: () => observed.push('close'),
        },
        waitUntil: (promise: Promise<unknown>) => work.push(promise),
      }))
      await Promise.all(work)
      return observed
    }, scenario)
    expect(calls).toEqual(scenario === 'ignore' ? [] : ['close', 'match', scenario === 'focus' ? 'focus' : '/'])
    expect(writes).toEqual([])
    await expect(page.getByTestId('expense-row')).toHaveCount(0)
  })
}
