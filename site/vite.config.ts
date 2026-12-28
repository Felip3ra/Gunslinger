import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': at('./src') } },
  build: isSsrBuild ? { copyPublicDir: false } : { rollupOptions: { input: { index: at('./index.html'), manual: at('./manual.html') } } },
}));
