import React, { createContext, useState, useEffect } from 'react';

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [token, setToken] = useState(localStorage.getItem('token') || null);
  const [user, setUser] = useState(localStorage.getItem('user') || null);
  const [role, setRole] = useState(localStorage.getItem('role') || null);
  const [fullName, setFullName] = useState(localStorage.getItem('fullName') || null);

  const login = (newToken, username, userRole, userFullName) => {
    setToken(newToken);
    setUser(username);
    setRole(userRole);
    setFullName(userFullName || null);
    localStorage.setItem('token', newToken);
    localStorage.setItem('user', username);
    if (userRole) {
      localStorage.setItem('role', userRole);
    }
    if (userFullName) {
      localStorage.setItem('fullName', userFullName);
    } else {
      localStorage.removeItem('fullName');
    }
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    setRole(null);
    setFullName(null);
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('role');
    localStorage.removeItem('fullName');
  };

  return (
    <AuthContext.Provider value={{ token, user, role, fullName, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};
