import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { connectLive, syncClock } from './lib/live.ts';
import '@fontsource-variable/inter/opsz.css';
import './styles.css';

void syncClock();
connectLive();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
