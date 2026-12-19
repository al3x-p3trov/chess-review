import { defineConfig } from 'vite';

// Relative base so the build works at https://<user>.github.io/<repo>/ and anywhere else.
export default defineConfig({
  base: './',
  server: {
    headers: {
      // Same headers the service worker adds in production -> multi-threaded engine in dev too.
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
});
