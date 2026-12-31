import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const root = path.dirname(new URL(import.meta.url).pathname);

/** In `npm run dev`, serve the Netlify function at /api/game so no Netlify CLI is needed. */
function localApi(): Plugin {
  return {
    name: 'local-api',
    configureServer(server: ViteDevServer) {
      server.middlewares.use('/api/game', async (req, res) => {
        try {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const mod = await server.ssrLoadModule(path.join(root, 'netlify/functions/game.ts'));
          const request = new Request('http://local/api/game', {
            method: req.method,
            headers: req.headers as Record<string, string>,
            body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
          });
          const response: Response = await mod.default(request);
          res.statusCode = response.status;
          res.setHeader('content-type', 'application/json');
          res.end(await response.text());
        } catch (e) {
          console.error(e);
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: String(e) }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Make server-only FIREBASE_* vars from .env.local available to the local API.
  Object.assign(process.env, loadEnv(mode, root, 'FIREBASE_'));
  return {
    root: 'client',
    envDir: root,
    plugins: [react(), localApi()],
    build: { outDir: '../dist', emptyOutDir: true },
    server: { port: 5173 },
  };
});
