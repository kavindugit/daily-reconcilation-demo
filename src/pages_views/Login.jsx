'use client';

import React, { useState, useContext, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import { AuthContext } from '../context/AuthContext';
import {
  AlertCircle,
  ArrowRight,
  Calculator,
  ChevronDown,
  Eye,
  EyeOff,
  Lock,
  Store,
  User,
  UserCheck,
} from 'lucide-react';
import BrandLogoMark from '../components/BrandLogo';

const START_ROLES = [
  {
    key: 'branch',
    username: 'harbour@demo',
    icon: Store,
    title: 'Branch',
    text: "Enter the Harbour branch's sales for one day and upload its bank slips.",
  },
  {
    key: 'accountant',
    username: 'accountant@demo',
    icon: Calculator,
    title: 'Accountant',
    text: 'See which branch is short, open the slips and settle the difference.',
  },
  {
    key: 'owner',
    username: 'admin@demo',
    icon: UserCheck,
    title: 'Owner',
    text: 'Look across all branches and see what the accountant has done.',
  },
];

const Login = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [demoInfo, setDemoInfo] = useState(null);
  const [startingAs, setStartingAs] = useState(null);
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
    setStartingAs(u);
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
      setError(err.response?.data?.detail || 'The demo did not open. Please try again in a moment.');
      setIsLoading(false);
      setStartingAs(null);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    await performLogin(username, password);
  };

  const startAs = (accountName) => performLogin(accountName, demoInfo?.password || 'Demo@2026');

  // A link such as /login?as=accountant opens the demo without another click
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('as');
    const match = START_ROLES.find((r) => r.key === wanted);
    if (match) startAs(match.username);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groupedAccounts = (demoInfo?.accounts || []).reduce((acc, item) => {
    const g = item.group || 'Accounts';
    if (!acc[g]) acc[g] = [];
    acc[g].push(item);
    return acc;
  }, {});

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 py-8">
      <div className="fixed top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-900 via-blue-600 to-emerald-500 z-50" />

      <main className="w-full max-w-4xl relative z-10">
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200/90 p-6 sm:p-9">
          <div className="flex items-center gap-3">
            <BrandLogoMark size={44} />
            <div>
              <p className="text-lg font-extrabold text-slate-900 tracking-tight leading-none">AutoLedger</p>
              <p className="text-xs text-slate-500 font-medium mt-1">Daily branch sales checks, live demo</p>
            </div>
          </div>

          <h1 className="mt-7 text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            Who do you want to be?
          </h1>
          <p className="mt-2 text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl">
            Pick one and the demo opens straight away. Every branch, sale, slip and account number here is made
            up, so you can click anything.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-5 bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-lg flex items-center gap-2.5 text-sm font-semibold"
            >
              <AlertCircle size={16} className="shrink-0 text-rose-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {START_ROLES.map((r) => {
              const starting = startingAs === r.username;
              return (
                <button
                  key={r.key}
                  type="button"
                  disabled={isLoading}
                  onClick={() => startAs(r.username)}
                  className="group text-left flex flex-col p-5 rounded-xl border border-slate-300 bg-white hover:border-blue-600 hover:bg-blue-50/50 transition-colors app-focus-ring disabled:cursor-wait disabled:opacity-70"
                >
                  <span className="w-10 h-10 rounded-lg bg-blue-600 text-white flex items-center justify-center">
                    <r.icon size={20} aria-hidden="true" />
                  </span>
                  <span className="mt-3.5 text-lg font-bold text-slate-900">{r.title}</span>
                  <span className="mt-1 text-sm text-slate-600 leading-relaxed flex-1">{r.text}</span>
                  <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-blue-700">
                    {starting ? 'Opening…' : `Start as ${r.title.toLowerCase()}`}
                    {starting ? (
                      <span className="w-3.5 h-3.5 border-2 border-blue-200 border-t-blue-700 rounded-full animate-spin" />
                    ) : (
                      <ArrowRight size={15} aria-hidden="true" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="mt-4 text-xs text-slate-500" aria-live="polite">
            {isLoading
              ? 'Opening the demo. The first visit of the day can take up to half a minute.'
              : 'Start with Accountant if you only have a minute.'}
          </p>

          <details className="group mt-7 border-t border-slate-200 pt-5">
            <summary className="cursor-pointer list-none inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-slate-900 app-focus-ring rounded [&::-webkit-details-marker]:hidden">
              Other roles and username sign-in
              <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>

            <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-7">
              <div className="lg:col-span-7 space-y-4">
                {Object.entries(groupedAccounts).map(([group, accounts]) => (
                  <div key={group}>
                    <h2 className="text-xs font-bold text-slate-500 mb-2">{group}</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {accounts.map((acc) => (
                        <button
                          key={acc.username}
                          type="button"
                          disabled={isLoading}
                          onClick={() => startAs(acc.username)}
                          className="text-left p-3 rounded-xl border border-slate-200 hover:border-blue-600 hover:bg-blue-50/50 transition-colors app-focus-ring disabled:opacity-70"
                        >
                          <span className="block text-sm font-bold text-slate-900">{acc.full_name}</span>
                          <span className="block text-xs text-slate-600 leading-snug mt-1">{acc.description}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="lg:col-span-5">
                <p className="text-xs text-slate-600 mb-4">
                  Every demo user has the password{' '}
                  <code className="font-mono font-bold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">
                    {demoInfo?.password || 'Demo@2026'}
                  </code>
                </p>
                <form onSubmit={handleLogin} className="space-y-4">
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
                          placeholder="e.g. harbour@demo"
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
            </div>
          </details>
        </div>

        <p className="text-center text-xs text-slate-500 mt-5">
          Uploaded files are deleted after {demoInfo?.temp_file_ttl_hours || 2} hours. Please do not upload real
          bank slips.
        </p>
      </main>
    </div>
  );
};

export default Login;
