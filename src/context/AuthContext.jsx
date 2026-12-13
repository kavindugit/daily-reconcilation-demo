'use client';

import React, { createContext, useState, useEffect } from 'react';

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [token, setToken] = useState(null);
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [fullName, setFullName] = useState(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    try {
      setToken(localStorage.getItem('token') || null);
      setUser(localStorage.getItem('user') || null);
      setRole(localStorage.getItem('role') || null);
      setFullName(localStorage.getItem('fullName') || null);
    } catch {
      // ignore storage errors
    } finally {
      setAuthReady(true);
    }
  }, []);

  const login = (newToken, username, userRole, userFullName) => {
    setToken(newToken);
    setUser(username);
    setRole(userRole);
    setFullName(userFullName || null);
    try {
      localStorage.setItem('token', newToken);
      localStorage.setItem('user', username);
      if (userRole) localStorage.setItem('role', userRole);
      if (userFullName) localStorage.setItem('fullName', userFullName);
      else localStorage.removeItem('fullName');
    } catch {
      // ignore
    }
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    setRole(null);
    setFullName(null);
    try {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      localStorage.removeItem('role');
      localStorage.removeItem('fullName');
    } catch {
      // ignore
    }
  };

  return (
    <AuthContext.Provider value={{ token, user, role, fullName, authReady, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};
