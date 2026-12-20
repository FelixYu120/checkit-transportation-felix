import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

// The embedded session check must never mount login, callbacks or portal routes.
if (window.location.pathname.replace(/\/+$/, '') === '/auth/landing-session') {
  Promise.all([
    import('./lib/landingSessionBridge.js'),
    import('./components/helper/SupabaseClients.jsx'),
  ]).then(([{ startLandingSessionBridge, landingOrigins }, { default: client }]) => {
    const dispose = startLandingSessionBridge(client, {
      origins: landingOrigins(import.meta.env.VITE_LANDING_SITE_URL, import.meta.env.DEV),
    });
    if (import.meta.hot) import.meta.hot.dispose(dispose);
  });
} else {
  import('./App.jsx').then(module => {
    const App = module.default;
    createRoot(document.getElementById('root')).render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  });
}
