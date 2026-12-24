import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './styles.css';
import App from './App';

// A Home Screen app resumes without reloading, so it checks for a new version each time it comes back.
// When one is ready, the page reloads into it.
registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) {
    if (!reg) return;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  },
});

createRoot(document.getElementById('root')!).render(<App />);
