import { createApp } from 'vue';
import App from './App.vue';
import './design/index.css';
import { router } from './router/index.ts';
import { ensureConverter } from './lib/script.ts';

/**
 * 啟動。若使用者上次選的是簡體，先把字典抓下來再掛載，
 * 免得首屏先閃一大段繁體（字典是動態載入的，見 lib/script.ts）。
 */
async function bootstrap(): Promise<void> {
  if (document.documentElement.dataset['script'] === 's') {
    await ensureConverter();
  }
  createApp(App).use(router).mount('#app');
}

void bootstrap();
