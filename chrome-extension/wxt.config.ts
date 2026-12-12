import { defineConfig } from 'wxt';
import preact from '@preact/preset-vite';

export default defineConfig({
  srcDir: 'src',
  outDir: 'dist',
  vite: () => ({
    plugins: [preact()],
  }),
  manifest: {
    name: 'Transcribe 2.0',
    description: 'Real-time tab audio transcription and bilingual translation powered by Transcribe 2.0 (MLX on Apple Silicon).',
    version: '0.1.0',
    permissions: ['tabCapture', 'offscreen', 'storage', 'activeTab', 'tabs', 'scripting', 'sidePanel'],
    side_panel: {
      default_path: 'sidepanel.html',
    },
    host_permissions: [
      'http://127.0.0.1/*',
      'http://localhost/*',
      'ws://127.0.0.1/*',
      'ws://localhost/*',
      'http://*/*',
      'ws://*/*',
    ],
    web_accessible_resources: [
      {
        resources: ['pcm-worklet.js'],
        matches: ['<all_urls>'],
      },
    ],
    action: {
      default_title: 'Transcribe 2.0',
    },
  },
});
