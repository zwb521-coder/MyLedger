import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider } from './app/AuthProvider';
import { SessionGate } from './app/SessionGate';
import './styles/tokens.css';
import './styles/global.css';
import './styles/accounts.css';
import './styles/transactions.css';
import './styles/history.css';
import './styles/analytics.css';
import './styles/data.css';
import './styles/cloud.css';
import './styles/pwa.css';
import { PwaProvider } from './pwa/PwaProvider';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PwaProvider>
      <AuthProvider>
        <SessionGate />
      </AuthProvider>
    </PwaProvider>
  </StrictMode>,
);
