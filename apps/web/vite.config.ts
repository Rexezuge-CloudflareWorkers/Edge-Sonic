import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineWebViteConfig } from '@rexezuge/tooling/vite';

const apiTarget = 'http://localhost:8787';

export default defineWebViteConfig({
  plugins: [react(), tailwindcss()],
  // Dev only: the SPA is served same-origin in production, so every API path is root-relative and there is no base URL to
  // configure. `origin: true` makes the worker's origin guard see its own origin on local `/user` mutations.
  proxy: {
    '/user': { target: apiTarget, changeOrigin: true, origin: true },
    '/rest': { target: apiTarget, changeOrigin: true },
    '/health': { target: apiTarget, changeOrigin: true },
  },
  spaShell: { path: '../../apps/api/src/generated/spa-shell.ts' },
});
