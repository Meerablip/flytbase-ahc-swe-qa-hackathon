import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { watchBugs } from './incident/bugs';
import './styles.css';

watchBugs();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
