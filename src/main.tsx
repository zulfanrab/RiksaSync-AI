import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { UserProvider } from './context/UserContext';
import ErrorBoundary from './components/ErrorBoundary';
import { recoverFromStaleChunkOnce } from './lib/lazyWithRetry';

// Tangkap resmi Vite preload error saat hash file berubah pasca-deploy -> auto-reload mulus tanpa layar error
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    recoverFromStaleChunkOnce('vite:preloadError');
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallbackTitle="Aplikasi Mengalami Kesalahan Tampilan">
      <UserProvider>
        <App />
      </UserProvider>
    </ErrorBoundary>
  </StrictMode>,
);

