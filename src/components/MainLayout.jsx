'use client';

import React, { useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AuthContext } from '../context/AuthContext';
import { hasFullAccess, isAdminRole } from '../utils/permissions';
import DemoDrawer from './DemoDrawer';
import BrandLogoMark from './BrandLogo';

const MainLayout = ({ children }) => {
  const { user, role, fullName, logout } = useContext(AuthContext);
  const [demoDrawerOpen, setDemoDrawerOpen] = useState(false);
  const [toolkitBranch, setToolkitBranch] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    const openToolkit = (e) => {
      setToolkitBranch(e.detail?.branch || null);
      setDemoDrawerOpen(true);
    };
    window.addEventListener('open-demo-toolkit', openToolkit);
    return () => window.removeEventListener('open-demo-toolkit', openToolkit);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (e) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [menuOpen]);

  const handleLogout = () => {
    logout();
    router.replace('/login');
  };

  const getDisplayName = (username) => {
    if (fullName) return fullName;
    switch (username) {
      case 'harbour@demo':
        return 'Harbour Branch';
      case 'central@demo':
        return 'Central Branch';
      case 'airport@demo':
        return 'Airport Branch';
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

  const isSuperAdmin = role === 'superadmin' || user === 'superadmin@demo';

  const pages = [
    { href: '/sales-summary', label: 'Sales summary', show: true },
    { href: '/review-queue', label: 'Handwriting exceptions', show: hasFullAccess(user, role) },
    { href: '/cancel-mismatches', label: 'Cancellation discrepancies', show: hasFullAccess(user, role) },
    { href: '/accountant-activity', label: 'Accountant activity', show: isAdminRole(user, role) || isSuperAdmin },
    { href: '/audit-logs', label: 'Audit logs', show: isSuperAdmin },
  ].filter((page) => page.show);

  // A branch has one page, so there is nothing to choose from
  const hasMenu = pages.length > 1;
  const isActive = (href) => pathname === href || pathname?.startsWith(`${href}/`);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 bg-ink text-white [&_:focus-visible]:outline-white">
        <div className="wrap flex h-14 items-center justify-between gap-5">
          <Link href="/sales-summary" className="flex min-w-0 items-center gap-3">
            <BrandLogoMark className="h-[1.375rem] w-6" />
            <span className="min-w-0 leading-tight">
              <span className="block text-lg font-semibold leading-tight">AutoLedger</span>
              <span className="block truncate text-sm leading-tight text-sky sm:hidden">{getDisplayName(user)}</span>
            </span>
          </Link>

          <div className="flex shrink-0 items-center gap-6">
            <span className="text-sky max-sm:hidden">{getDisplayName(user)}</span>
            {hasMenu && (
              <button
                type="button"
                aria-expanded={menuOpen}
                aria-controls="pages"
                onClick={() => setMenuOpen(!menuOpen)}
                className="min-h-11 font-semibold underline decoration-1 underline-offset-4 sm:hidden"
              >
                {menuOpen ? 'Close menu' : 'Menu'}
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className={`min-h-11 font-semibold underline decoration-1 underline-offset-4 hover:decoration-[3px] ${
                hasMenu ? 'max-sm:hidden' : ''
              }`}
            >
              Log out
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav
            id="pages"
            aria-label="Pages"
            className="absolute inset-x-0 top-full border-b-2 border-ink bg-white text-ink sm:hidden [&_:focus-visible]:outline-cobalt"
          >
            {pages.map((page) => (
              <Link
                key={page.href}
                href={page.href}
                aria-current={isActive(page.href) ? 'page' : undefined}
                onClick={() => setMenuOpen(false)}
                className={`flex min-h-[3.25rem] items-center border-b px-4 text-lg font-semibold ${
                  isActive(page.href) ? 'text-cobalt' : ''
                }`}
              >
                {page.label}
              </Link>
            ))}
            <button
              type="button"
              onClick={handleLogout}
              className="flex min-h-[3.25rem] w-full items-center px-4 text-lg font-semibold"
            >
              Log out
            </button>
          </nav>
        )}
      </header>

      <div className="bg-wash">
        <div className="wrap flex min-h-11 items-center justify-between gap-4 text-sm">
          <p>
            All data here is made up.<span className="max-sm:hidden"> Uploads are deleted after 2 hours.</span>
          </p>
          <button type="button" onClick={() => setDemoDrawerOpen(true)} className="link min-h-11 shrink-0">
            <span className="max-sm:hidden">Sample slips and help</span>
            <span className="sm:hidden">Slips and help</span>
          </button>
        </div>
      </div>

      {hasMenu && (
        <nav aria-label="Primary navigation" className="border-b max-sm:hidden">
          <div className="wrap flex flex-wrap gap-x-4 text-sm md:gap-x-7 md:text-base">
            {pages.map((page) => (
              <Link
                key={page.href}
                href={page.href}
                aria-current={isActive(page.href) ? 'page' : undefined}
                className={`-mb-px flex min-h-12 items-center border-b-[3px] pt-[3px] font-semibold ${
                  isActive(page.href)
                    ? 'border-cobalt text-cobalt'
                    : 'border-transparent text-soft hover:border-rule hover:text-ink'
                }`}
              >
                {page.label}
              </Link>
            ))}
          </div>
        </nav>
      )}

      <main className="min-w-0 flex-1">{children}</main>

      <footer className="border-t">
        <p className="wrap flex flex-wrap justify-between gap-x-8 gap-y-1 py-5 text-sm text-soft">
          <span>&copy; {new Date().getFullYear()} AutoLedger demo</span>
          <span>Uploads are deleted after 2 hours. Please do not upload real bank slips.</span>
        </p>
      </footer>

      <DemoDrawer isOpen={demoDrawerOpen} onClose={() => setDemoDrawerOpen(false)} branch={toolkitBranch} />
    </div>
  );
};

export default MainLayout;
