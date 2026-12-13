import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import {BrowserRouter} from 'react-router-dom';

// Global Fetch Interceptor to inject Authorization headers safely
const originalFetch = window.fetch;
window.fetch = async (url, options = {}) => {
  const token = localStorage.getItem('token');
  
  if (token && typeof url === 'string' && (url.includes('/api/') || url.includes('/v2/'))) {
    // Clone options to avoid mutating the original object
    const newOptions = { ...options };
    
    // Safely handle both plain objects and Headers API instances
    if (newOptions.headers instanceof Headers) {
      newOptions.headers = new Headers(newOptions.headers);
      newOptions.headers.set('Authorization', `Bearer ${token}`);
    } else {
      newOptions.headers = {
        ...newOptions.headers,
        Authorization: `Bearer ${token}`
      };
    }
    
    return originalFetch(url, newOptions);
  }
  
  return originalFetch(url, options);
};

const root = createRoot(document.getElementById('root')).render(
  <BrowserRouter>
        <App />
  </BrowserRouter>
);