'use client';

import React, { useContext, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AuthContext } from '../context/AuthContext';
import { hasFullAccess, isAdminRole } from '../utils/permissions';
import { LogOut, ShieldAlert, User, FlaskConical } from 'lucide-react';
import DemoDrawer from './DemoDrawer';
import BrandLogoMark from './BrandLogo';

const navLinks = [{ to: '/sales-summary', label: 'Sales Summary' }];

const MainLayout = ({ children }) => {
  const { user, role, fullName, logout } = useContext(AuthContext);
  const [demoDrawerOpen, setDemoDrawerOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  const handleLogout = () => {
    logout();
    router.replace('/login');
  };

  const getDisplayName = (username) => {
    if (fullName) return fullName;
    switch (username) {
      case 'borella@demo':
        return 'Borella Branch';
      case 'maradana@demo':
        return 'Maradana Branch';
      case 'panchikawatta@demo':
      case 'panchikawaththa@demo':
        return 'Panchikawaththa Branch';
      case 'spareparts@demo':
        return 'Spare Parts Division';
      case 'accountant@demo':
        return 'Demo Accountant';
      case 'accountant_higher@demo':
        return 'Demo Accountant (Higher)';
      case 'admin@demo':
        return 'System Administrator';
      case 'superadmin@demo':
        return 'Super Administrator';
      default:
        return 'Authorized User';
    }
  };

  const isActive = (href) => pathname === href || pathname?.startsWith(`${href}/`);
  const canSeeReviewQueues = hasFullAccess(user, role);

  const linkClass = (active) =>
    `px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors duration-150 whitespace-nowrap app-focus-ring ${
      active
        ? 'bg-blue-600 text-white shadow-sm'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
    }`;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans flex flex-col">
      <header className="bg-white border-b border-slate-200/90 sticky top-0 z-50">
        {/* Demo Environment Bar */}
        <div className="bg-slate-900 text-slate-200 px-4 md:px-6 lg:px-8 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2.5 font-semibold">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-bold uppercase tracking-wider">
              <FlaskConical size={11} aria-hidden="true" />
              Demo Mode
            </span>
            <span className="text-slate-300 font-medium">
              Sales Reconciliation Showcase · Fictional demo data (temp uploads expire after 2h)
            </span>
          </div>
          <button
            type="button"
            onClick={() => setDemoDrawerOpen(true)}
            className="px-3 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white font-semibold text-[11px] transition-colors inline-flex items-center gap-1.5 app-focus-ring"
          >
            <FlaskConical size={12} aria-hidden="true" />
            Sample Slips &amp; Demo Toolkit
          </button>
        </div>

        <div className="w-full max-w-[1440px] mx-auto px-4 md:px-6 lg:px-8 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 md:gap-6">
          <div className="flex items-center justify-between w-full md:w-auto">
            {/* Brand Logo */}
            <Link href="/sales-summary" className="flex items-center gap-3 shrink-0 group">
              <BrandLogoMark size={38} />
              <div>
                <h1 className="text-sm font-extrabold text-slate-900 tracking-tight leading-none">
                  AutoLedger
                </h1>
                <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider mt-1">
                  Sales Reconciliation · Demo
                </p>
              </div>
            </Link>

            {/* User (Mobile) */}
            <div className="flex md:hidden items-center gap-2 shrink-0">
              <div
                className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600"
                title={getDisplayName(user)}
                aria-label={getDisplayName(user)}
              >
                <User size={15} aria-hidden="true" />
              </div>
              <button
                type="button"
                onClick={handleLogout}
                title="Log Out"
                aria-label="Log Out"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors border border-slate-200 app-focus-ring"
              >
                <LogOut size={15} strokeWidth={2.25} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Primary Navigation */}
          <nav
            aria-label="Primary navigation"
            className="flex items-center flex-wrap gap-1.5 w-full md:w-auto"
          >
            {navLinks.map(({ to, label }) => (
              <Link key={to} href={to} className={linkClass(isActive(to))}>
                {label}
              </Link>
            ))}

            {canSeeReviewQueues && (
              <>
                <Link href="/review-queue" className={linkClass(isActive('/review-queue'))}>
                  Handwriting Exceptions
                </Link>
                <Link href="/cancel-mismatches" className={linkClass(isActive('/cancel-mismatches'))}>
                  Cancellation Discrepancies
                </Link>
              </>
            )}

            {(isAdminRole(user, role) || role === 'superadmin' || user === 'superadmin@demo') && (
              <Link href="/accountant-activity" className={linkClass(isActive('/accountant-activity'))}>
                Accountant Activity
              </Link>
            )}

            {(role === 'superadmin' || user === 'superadmin@demo') && (
              <Link
                href="/audit-logs"
                className={`${linkClass(isActive('/audit-logs'))} inline-flex items-center gap-1.5`}
              >
                <ShieldAlert size={13} aria-hidden="true" />
                Audit Logs
              </Link>
            )}
          </nav>

          {/* User (Desktop) */}
          <div className="hidden md:flex items-center gap-3 shrink-0">
            <div className="hidden md:flex flex-col text-right">
              <span className="text-xs font-bold text-slate-900">{getDisplayName(user)}</span>
              <span className="text-[10px] text-emerald-600 font-semibold uppercase tracking-wider">
                Session Active
              </span>
            </div>
            <div className="flex items-center gap-2 border-l border-slate-200 pl-3 ml-1">
              <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200/80 flex items-center justify-center text-blue-700">
                <User size={15} aria-hidden="true" />
              </div>
              <button
                type="button"
                onClick={handleLogout}
                title="Log Out"
                aria-label="Log Out"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors border border-transparent hover:border-rose-200 app-focus-ring"
              >
                <LogOut size={15} strokeWidth={2.25} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 bg-slate-50 min-w-0">
        <div className="w-full min-w-0">{children}</div>
      </main>

      <footer className="bg-white border-t border-slate-200/90 py-4">
        <div className="flex flex-col items-center justify-center gap-1.5 text-[10px] text-slate-400 font-semibold uppercase tracking-widest">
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
      </footer>

      <DemoDrawer isOpen={demoDrawerOpen} onClose={() => setDemoDrawerOpen(false)} />
    </div>
  );
};

export default MainLayout;
