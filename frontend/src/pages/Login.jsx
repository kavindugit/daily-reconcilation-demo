import React, { useState, useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { AuthContext } from '../context/AuthContext';
import { Lock, User, ArrowRight, AlertCircle, Eye, EyeOff } from 'lucide-react';

const Login = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const { login } = useContext(AuthContext);
  const navigate = useNavigate();

  const handleLogin = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    try {
      const formData = new URLSearchParams();
      formData.append('username', username);
      formData.append('password', password);

      const response = await axios.post('/api/auth/login', formData, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      });

      login(response.data.access_token, response.data.username, response.data.role, response.data.full_name);
      navigate('/');
    } catch (err) {
      setError(err.response?.data?.detail || 'An error occurred during login');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 flex items-center justify-center p-4">
      {/* Top Brand Stripe */}
      <div className="fixed top-0 left-0 w-full h-1 bg-[#ee1c24] z-50" />

      <div className="w-full max-w-md relative z-10">
        <div className="bg-white p-8 rounded-xl shadow-sm border border-neutral-200">
          <div className="flex flex-col items-center justify-center mb-7">
            <div className="w-12 h-12 bg-[#ee1c24] rounded-lg flex items-center justify-center p-2 mb-3.5">
              <svg viewBox="0 0 100 100" className="w-full h-full" aria-hidden="true">
                <circle cx="50" cy="50" r="38" fill="none" stroke="white" strokeWidth="4" />
                <text
                  x="50"
                  y="59"
                  fontFamily="sans-serif"
                  fontSize="26"
                  fontWeight="900"
                  fontStyle="italic"
                  fill="white"
                  textAnchor="middle"
                  style={{ letterSpacing: '-1px' }}
                >
                  KTH
                </text>
              </svg>
            </div>
            <h1 className="text-xl font-black text-neutral-900 tracking-tight leading-none uppercase mb-1">
              Kandy Tyre House
            </h1>
            <p className="text-[10px] text-neutral-500 font-bold uppercase tracking-widest">
              Enterprise ERP Portal
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="bg-red-50 border border-red-200 text-red-800 p-3 rounded-lg flex items-center gap-2.5 text-xs font-bold"
              >
                <AlertCircle size={16} className="shrink-0 text-[#ee1c24]" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-3.5">
              <div>
                <label
                  htmlFor="login-username"
                  className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wide mb-1.5"
                >
                  Username
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-neutral-400">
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
                    className="w-full pl-9 pr-3.5 py-2.5 bg-neutral-50 border border-neutral-300 rounded-lg text-sm font-medium text-neutral-900 placeholder-neutral-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] transition-colors"
                    placeholder="Enter your username"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wide mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-neutral-400">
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
                    className="w-full pl-9 pr-10 py-2.5 bg-neutral-50 border border-neutral-300 rounded-lg text-sm font-medium text-neutral-900 placeholder-neutral-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] transition-colors"
                    placeholder="Enter your password"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-neutral-500 hover:text-neutral-800 kth-focus-ring rounded-r-lg"
                  >
                    {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-[#ee1c24] hover:bg-[#d0141b] text-white font-bold py-3 px-4 rounded-lg transition-colors flex items-center justify-center gap-2 group disabled:opacity-60 disabled:cursor-not-allowed mt-2 kth-focus-ring"
            >
              {isLoading ? (
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  Secure Login
                  <ArrowRight size={16} aria-hidden="true" className="group-hover:translate-x-0.5 transition-transform" />
                </>
              )}
            </button>
          </form>
        </div>

        <div className="flex flex-col items-center justify-center gap-1.5 text-[10px] text-neutral-400 font-bold uppercase tracking-widest mt-6">
          <span>&copy; {new Date().getFullYear()} Kandy Tyre House. All Rights Reserved.</span>
          <div className="flex items-center gap-1.5">
            <span>Powered by</span>
            <img src="/sltmobitel_logo.svg" alt="SLTMobitel" className="h-4 w-auto object-contain opacity-70 hover:opacity-100 transition-opacity" />
          </div>
        </div>
      </div>
    </div>
  );
};

export default Login;
