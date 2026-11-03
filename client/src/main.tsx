import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { PairPage } from './components/PairPage';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {location.pathname === '/pair' ? <PairPage /> : <App />}
  </React.StrictMode>,
);
