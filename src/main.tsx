import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { installCheerUnlock } from './lib/cheer';
import { registerServiceWorker } from './lib/notify';
import { EngineProvider } from './state/engine';
import { ProductProvider } from './state/product';
import { StoreProvider } from './state/store';
import './styles.css';

// GitHub Pages serves route folders (/picks/) with a trailing slash. The tab shell compares exact paths, so drop it before the router starts.
if (window.location.pathname.length > 1 && window.location.pathname.endsWith('/')) {
  window.history.replaceState(null, '', window.location.pathname.replace(/\/+$/, '') + window.location.search + window.location.hash);
}

registerServiceWorker();
installCheerUnlock();

const root = document.getElementById('root');
if (!root) throw new Error('Missing root element');

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <StoreProvider>
        <EngineProvider>
          <ProductProvider>
            <App />
          </ProductProvider>
        </EngineProvider>
      </StoreProvider>
    </BrowserRouter>
  </StrictMode>,
);
