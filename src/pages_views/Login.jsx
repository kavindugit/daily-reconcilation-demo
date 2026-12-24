'use client';

import React, { useState, useContext, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import { AuthContext } from '../context/AuthContext';
import BrandLogoMark from '../components/BrandLogo';
import { Field, Problem } from '../components/ui';

const START_ROLES = [
  {
    key: 'branch',
    username: 'harbour@demo',
    title: 'Start as a branch',
    text: "Enter the Harbour branch's sales for one day and upload its bank slips.",
  },
  {
    key: 'accountant',
    username: 'accountant@demo',
    title: 'Start as the accountant',
    text: 'See which branch is short, open the slips and settle the difference.',
  },
  {
    key: 'owner',
    username: 'admin@demo',
    title: 'Start as the owner',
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
    <div className="flex min-h-screen flex-col">
      <header className="wrap flex items-center gap-3 pt-6 md:pt-8">
        <BrandLogoMark className={`h-[1.625rem] w-[1.775rem] text-cobalt ${isLoading ? 'mark-working' : ''}`} />
        <p className="text-xl font-semibold">AutoLedger</p>
      </header>

      <main className="wrap flex-1 pb-12 pt-12 md:pt-20">
        <h1 className="t-1 max-w-[10em]">Who do you want to be?</h1>
        <p className="mt-5 max-w-[38rem] text-lg md:mt-7 md:text-xl">
          Pick one and the demo opens straight away. Every branch, sale, slip and account number here is made up, so
          you can click anything.
        </p>

        <Problem className="mt-6">{error}</Problem>

        <ul className="mt-8 grid gap-1.5 min-[752px]:grid-cols-3 md:mt-12">
          {START_ROLES.map((role, index) => (
            <li key={role.key}>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => startAs(role.username)}
                className={`group block h-full w-full p-6 text-left transition-colors [--cut:1.5rem] focus-visible:outline-offset-[-10px] sm:p-7 md:p-9 ${
                  ['cut-r', '', 'cut-l'][index]
                } ${
                  startingAs === role.username
                    ? 'bg-cobalt text-white'
                    : 'bg-wash enabled:hover:bg-cobalt enabled:hover:text-white enabled:focus-visible:outline-cobalt enabled:hover:focus-visible:outline-white'
                }`}
              >
                <span className="t-3 block underline decoration-2 underline-offset-[0.2em]">
                  {startingAs === role.username ? 'Opening the demo' : role.title}
                </span>
                <span
                  className={`mt-2 block ${
                    startingAs === role.username ? 'text-white' : 'text-soft group-enabled:group-hover:text-white'
                  }`}
                >
                  {role.text}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <p className="mt-4 text-soft" aria-live="polite">
          {isLoading
            ? 'Opening the demo. The first visit of the day can take up to half a minute.'
            : 'Start as the accountant if you only have a minute.'}
        </p>

        <details className="group mt-10 border-y md:mt-14">
          <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-6 py-4 text-lg font-semibold leading-snug hover:text-cobalt">
            Other roles and username sign-in
            <svg viewBox="0 0 20 20" aria-hidden="true" className="h-5 w-5 shrink-0 text-cobalt">
              <path
                d="M2 10H18M10 2V18"
                stroke="currentColor"
                strokeWidth="2.5"
                className="origin-center transition-transform duration-200 group-open:rotate-45"
              />
            </svg>
          </summary>

          <div className="grid gap-x-16 gap-y-10 pb-10 pt-2 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <div className="grid content-start gap-7">
              {Object.entries(groupedAccounts).map(([group, accounts]) => (
                <section key={group}>
                  <h2 className="border-b-2 border-ink pb-2 font-semibold">{group}</h2>
                  <ul>
                    {accounts.map((account) => (
                      <li key={account.username} className="grid gap-x-8 border-b py-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() => startAs(account.username)}
                          className="link justify-self-start text-left max-sm:min-h-9"
                        >
                          {account.full_name}
                        </button>
                        <p className="text-soft">{account.description}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            <form onSubmit={handleLogin} className="grid content-start gap-4">
              <p>
                Every demo user has the password{' '}
                <strong className="font-semibold">{demoInfo?.password || 'Demo@2026'}</strong>
              </p>
              <Field label="Username" htmlFor="login-username">
                <input
                  id="login-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  className="field"
                  placeholder="For example harbour@demo"
                />
              </Field>
              <Field label="Password" htmlFor="login-password">
                <div className="flex gap-1.5">
                  <input
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="field"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword(!showPassword)}
                    className="btn btn-pale cut-l w-[5.5rem] shrink-0 px-0"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </Field>
              <button type="submit" disabled={isLoading} className="btn btn-solid sm:justify-self-start">
                {isLoading ? 'Opening' : 'Sign in to the demo'}
              </button>
            </form>
          </div>
        </details>
      </main>

      <footer className="border-t">
        <p className="wrap py-5 text-sm text-soft">
          Uploaded files are deleted after {demoInfo?.temp_file_ttl_hours || 2} hours. Please do not upload real bank
          slips.
        </p>
      </footer>
    </div>
  );
};

export default Login;
