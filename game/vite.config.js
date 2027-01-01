import { defineConfig } from 'vite';

// `npm run dev` proxies the online-room API to a local `wrangler dev` (port 8787)
export default defineConfig({
  server: {
    proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true, changeOrigin: true } },
  },
});
