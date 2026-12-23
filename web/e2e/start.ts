import { preview } from 'vite'
import headers from '../../tests/fixtures/web-headers.json' with { type: 'json' }

export default async function start() {
  const app = await preview({
    // The same contract the .NET host is tested against.
    preview: { host: '127.0.0.1', port: 4189, strictPort: true, headers: headers.shell },
  })
  return async () => {
    await app.close()
  }
}
