import { Menu, Moon, Search, Sun, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTheme } from '../contexts/ThemeContext';
import { Seal } from './Marks';

const NAV = [
  { to: '/', label: '首页', end: true },
  { to: '/daozang', label: '道藏' },
  { to: '/huizi', label: '讳字' },
  { to: '/daoshi', label: '道史' },
  { to: '/daoli', label: '道历' },
  { to: '/audio', label: '道韵' },
  { to: '/about', label: '关于' },
];

export function GlobalSearch({ className = '', large = false }: { className?: string; large?: boolean }) {
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = q.trim();
    if (v) navigate(`/daozang?q=${encodeURIComponent(v)}`);
  };
  return (
    <form onSubmit={submit} role="search" className={`relative ${className}`}>
      <Search
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-ink-soft ${large ? 'left-4 size-5' : 'left-3 size-4'}`}
      />
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="检索经文，如：清静、玄之又玄"
        aria-label="全局经文检索"
        className={`field w-full ${
          large ? 'py-3 pr-4 pl-12 text-base shadow-sm' : 'py-1.5 pr-3 pl-9 text-sm'
        }`}
      />
    </form>
  );
}

export function Header() {
  const { theme, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const menuBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [pathname]);
  // 手机菜单：按 Esc 收起，焦点回到菜单按钮
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      menuBtn.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `relative px-1 py-1 tracking-widest transition-colors hover:text-cinnabar ${
      isActive ? 'text-cinnabar after:absolute after:inset-x-1 after:-bottom-0.5 after:h-px after:bg-cinnabar' : ''
    }`;

  return (
    <header data-focus-hide className="sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4">
        <NavLink to="/" className="flex shrink-0 items-center gap-2">
          <Seal text="藏" size={32} />
          <span className="font-kai text-lg tracking-title">守藏室</span>
        </NavLink>

        <nav className="ml-4 hidden items-center gap-6 md:flex" aria-label="主导航">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={linkCls}>
              {n.label}
            </NavLink>
          ))}
        </nav>

        {/* 道藏页自有检索框，页眉不再重复 */}
        {!pathname.startsWith('/daozang') && <GlobalSearch className="ml-auto hidden w-64 lg:block" />}

        <button
          onClick={toggle}
          className={`ml-auto rounded-full p-2 text-ink-soft hover:bg-paper-2 hover:text-cinnabar ${pathname.startsWith('/daozang') ? '' : 'lg:ml-0'}`}
          aria-label={theme === 'dark' ? '切换到宣纸浅色' : '切换到玄黑深色'}
          title={theme === 'dark' ? '宣纸' : '玄黑'}
        >
          {theme === 'dark' ? <Sun className="size-5" /> : <Moon className="size-5" />}
        </button>
        <button
          ref={menuBtn}
          onClick={() => setOpen((o) => !o)}
          className="rounded-full p-2 text-ink-soft hover:bg-paper-2 md:hidden"
          aria-label="菜单"
          aria-expanded={open}
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      {open && (
        <div className="border-t border-line bg-paper px-4 py-3 md:hidden">
          <GlobalSearch className="mb-3" />
          <nav className="grid grid-cols-2 gap-1 sm:grid-cols-3" aria-label="移动端导航">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  `rounded px-3 py-2 font-kai text-lg tracking-widest hover:bg-paper-2 hover:text-cinnabar ${isActive ? 'bg-paper-2 text-cinnabar' : ''}`
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
