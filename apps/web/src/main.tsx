import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { configureClassMerge } from '@rexezuge/web';
import { twMerge } from 'tailwind-merge';
import { SpaApp } from './SpaApp';
import { spaI18n } from './i18n';
import './globals.css';

// Full tailwind-merge semantics for the kit's class helpers, registered once at startup.
configureClassMerge(twMerge);

const container = document.querySelector('#root');
if (!container) throw new Error('#root is missing from index.html');

// The initial language's bundle is in before the first paint, so no frame renders empty labels.
await spaI18n.ready;

createRoot(container).render(
  <StrictMode>
    <BrowserRouter>
      <SpaApp />
    </BrowserRouter>
  </StrictMode>,
);
