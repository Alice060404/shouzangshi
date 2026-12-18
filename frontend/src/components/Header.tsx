import { Check, Languages, Menu, Moon, Search, Sun, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTheme } from '../contexts/ThemeContext';
import { Seal } from './Marks';
import { LANGS, msg, useLang, useT } from '../i18n';

const NAV = [
  { to: '/', label: msg('首页'), end: true },
  { to: '/daozang', label: msg('道藏') },
  { to: '/huizi', label: msg('讳字') },
  { to: '/daoshi', label: msg('道史') },
  { to: '/daoli', label: msg('道历') },
  { to: '/audio', label: msg('道韵') },
  { to: '/about', label: msg('关于') },
];

export function GlobalSearch({ className = '', large = false }: { className?: string; large?: boolean }) {
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  const t = useT();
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
        placeholder={t('检索经文，如：清静、玄之又玄')}
        aria-label={t('全局经文检索')}
        className={`field w-full ${
          large ? 'py-3 pr-4 pl-12 text-base shadow-sm' : 'py-1.5 pr-3 pl-9 text-sm'
        }`}
      />
    </form>
  );
}

/** 界面语言：各项用本语言写（简体中文 / 繁體中文 / English），不随当前语言译 */
function LangMenu({ className = '' }: { className?: string }) {
  const { lang, setLang } = useLang();
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={box} className={`relative ${className}`}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1 rounded-full p-2 text-ink-soft hover:bg-paper-2 hover:text-cinnabar"
        aria-label={t('界面语言')}
        title={t('界面语言')}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Languages className="size-5" />
        <span className="hidden text-xs sm:inline">{LANGS.find((l) => l.lang === lang)?.short}</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-1 w-36 rounded border border-line bg-paper py-1 shadow-lg">
          {LANGS.map((l) => (
            <button
              key={l.lang}
              role="menuitemradio"
              aria-checked={l.lang === lang}
              lang={l.lang}
              onClick={() => {
                setLang(l.lang);
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-sm hover:bg-paper-2 hover:text-cinnabar ${
                l.lang === lang ? 'text-cinnabar' : ''
              }`}
            >
              {l.label}
              {l.lang === lang && <Check className="size-4" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Header() {
  const { theme, toggle } = useTheme();
  const t = useT();
  // 英文栏目名比中文长得多：英文界面导航晚一档（lg）才摆开，页眉检索框再晚一档（xl），免得 1024 宽时把页眉撑出屏幕
  const wide = useLang().lang === 'en';
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  // 首页、道藏页与阅读页自有检索框，页眉不再重复；经目信息页等仍给全站检索
  const ownSearch = pathname === '/' || /^\/daozang(\/[^/]+(\/\d+)?)?\/?$/.test(pathname);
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
    `relative whitespace-nowrap px-1 py-1 ${wide ? '' : 'tracking-widest'} transition-colors hover:text-cinnabar ${
      isActive ? 'text-cinnabar after:absolute after:inset-x-1 after:-bottom-0.5 after:h-px after:bg-cinnabar' : ''
    }`;

  return (
    <header data-focus-hide className="sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4">
        <NavLink to="/" className="flex shrink-0 items-center gap-2">
          <Seal text="藏" size={32} />
          <span className="font-kai text-lg tracking-title">{t('守藏室')}</span>
        </NavLink>

        <nav className={`ml-4 hidden items-center ${wide ? 'gap-5 lg:flex' : 'gap-6 md:flex'}`} aria-label={t('主导航')}>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={linkCls}>
              {t(n.label)}
            </NavLink>
          ))}
        </nav>

        {!ownSearch && <GlobalSearch className={`ml-auto hidden w-64 ${wide ? 'xl:block' : 'lg:block'}`} />}

        <LangMenu className={ownSearch ? 'ml-auto' : wide ? 'ml-auto xl:ml-0' : 'ml-auto lg:ml-0'} />
        <button
          onClick={(e) => {
            // 从按钮中心向外漫开；键盘触发时（无鼠标坐标）也取按钮中心
            const b = e.currentTarget.getBoundingClientRect();
            toggle({ x: b.left + b.width / 2, y: b.top + b.height / 2 });
          }}
          className="rounded-full p-2 text-ink-soft hover:bg-paper-2 hover:text-cinnabar"
          aria-label={theme === 'dark' ? t('切换到宣纸浅色') : t('切换到玄黑深色')}
          title={theme === 'dark' ? t('宣纸') : t('玄黑')}
        >
          {theme === 'dark' ? <Sun className="size-5" /> : <Moon className="size-5" />}
        </button>
        <button
          ref={menuBtn}
          onClick={() => setOpen((o) => !o)}
          className={`rounded-full p-2 text-ink-soft hover:bg-paper-2 ${wide ? 'lg:hidden' : 'md:hidden'}`}
          aria-label={t('菜单')}
          aria-expanded={open}
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      {open && (
        <div className={`border-t border-line bg-paper px-4 py-3 ${wide ? 'lg:hidden' : 'md:hidden'}`}>
          <GlobalSearch className="mb-3" />
          <nav className="grid grid-cols-2 gap-1 sm:grid-cols-3" aria-label={t('移动端导航')}>
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  `rounded px-3 py-2 font-kai text-lg tracking-widest hover:bg-paper-2 hover:text-cinnabar ${isActive ? 'bg-paper-2 text-cinnabar' : ''}`
                }
              >
                {t(n.label)}
              </NavLink>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
