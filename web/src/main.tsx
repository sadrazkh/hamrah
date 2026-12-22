import { createRoot } from 'react-dom/client'
import '@fontsource-variable/vazirmatn'
import './ui/styles.css'

const root=createRoot(document.getElementById('root')!)
if (/^\/mini(?:\/|$)/.test(location.pathname)) {
  // Never initialize guest storage, browser auth or the PWA worker in an embedded launch.
  void import('./ui/Mini').then(({mountMini})=>mountMini(root))
} else {
  void Promise.all([import('./ui/Privacy'),import('./ui/App')]).then(([{ScreenGate},{App}])=>{
    root.render(<ScreenGate><App /></ScreenGate>)
  })
}
