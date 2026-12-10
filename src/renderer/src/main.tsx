import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './app.css'
import { flushDebounced } from './lib/debounce'

document.documentElement.dataset.platform = navigator.platform.toLowerCase().includes('mac') ? 'mac' : 'other'

window.api.onSaveBeforeClose(flushDebounced)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
