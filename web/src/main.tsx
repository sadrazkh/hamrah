import { createRoot } from 'react-dom/client'
import '@fontsource-variable/vazirmatn'
import './ui/styles.css'
import { ScreenGate } from './ui/Privacy'
import { App } from './ui/App'

createRoot(document.getElementById('root')!).render(<ScreenGate><App /></ScreenGate>)
