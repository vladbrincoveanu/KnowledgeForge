/// <reference types="vitest" />
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import path from 'path'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import LandingPage from './src/@components/landing/LandingPage/LandingPage'

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const proxyTarget =
    env.VITE_API_PROXY_TARGET ||
    (env.VITE_API_URL && env.VITE_API_URL.startsWith('http')
      ? env.VITE_API_URL
      : '') ||
    'http://127.0.0.1:8000';

  return {
    plugins: [
      react(),
      {
        name: 'prerender-home',
        apply: 'build',
        transformIndexHtml(html) {
          if (mode === 'workspace') {
            return html.replace(/<script>[^]*?<\/script>/g, '')
              .replace(/<link rel="canonical"[^>]+>/, '<meta name="robots" content="noindex,nofollow">')
              .replace(/<title>.*?<\/title>/, '<title>Workspace · KnowledgeForge</title>')
              // Only Vercel serves this script, so other builds leave it out.
              .replace('</head>', process.env.VERCEL ? '<script defer src="/_vercel/insights/script.js"></script></head>' : '</head>');
          }
          const markup = renderToString(createElement(LandingPage));
          return html.replace('<div id="root"></div>', () => `<div id="root">${markup}</div>`);
        },
      },
      nodePolyfills({
        exclude: ["fs"],
        // Whether to polyfill `global`
        globals: {
          Buffer: true,
          global: true,
          process: true,
        },
        // Whether to polyfill specific globals
        protocolImports: true,
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 3000,
      proxy: {
        '/ws': { target: proxyTarget, changeOrigin: true, ws: true },
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
          secure: false,
          ws: true,
        },
      },
    },
    worker: { format: 'es' },
    build: {
      outDir: 'dist',
      sourcemap: mode !== 'workspace',
    },
    define: {
      global: 'globalThis',
      // Don't override VITE_API_URL - let it use the environment variable or default
      'import.meta.env.VITE_API_KEY': JSON.stringify('test-api-key-12345'),
    },
    test: {
      globals: true,
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
      exclude: ['e2e/**', 'node_modules/**'],
    },
  };
});
