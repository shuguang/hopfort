import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from '@/app/App';
import '@/index.css';
import {
  AppErrorBoundary,
  tryAutoReloadForNewBuild,
} from '@/shared/components/AppErrorBoundary';

// Vite 官方标准分包失效恢复钩子：系统发版更新后旧标签页按需加载新路由时自动刷新拉取最新资源
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  tryAutoReloadForNewBuild();
});

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found');
}

createRoot(rootElement).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);

