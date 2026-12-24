import { expect, test, type Page } from '@playwright/test'

async function openVoice(page: Page, provider = 'speech.example.invalid') {
  const workspaceId = '00000000-0000-4000-8000-000000000001'
  const replica = { workspaceId, epoch: 'example', schemaVersion: 1 }
  const calls: unknown[] = []
  await page.route('**/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(4)
    if (path === 'auth/session') return route.fulfill({ json: {
      userId: 'owner', deviceId: 'browser', sessionId: 'session', workspaceIds: [workspaceId],
    } })
    if (path === 'capabilities') return route.fulfill({ json: {
      supportedSchemas: [1], supportedCommands: ['CaptureText'],
    } })
    if (path === 'sync/snapshot') return route.fulfill({ json: {
      ...replica, records: [], finalCursor: 'zero', asOfRevision: '0',
    } })
    if (path === 'sync/changes') return route.fulfill({ json: {
      ...replica, batches: [], nextCursor: 'zero', hasMore: false,
    } })
    // The account asks whether a recovery code exists. This server predates that route.
    if (path === 'auth/recovery-code') return route.fulfill({ status: 404 })
    if (path === 'auth/csrf') return route.fulfill({ json: { token: 'test-token' } })
    if (path === 'sync/ack') return route.fulfill({ status: 204 })
    if (path === 'assistant/transcribe' && request.method() === 'GET') return route.fulfill({ json: { provider } })
    calls.push([path, request.headers()['x-csrf-token'], request.postDataJSON()])
    return route.fulfill({ json: { text: 'تماس با سارا' } })
  })
  await page.addInitScript(() => {
    // Neither a real microphone nor a real audio provider participates in these tests.
    Object.defineProperty(navigator, 'mediaDevices', { value: {
      getUserMedia: async () => {
        document.documentElement.dataset.mic = 'listening'
        return { getTracks: () => [{ stop: () => { document.documentElement.dataset.mic = 'released' } }] }
      },
    } })
    class Recorder {
      static isTypeSupported(type: string) { return type === 'audio/webm' }
      state = 'inactive'
      ondataavailable?: (event: {data: Blob}) => void
      onstop?: () => void
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        setTimeout(() => {
          this.ondataavailable?.({ data: new Blob(['Synthetic clip']) })
          this.onstop?.()
        }, 10)
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { value: Recorder })
  })
  await page.goto('/')
  await page.getByTestId('cloud-open').click()
  await page.getByTestId('assistant-open').click()
  const text = page.getByTestId('assistant-text')
  await text.fill('فردا')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const mic = () => page.evaluate(() => document.documentElement.dataset.mic)
  await button('گفتار آنلاین').click()
  return { calls, text, button, mic }
}

test('online speech needs separate recording, upload, insertion and capture decisions', async ({ page }) => {
  // A router alone would hide who processes the audio, so the server names both. The client echoes the value.
  const provider = 'ElevenLabs (openrouter.ai)'
  const { calls, text, button, mic } = await openVoice(page, provider)
  await expect(page.getByText(provider, { exact: true })).toBeVisible()
  expect(await mic()).toBeUndefined()
  await button('شروع ضبط').click()
  expect(await mic()).toBe('listening')
  await button('پایان ضبط').click()
  const send = button('ارسال همین ضبط برای تبدیل')
  await expect(send).toBeVisible()
  expect(await mic()).toBe('released')
  expect(calls).toEqual([])
  await send.click()
  await expect(page.getByText('تماس با سارا', { exact: true })).toBeVisible()
  await expect(text).toHaveValue('فردا')
  await button('درج برای ویرایش').click()
  await expect(text).toHaveValue('فردا تماس با سارا')
  await text.fill('فردا تماس با مینا')
  await expect(page.getByTestId('assistant-capture')).toBeEnabled()
  expect(calls).toEqual([['assistant/transcribe', 'test-token', {
    provider, locale: 'fa-IR', format: 'webm',
    allowExternalProcessing: true, audio: Buffer.from('Synthetic clip').toString('base64'),
  }]])
})

test('closing a recording releases the microphone and discards late audio', async ({ page }) => {
  const { calls, text, button, mic } = await openVoice(page)
  await button('شروع ضبط').click()
  await page.getByText('speech.example.invalid', { exact: true }).locator('../..')
    .getByRole('button', { name: 'بستن', exact: true }).click()
  expect(await mic()).toBe('released')
  await button('گفتار آنلاین').click()
  await expect(button('شروع ضبط')).toBeVisible()
  await expect(text).toHaveValue('فردا')
  expect(calls).toEqual([])
})

test('disabled online speech leaves typed text intact without microphone access', async ({ page }) => {
  const { calls, text, mic } = await openVoice(page, '')
  await expect(page.getByText(/گفتار در دسترس نیست/)).toBeVisible()
  expect(await mic()).toBeUndefined()
  await expect(text).toHaveValue('فردا')
  expect(calls).toEqual([])
})
