import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import {fileURLToPath} from 'node:url';
import {teamReviewAssets} from './scripts/bots/team-review-assets.mjs';
import {effectPackPlugin} from './scripts/effect-pack.mjs';
export default defineConfig({
  plugins: [vue(),teamReviewAssets(),effectPackPlugin()],
  experimental: { renderBuiltUrl(file, {hostType, hostId}) {
    if (hostType === 'html' && hostId.endsWith('mode-ui/index.html')) return '/perf/' + file;
    return {relative:true};
  }},
  base: './',
  server: { proxy: { '/ws': { target: 'ws://127.0.0.1:3000', ws: true }, '/api': 'http://127.0.0.1:3000' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 900, copyPublicDir:process.env.DUSTII_REVIEW_BUILD!=='1', rolldownOptions:{input:Object.fromEntries(Object.entries({
    main:'./index.html', private:'./private.html', portal:'./scripts/maps/mode-ui/index.html', tools:'./portal-tools.html',
  }).map(([name, file]) => [name, fileURLToPath(new URL(file, import.meta.url))]))} }
});
