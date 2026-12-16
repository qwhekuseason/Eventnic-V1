import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { memo, useState, useEffect, useRef } from 'react';
import Logo from './Logo';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { motion, AnimatePresence } from 'framer-motion';

const navLinks = [
  { name: 'Explore', path: '/explore' },
  { name: 'Ticketing', path: '/ticketing' },
  { name: 'Marketplace', path: '/marketplace' },
  { name: 'Pricing', path: '/pricing' },
  { name: 'About', path: '/about' },
  { name: 'Contact', path: '/contact' },
];

const Header = memo(function Header() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, user, logout } = useAuth();
  const { setTheme, isDark } = useTheme();
  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 8);
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
    setUserMenuOpen(false);
  }, [location.pathname]);

  // Lock page scroll behind the open mobile menu
  useEffect(() => {
    document.body.style.overflow = mobileMenuOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [mobileMenuOpen]);

  const getDashboardLink = () => {
    if (user?.role === 'ADMIN') return '/admin';
    if (user?.role === 'NOMINEE') return '/nominee';
    if (user?.role === 'ORGANIZER') return '/dashboard';
    if (user?.role === 'VENDOR') return '/vendor';
    return '/my-tickets';
  };

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  const toggleTheme = () => setTheme(isDark ? 'light' : 'dark');
  const initial = user?.name ? user.name.charAt(0).toUpperCase() : 'U';

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 border-b transition-[background-color,border-color,box-shadow] duration-200 ${
        isScrolled || mobileMenuOpen
          ? 'bg-background/92 backdrop-blur-xl border-outline-variant'
          : 'bg-background/80 backdrop-blur-md border-outline-variant/60'
      }`}
    >
      <div className="max-w-container-max mx-auto h-16 px-margin grid grid-cols-[auto_1fr_auto] lg:grid-cols-[1fr_auto_1fr] items-center gap-lg">
        <Link to="/" className="flex items-center gap-2 shrink-0 justify-self-start" aria-label="Eventnic home">
          <Logo variant={isDark ? 'white' : 'primary'} size={28} />
          <span className="text-[17px] font-bold tracking-[-0.03em] text-on-surface">Eventnic</span>
        </Link>

        {/* Centered navigation; the active page gets a violet underline */}
        <nav className="hidden lg:flex items-center gap-7" aria-label="Main">
          {navLinks.map((link) => (
            <NavLink
              key={link.name}
              to={link.path}
              className={({ isActive }) =>
                `relative py-2 text-[14px] transition-colors after:absolute after:left-0 after:right-0 after:-bottom-[3px] after:h-[2px] after:bg-primary after:transition-transform after:origin-left ${
                  isActive
                    ? 'text-on-surface font-semibold after:scale-x-100'
                    : 'text-on-surface-variant hover:text-on-surface after:scale-x-0 hover:after:scale-x-100'
                }`
              }
            >
              {link.name}
            </NavLink>
          ))}
        </nav>

        {/* Desktop actions */}
        <div className="hidden lg:flex items-center justify-self-end gap-sm">
          <button
            onClick={toggleTheme}
            className="w-9 h-9 text-on-surface-variant hover:text-on-surface flex items-center justify-center"
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            <span className="material-symbols-outlined text-[20px]">{isDark ? 'light_mode' : 'dark_mode'}</span>
          </button>

          {isAuthenticated ? (
            <div className="relative" ref={userMenuRef}>
              <button
                onClick={() => setUserMenuOpen(!userMenuOpen)}
                className="flex items-center gap-2 pl-1 pr-2 h-10 rounded-full border border-outline-variant hover:bg-surface-container-low"
                aria-expanded={userMenuOpen}
              >
                <span className="w-8 h-8 rounded-full bg-primary text-on-primary flex items-center justify-center font-semibold text-sm">{initial}</span>
                <span className="text-[14px] font-medium text-on-surface max-w-[120px] truncate">{user?.name}</span>
                <span className="material-symbols-outlined text-on-surface-variant text-[18px]">expand_more</span>
              </button>

              <AnimatePresence>
                {userMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.12 }}
                    className="absolute right-0 mt-2 w-60 bg-surface rounded-2xl shadow-xl border border-outline-variant overflow-hidden"
                  >
                    <div className="px-md py-3 border-b border-outline-variant">
                      <p className="font-semibold text-on-surface truncate">{user?.name}</p>
                      <p className="text-xs text-on-surface-variant truncate">{user?.email}</p>
                    </div>
                    <div className="p-1.5">
                      <Link to={getDashboardLink()} className="flex items-center gap-sm px-3 py-2 rounded-lg text-[14px] text-on-surface hover:bg-surface-container">
                        <span className="material-symbols-outlined text-[18px] text-on-surface-variant">space_dashboard</span> Dashboard
                      </Link>
                      <Link to="/settings" className="flex items-center gap-sm px-3 py-2 rounded-lg text-[14px] text-on-surface hover:bg-surface-container">
                        <span className="material-symbols-outlined text-[18px] text-on-surface-variant">settings</span> Settings
                      </Link>
                      <button onClick={handleLogout} className="w-full flex items-center gap-sm px-3 py-2 rounded-lg text-[14px] text-error hover:bg-error-container text-left">
                        <span className="material-symbols-outlined text-[18px]">logout</span> Log out
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ) : (
            <>
              <Link to="/login" className="px-3 h-9 inline-flex items-center text-[14px] text-on-surface hover:underline underline-offset-4">
                Log in
              </Link>
              <Link to="/signup" className="btn-dark !min-h-9 !px-4 !text-[13px]">
                Get started
              </Link>
            </>
          )}
        </div>

        {/* Mobile toggle */}
        <button
          className="lg:hidden col-start-3 justify-self-end w-10 h-10 -mr-2 text-on-surface hover:bg-on-surface/5 flex items-center justify-center"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={mobileMenuOpen}
        >
          <span className="material-symbols-outlined text-[24px]">{mobileMenuOpen ? 'close' : 'menu'}</span>
        </button>
      </div>

      {/* Mobile menu */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
            className="lg:hidden absolute top-16 inset-x-0 h-[calc(100dvh-4rem)] bg-surface border-t border-outline-variant overflow-y-auto"
          >
            <div className="px-margin py-lg flex flex-col gap-lg">
              {isAuthenticated && (
                <div className="flex items-center gap-md">
                  <span className="w-11 h-11 rounded-full bg-primary text-on-primary flex items-center justify-center font-semibold">{initial}</span>
                  <div className="min-w-0">
                    <p className="font-semibold text-on-surface truncate">{user?.name}</p>
                    <p className="text-sm text-on-surface-variant truncate">{user?.email}</p>
                  </div>
                </div>
              )}

              <nav className="flex flex-col" aria-label="Mobile">
                {navLinks.map((link) => (
                  <NavLink
                    key={link.name}
                    to={link.path}
                    className={({ isActive }) =>
                      `py-3 text-[17px] font-medium border-b border-outline-variant flex items-center justify-between ${isActive ? 'text-primary' : 'text-on-surface'}`
                    }
                  >
                    {link.name}
                    <span className="material-symbols-outlined text-[20px] text-outline">chevron_right</span>
                  </NavLink>
                ))}
                <button onClick={toggleTheme} className="py-3 text-[17px] font-medium text-on-surface flex items-center justify-between text-left">
                  {isDark ? 'Light mode' : 'Dark mode'}
                  <span className="material-symbols-outlined text-[20px] text-outline">{isDark ? 'light_mode' : 'dark_mode'}</span>
                </button>
              </nav>

              {isAuthenticated ? (
                <div className="flex flex-col gap-sm">
                  <Link to={getDashboardLink()} className="btn-primary">Go to dashboard</Link>
                  <Link to="/settings" className="btn-outline">Settings</Link>
                  <button onClick={handleLogout} className="btn-ghost !text-error">Log out</button>
                </div>
              ) : (
                <div className="flex flex-col gap-sm">
                  <Link to="/signup" className="btn-primary">Get started — it's free</Link>
                  <Link to="/login" className="btn-outline">Log in</Link>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
});

export default Header;
