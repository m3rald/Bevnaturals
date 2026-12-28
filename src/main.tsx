import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (typeof Object.hasOwn !== 'function') {
  Object.hasOwn = (obj: object, prop: PropertyKey) =>
    Object.prototype.hasOwnProperty.call(obj, prop);
}

const PRELOAD_RELOAD_KEY = 'bev_naturals_preload_reload_at';
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || 0);
    const now = Date.now();
    if (now - last > 30_000) {
      sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(now));
      event.preventDefault();
      window.location.reload();
    }
  } catch {
    // ignore storage errors and avoid reload loops
  }
});

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<App />);
}
