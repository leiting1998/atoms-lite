export const PROFILE = {
    id: 'react-vite-js-v1',
    dependencies: { react: '19.2.0', 'react-dom': '19.2.0' },
    devDependencies: { vite: '7.3.8' },
    scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
    previewHtml: '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div></body></html>'
} as const;
export const scaffold: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'generated-app', version: '1.0.0', private: true, type: 'module', scripts: PROFILE.scripts, dependencies: PROFILE.dependencies, devDependencies: PROFILE.devDependencies }, null, 2),
    'index.html': PROFILE.previewHtml.replace('</body>', '<script type="module" src="/src/main.jsx"></script></body>'),
    'src/main.jsx': `import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App.jsx';\nimport './styles.css';\ncreateRoot(document.getElementById('root')).render(<App />);\n`,
    'vite.config.js': `import { defineConfig } from 'vite';\nexport default defineConfig({ esbuild: { jsx: 'transform' } });\n`
};
