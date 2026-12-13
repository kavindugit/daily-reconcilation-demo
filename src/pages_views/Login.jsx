'use client';

import React, { useState, useContext, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import { AuthContext } from '../context/AuthContext';
import { Lock, User, ArrowRight, AlertCircle, Eye, EyeOff, FlaskConical } from 'lucide-react';
import BrandLogoMark from '../components/BrandLogo';

const Login = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [demoInfo, setDemoInfo] = useState(null);
  const { login } = useContext(AuthContext);
  const router = useRouter();

  useEffect(() => {
    fetch('/api/demo/info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.demo_mode) setDemoInfo(data);
      })
      .catch(() => {});
  }, []);

  const performLogin = async (u, p) => {
    setIsLoading(true);
    setError('');
    try {
      const formData = new URLSearchParams();
      formData.append('username', u);
      formData.append('password', p);

      const response = await axios.post('/api/auth/login', formData, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });

      login(response.data.access_token, response.data.username, response.data.role, response.data.full_name);
      router.push('/sales-summary');
    } catch (err) {
      setError(err.response?.data?.detail || 'An error occurred during login');
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    await performLogin(username, password);
  };

  const handleSelectDemoAccount = (acc) => {
    const pw = demoInfo?.password || 'Demo@2026';
    setUsername(acc.username);
    setPassword(pw);
    setError('');
  };

  const groupedAccounts = (demoInfo?.accounts || []).reduce((acc, item) => {
    const g = item.group || 'Accounts';
    if (!acc[g]) acc[g] = [];
    acc[g].push(item);
    return acc;
  }, {});

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 py-8">
      <div className="fixed top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-900 via-blue-600 to-emerald-500 z-50" />

      <div className={`w-full ${demoInfo ? 'max-w-5xl' : 'max-w-md'} relative z-10`}>
        <div className={`grid grid-cols-1 ${demoInfo ? 'lg:grid-cols-12 gap-6 items-stretch' : ''}`}>
          {/* Login Card */}
          <div
            className={`${
              demoInfo ? 'lg:col-span-5' : ''
            } bg-white p-8 rounded-2xl shadow-sm border border-slate-200/90 flex flex-col justify-center`}
          >
            <div className="flex flex-col items-center justify-center mb-7">
              <div className="mb-3.5 shadow-sm rounded-2xl">
                <BrandLogoMark size={52} />
              </div>
              <h1 className="text-xl font-extrabold text-slate-900 tracking-tight leading-none mb-1.5">
                AutoLedger
              </h1>
              <div className="flex items-center gap-2">
                <p className="text-[11px] text-slate-500 font-semibold uppercase tracking-wider">
                  Daily Sales Reconciliation
                </p>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-bold uppercase tracking-wider">
                  <FlaskConical size={10} aria-hidden="true" />
                  Demo
                </span>
              </div>
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              {error && (
                <div
                  role="alert"
                  className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-lg flex items-center gap-2.5 text-xs font-semibold"
                >
                  <AlertCircle size={16} className="shrink-0 text-rose-600" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-3.5">
                <div>
                  <label
                    htmlFor="login-username"
                    className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wide mb-1.5"
                  >
                    Username
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <User size={16} aria-hidden="true" />
                    </div>
                    <input
                      id="login-username"
                      name="username"
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                      className="w-full pl-9 pr-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm font-medium text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors"
                      placeholder="e.g. borella@demo"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wide mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <Lock size={16} aria-hidden="true" />
                    </div>
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      className="w-full pl-9 pr-10 py-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm font-medium text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors"
                      placeholder="Enter your password"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-800 app-focus-ring rounded-r-lg"
                    >
                      {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 px-4 rounded-lg transition-colors flex items-center justify-center gap-2 group disabled:opacity-60 disabled:cursor-not-allowed mt-2 app-focus-ring shadow-sm"
              >
                {isLoading ? (
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    Sign In to Demo
                    <ArrowRight
                      size={16}
                      aria-hidden="true"
                      className="group-hover:translate-x-0.5 transition-transform"
                    />
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Demo Accounts Quick-Fill Panel */}
          {demoInfo && (
            <div className="lg:col-span-7 bg-white p-6 rounded-2xl shadow-sm border border-slate-200/90 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-200">
                  <div>
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
                      <FlaskConical size={14} className="text-blue-600" aria-hidden="true" />
                      Quick Demo Accounts
                    </h2>
                    <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                      Click any role to auto-fill credentials (password:{' '}
                      <code className="font-mono font-bold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">
                        {demoInfo.password}
                      </code>
                      )
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  {Object.entries(groupedAccounts).map(([group, accounts]) => (
                    <div key={group}>
                      <h3 className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-2">
                        {group}
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {accounts.map((acc) => {
                          const selected = username === acc.username;
                          return (
                            <button
                              key={acc.username}
                              type="button"
                              onClick={() => handleSelectDemoAccount(acc)}
                              className={`text-left p-3 rounded-xl border transition-all app-focus-ring ${
                                selected
                                  ? 'border-blue-600 bg-blue-50/50 ring-1 ring-blue-600/20'
                                  : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50/80'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="text-xs font-bold text-slate-900 truncate">
                                  {acc.full_name}
                                </span>
                                <span className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                                  {acc.role.replace('_', ' ')}
                                </span>
                              </div>
                              <div className="text-[11px] font-mono font-semibold text-blue-600 mt-0.5">
                                {acc.username}
                              </div>
                              <p className="text-[11px] text-slate-500 leading-snug mt-1 line-clamp-2">
                                {acc.description}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500 font-medium">
                Isolated demo sandbox with synthetic sales data, fictional bank accounts, live OCR slip verification, and 2-hour temporary upload storage.
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col items-center justify-center gap-1.5 text-[10px] text-slate-400 font-semibold uppercase tracking-widest mt-6">
          <span>&copy; {new Date().getFullYear()} AutoLedger Demo. All Rights Reserved.</span>
          <div className="flex items-center gap-1.5">
            <span>Powered by</span>
            <img
              src="/sltmobitel_logo.svg"
              alt="SLTMobitel"
              className="h-4 w-auto object-contain opacity-70 hover:opacity-100 transition-opacity"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default Login;
