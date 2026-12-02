import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { live } from './engine/live'
import { useScene } from './engine/scene'
import { useSettings } from './engine/settings'
import { studio } from './engine/studio'
import './index.css'

// Handle for automated end-to-end tests and console debugging (dev server only).
if (import.meta.env.DEV) Object.assign(window, { __rs: { studio, live, useScene, useSettings } })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
