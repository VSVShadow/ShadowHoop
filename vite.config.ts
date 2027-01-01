import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {viteSingleFile} from 'vite-plugin-singlefile';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      viteSingleFile({
        removeViteModuleLoader: true,
      }),
      {
        name: 'singlefile-self-contained-html',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const builtHtml = path.resolve(__dirname, 'dist/index.html');
          const standaloneHtml = path.resolve(__dirname, 'shadowhoop.html');
          if (!fs.existsSync(builtHtml)) {
            return;
          }
          const svgIcon =
            'data:image/svg+xml,' +
            encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
                '<rect width="64" height="64" rx="14" fill="#0b0f17"/>' +
                '<circle cx="32" cy="32" r="22" fill="#ea580c" stroke="#fbbf24" stroke-width="2.5"/>' +
                '<path d="M10 32h44M32 10v44M16 17c9 8 9 22 0 30M48 17c-9 8-9 22 0 30" fill="none" stroke="#1e293b" stroke-width="2.5"/>' +
              '</svg>'
            );
          let html = fs.readFileSync(builtHtml, 'utf8');
          html = html
            .replace(/\s*<link rel="manifest" href="\.?\/manifest\.json" \/>\r?\n?/g, '\n')
            .replace(
              /<link rel="icon"[^>]*href="\.?\/assets\/shadowhoop-icon\.png"[^>]*\/?>/g,
              `<link rel="icon" type="image/svg+xml" href="${svgIcon}" />`
            )
            .replace(
              /<link rel="apple-touch-icon"[^>]*href="\.?\/assets\/shadowhoop-icon\.png"[^>]*\/?>/g,
              `<link rel="apple-touch-icon" href="${svgIcon}" />`
            )
            .replace(/\s*<meta (?:property|name)="(?:og|twitter):image[^"]*" content="\.?\/assets\/shadowhoop-icon\.png"[^>]*\/>\r?\n?/g, '\n')
            .replace(/,\s*"image":\s*"\.?\/assets\/shadowhoop-icon\.png"/g, '')
            .replace(/<script type="module" crossorigin>/g, '<script type="module">')
            .replace(/<style rel="stylesheet" crossorigin>/g, '<style>');
          fs.writeFileSync(builtHtml, html, 'utf8');
          fs.copyFileSync(builtHtml, standaloneHtml);
        },
      },
    ],
    build: {
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      copyPublicDir: false,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
