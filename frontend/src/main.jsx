import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/kantumruy-pro/khmer-400.css';
import '@fontsource/kantumruy-pro/khmer-500.css';
import '@fontsource/kantumruy-pro/khmer-600.css';
import '@fontsource/kantumruy-pro/khmer-700.css';
import '@fontsource/kantumruy-pro/latin-400.css';
import '@fontsource/kantumruy-pro/latin-500.css';
import '@fontsource/kantumruy-pro/latin-600.css';
import '@fontsource/kantumruy-pro/latin-700.css';
import '@fontsource/moul/khmer-400.css';
import './styles/tokens.css';
import './styles/nstc.css';
import './styles/app.css';
import { I18nProvider } from './lib/i18n.jsx';
import { AuthProvider } from './lib/auth.jsx';
import { PublicSettingsProvider } from './lib/settings.jsx';
import { FeedbackProvider } from './components/ui.jsx';
import App from './App.jsx';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <I18nProvider>
      <PublicSettingsProvider>
        <AuthProvider>
          <FeedbackProvider>
            <App />
          </FeedbackProvider>
        </AuthProvider>
      </PublicSettingsProvider>
    </I18nProvider>
  </React.StrictMode>,
);
