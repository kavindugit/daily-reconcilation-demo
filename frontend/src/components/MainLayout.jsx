import React, { useContext, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import { hasFullAccess, isAdminRole } from '../utils/permissions';
import { LogOut, ShieldAlert, User, FlaskConical } from 'lucide-react';
import DemoDrawer from './DemoDrawer';

const navLinks = [
    { to: '/sales-summary',        label: 'Sales Summary' },
];

const MainLayout = ({ children }) => {
    const { user, role, fullName, logout } = useContext(AuthContext);
    const [demoDrawerOpen, setDemoDrawerOpen] = useState(false);

    const getDisplayName = (username) => {
        if (fullName) return fullName;
        switch(username) {
            case 'borella@kth':       return 'Borella Branch';
            case 'maradana@kth':      return 'Maradana Branch';
            case 'panchikawatta@kth':
            case 'panchikawaththa@kth': return 'Panchikawaththa Branch';
            case 'spareparts@kth':    return 'Spare Parts Division';
            case 'accountant@kth':    return 'Accountant';
            case 'accountant_higher@kth': return 'Accountant (Higher)';
            case 'admin@kth':         return 'System Administrator';
            case 'superadmin@kth':    return 'Super Administrator';
            default:                  return 'Authorized User';
        }
    };

    // Users who see the Handwriting & Cancellation Exceptions buttons in the navbar
    const canSeeReviewQueues = hasFullAccess(user, role);

    return (
        <div className="min-h-screen bg-neutral-50 text-neutral-900 font-sans flex flex-col">
            {/* Top Header Branding */}
            <header className="bg-white border-b border-neutral-200 sticky top-0 z-50">
                <div className="bg-[#ee1c24] h-1"></div> {/* Brand Stripe */}
                {/* Demo Environment Bar */}
                <div className="bg-neutral-900 text-neutral-200 px-4 md:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 font-bold">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#ee1c24] text-white text-[10px] font-black uppercase tracking-wider">
                            <FlaskConical size={11} aria-hidden="true" />
                            Demo Mode
                        </span>
                        <span className="text-neutral-300 font-medium">
                            Sales Summary Showcase · Fictional demo data (isolated from live ERP)
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setDemoDrawerOpen(true)}
                        className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-bold text-[11px] transition-colors inline-flex items-center gap-1.5"
                    >
                        <FlaskConical size={12} aria-hidden="true" />
                        Sample Slips &amp; Demo Toolkit
                    </button>
                </div>
                <div className="w-full px-4 md:px-6 py-2 md:py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-6">
                    <div className="flex items-center justify-between w-full md:w-auto">
                        {/* Logo */}
                        <div className="flex items-center gap-3 shrink-0">
                            <div className="w-10 h-10 bg-[#ee1c24] rounded-lg flex items-center justify-center p-1.5">
                                <svg viewBox="0 0 100 100" className="w-full h-full" aria-hidden="true">
                                    <circle cx="50" cy="50" r="38" fill="none" stroke="white" strokeWidth="3" />
                                    <text x="50" y="59" fontFamily="sans-serif" fontSize="24" fontWeight="900" fontStyle="italic" fill="white" textAnchor="middle" style={{ letterSpacing: '-1px' }}>KTH</text>
                                </svg>
                            </div>
                            <div>
                                <h1 className="text-sm font-black text-neutral-900 tracking-tight leading-none uppercase">Kandy Tyre House</h1>
                                <p className="text-[9px] text-neutral-500 font-bold uppercase tracking-widest mt-0.5">Sales Summary · Demo</p>
                            </div>
                        </div>
                        {/* User (Mobile view only - integrated in logo row) */}
                        <div className="flex md:hidden items-center gap-2 shrink-0">
                            <div
                                className="w-8 h-8 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center text-neutral-600"
                                title={getDisplayName(user)}
                                aria-label={getDisplayName(user)}
                            >
                                <User size={15} aria-hidden="true" />
                            </div>
                            <button
                                type="button"
                                onClick={logout}
                                title="Log Out"
                                aria-label="Log Out"
                                className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-500 hover:text-[#ee1c24] hover:bg-red-50 transition-colors border border-neutral-200 kth-focus-ring"
                            >
                                <LogOut size={15} strokeWidth={2.25} aria-hidden="true" />
                            </button>
                        </div>
                    </div>

                    {/* Nav links */}
                    <nav aria-label="Primary navigation" className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0 scrollbar-hide">
                        {navLinks.map(({ to, label, highlight }) => (
                            <NavLink
                                key={to}
                                to={to}
                                end={to === '/'}
                                className={({ isActive }) =>
                                    `px-3 py-2 rounded-lg text-xs font-bold transition-colors duration-150 whitespace-nowrap kth-focus-ring
                                    ${highlight
                                        ? isActive
                                            ? 'bg-[#ee1c24] text-white'
                                            : 'bg-red-50 text-[#ee1c24] hover:bg-red-100 border border-red-200'
                                        : isActive
                                            ? 'bg-neutral-900 text-white'
                                            : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
                                    }`
                                }
                            >
                                {label}
                            </NavLink>
                        ))}

                        {/* Exceptions buttons — only for auditor and accountant */}
                        {canSeeReviewQueues && (
                            <>
                                <NavLink
                                    to="/review-queue"
                                    className={({ isActive }) =>
                                        `px-3 py-2 rounded-lg text-xs font-bold transition-colors duration-150 whitespace-nowrap kth-focus-ring ${
                                            isActive
                                                ? 'bg-neutral-900 text-white'
                                                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
                                        }`
                                    }
                                >
                                    Handwriting Exceptions
                                </NavLink>
                                <NavLink
                                    to="/cancel-mismatches"
                                    className={({ isActive }) =>
                                        `px-3 py-2 rounded-lg text-xs font-bold transition-colors duration-150 whitespace-nowrap kth-focus-ring ${
                                            isActive
                                                ? 'bg-neutral-900 text-white'
                                                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
                                        }`
                                    }
                                >
                                    Cancellation Discrepancies
                                </NavLink>
                            </>
                        )}

                        {/* Superadmin-only links */}
                        {(isAdminRole(user, role) || role === 'superadmin' || user === 'superadmin@kth') && (
                            <NavLink
                                to="/accountant-activity"
                                className={({ isActive }) =>
                                    `px-3 py-2 rounded-lg text-xs font-bold transition-colors duration-150 whitespace-nowrap kth-focus-ring ${
                                        isActive
                                            ? 'bg-neutral-900 text-white'
                                            : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
                                    }`
                                }
                            >
                                Accountant Activity
                            </NavLink>
                        )}
                        {(role === 'superadmin' || user === 'superadmin@kth') && (
                            <NavLink
                                to="/audit-logs"
                                className={({ isActive }) =>
                                    `px-3 py-2 rounded-lg text-xs font-bold transition-colors duration-150 whitespace-nowrap inline-flex items-center gap-1.5 kth-focus-ring ${
                                        isActive
                                            ? 'bg-neutral-900 text-white'
                                            : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
                                    }`
                                }
                            >
                                <ShieldAlert size={13} aria-hidden="true" />
                                Audit Logs
                            </NavLink>
                        )}
                    </nav>

                    {/* User */}
                    <div className="hidden md:flex items-center gap-3 shrink-0">
                        <div className="hidden md:flex flex-col text-right">
                            <span className="text-xs font-bold text-neutral-900">{getDisplayName(user)}</span>
                            <span className="text-[9px] text-neutral-500 font-bold uppercase tracking-wider">Session Active</span>
                        </div>
                        <div className="flex items-center gap-2 border-l border-neutral-200 pl-3 ml-1">
                            <div className="w-8 h-8 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center text-neutral-600">
                                <User size={15} aria-hidden="true" />
                            </div>
                            <button
                                type="button"
                                onClick={logout}
                                title="Log Out"
                                aria-label="Log Out"
                                className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-500 hover:text-[#ee1c24] hover:bg-red-50 transition-colors border border-transparent hover:border-red-200 kth-focus-ring"
                            >
                                <LogOut size={15} strokeWidth={2.25} aria-hidden="true" />
                            </button>
                        </div>
                    </div>
                </div>
            </header>

            {/* Page Content */}
            <main className="flex-1 bg-neutral-50">
                <div className="w-full">
                    {children}
                </div>
            </main>

            {/* Simple Footer */}
            <footer className="bg-white border-t border-neutral-200 py-4">
                <div className="flex flex-col items-center justify-center gap-1.5 text-[10px] text-neutral-400 font-bold uppercase tracking-widest">
                    <span>&copy; {new Date().getFullYear()} Kandy Tyre House. All Rights Reserved.</span>
                    <div className="flex items-center gap-1.5">
                        <span>Powered by</span>
                        <img src="/sltmobitel_logo.svg" alt="SLTMobitel" className="h-4 w-auto object-contain opacity-70 hover:opacity-100 transition-opacity" />
                    </div>
                </div>
            </footer>

            <DemoDrawer isOpen={demoDrawerOpen} onClose={() => setDemoDrawerOpen(false)} />
        </div>
    );
};

export default MainLayout;
