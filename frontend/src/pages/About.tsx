import { PageHeader } from '../components/PageHeader';
import { ReadingBackup } from '../components/ReadingBackup';
import { Fishtail, FishtailTitle } from '../components/Marks';
import { Check, ChevronRight, Copy } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { scanIndex } from '../lib/scans';
import { CONTACT_EMAIL } from '../lib/contact';
import { CONTRIBUTORS } from '../data/contributors';
import { GROUP_INFO } from '../lib/format';
import { orderGroups } from '../components/CategoryTree';
import type { Catalog } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import aboutData from '../data/about.json';
import { getLang, msg, t, tn, useT } from '../i18n';
import { useItemTr, useLocalized } from '../i18n/data';
import { zhName } from '../i18n/names';

/**
 * 关于本站：正文全在 data/about.json（服务器写给搜索引擎的 /about 正文也读它），这里只管排版。
 * 新加一节：在 about.json 的 groups 里加，页面目录随之更新；写法见该文件的「说明」。
 * 繁体、英文版在 src/i18n/data/about.*.json（npm run i18n），组件里用 useAbout() 取当前语言的一份。
 */

type Block =
  | { p: string }
  | { h: string }
  | { ul: string[]; cols?: number }
  | { note: string }
  | { cite: string }
  | { fold: string; blocks: Block[] }
  | { widget: 'groups' | 'templates' | 'contributors' | 'readingBackup' | 'faq' | 'changelog' };
interface AboutSection {
  id: string;
  title: string;
  blocks: Block[];
}
type AboutData = {
  intro: { name: string; origin: string; lead: string };
  groups: { title: string; sections: AboutSection[] }[];
  templates: { title: string; text: string }[];
  faq: { q: string; a: string; to: string }[];
  changelog: [date: string, items: string[]][];
};

const ABOUT_ZH = aboutData as unknown as AboutData;
/** 各节 id 不分语言 */
const SECTION_IDS = ABOUT_ZH.groups.flatMap((g) => g.sections.map((x) => x.id));
const useAbout = () => useLocalized('about', ABOUT_ZH);

const LINK_CLASS = 'underline underline-offset-2 hover:text-cinnabar';

/** 行内链接：/ 开头是站内页面（带扩展名的是站内文件，如 /yunzhuan/OFL.txt，照常打开），# 开头是本页的节，mailto 照常，其余新窗口打开 */
function InlineLink({ href, children }: { href: string; children: ReactNode }) {
  if (href.startsWith('/') && /\.[a-z0-9]+$/i.test(href.split(/[?#]/)[0])) {
    return (
      <a href={href} className={LINK_CLASS}>
        {children}
      </a>
    );
  }
  if (href.startsWith('/')) {
    return (
      <Link to={href} className={LINK_CLASS}>
        {children}
      </Link>
    );
  }
  if (href.startsWith('#') || href.startsWith('mailto:')) {
    return (
      <a href={href} className={LINK_CLASS}>
        {children}
      </a>
    );
  }
  return <Ext href={href}>{children}</Ext>;
}

/** 行内写法：[文字](网址) 链接，**文字** 加粗，_文字_ 斜体；{email} 换成站长邮箱（与 backend/src/seo.ts 的 aboutInline 一致） */
function Inline({ text }: { text: string }) {
  const s = text.replaceAll('{email}', CONTACT_EMAIL);
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|_(.+?)_/g;
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of s.matchAll(re)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const k = out.length;
    if (m[1] !== undefined) out.push(<InlineLink key={k} href={m[2]}>{m[1]}</InlineLink>);
    else if (m[3] !== undefined) out.push(<strong key={k}>{m[3]}</strong>);
    else out.push(<i key={k}>{m[4]}</i>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return <>{out}</>;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const t = useT();
  return (
    <section id={id} className="scroll-mt-20">
      <div className="flex items-center gap-3">
        <FishtailTitle className="flex-1">{title}</FishtailTitle>
        {/* 手机上目录在页首，每节给一个回去的链接；宽屏目录常在左侧，不用 */}
        <a href="#toc" className="shrink-0 text-xs text-ink-soft hover:text-cinnabar lg:hidden">
          {t('目录')}
        </a>
      </div>
      <div className="mt-4 space-y-3 leading-[1.85] text-ink/90">{children}</div>
    </section>
  );
}

/** 节内小标题：小鱼尾领起 */
function Sub({ children, first = false }: { children: ReactNode; first?: boolean }) {
  return (
    <h3 className={`flex items-center gap-1.5 font-kai text-lg ${first ? '' : 'pt-2'}`}>
      <Fishtail size={10} dir="right" color="cinnabar" />
      {children}
    </h3>
  );
}

/** 正文里每组开头的分隔：界栏中间写组名 */
function GroupRule({ n, title }: { n: string; title: string }) {
  return (
    <div className="flex items-center gap-3 pt-4 text-line" role="presentation">
      <span className="h-px flex-1 bg-current" />
      <span className="font-kai text-sm tracking-display text-ink-soft">
        {n}　{title}
      </span>
      <span className="h-px flex-1 bg-current" />
    </div>
  );
}

const Ext = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-cinnabar">
    {children}
  </a>
);

function CopyButton({ text, label, small = false }: { text: string; label: string; small?: boolean }) {
  const [copied, setCopied] = useState(false);
  const t = useT();
  const done = () => {
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  // 剪贴板接口不可用或被拒（如非 https、浏览器未授权）时，退回选中文本复制
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) done();
  };
  const copy = () => {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  };
  return (
    <button onClick={copy} className={small ? 'btn btn-sm shrink-0 whitespace-nowrap' : 'btn'} aria-live="polite">
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      {copied ? t('已复制') : t(label)}
    </button>
  );
}

/** 署名示例：框内一段文字，右上角可复制 */
function Citation({ text }: { text: string }) {
  return (
    <blockquote className="card flex flex-col gap-2 px-4 py-2 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <span>{text}</span>
      <span className="self-end sm:self-start">
        <CopyButton text={text} label={msg('复制')} small />
      </span>
    </blockquote>
  );
}

/** 来信模板：可展开预览，也可直接复制 */
function TemplateCard({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="inline-flex items-center gap-1 text-sm hover:text-cinnabar"
        >
          <ChevronRight className={`size-4 transition-transform ${open ? 'rotate-90' : ''}`} />
          {title}
          <span className="text-ink-soft">{t('（{x}）', { x: open ? t('收起') : t('展开看看') })}</span>
        </button>
        <CopyButton text={text} label={msg('复制')} small />
      </div>
      {open && (
        <pre className="whitespace-pre-wrap border-t border-line px-4 py-3 font-[inherit] text-sm leading-relaxed">{text}</pre>
      )}
    </div>
  );
}


/** 折叠的一段：链到本节时（含常见问题里的「详见」）自动展开 */
function Fold({ sectionId, label, children }: { sectionId: string; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  useEffect(() => {
    const check = () => {
      if (window.location.hash === `#${sectionId}`) setOpen(true);
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [sectionId]);
  return (
    <>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="btn btn-sm">
        <ChevronRight className={`size-4 transition-transform ${open ? 'rotate-90' : ''}`} />
        {open ? t('收起') : t(label)}
      </button>
      <div hidden={!open} className="space-y-3">
        {children}
      </div>
    </>
  );
}

/** 三洞四辅各部：有目录数据时按目录次序并写部数 */
function GroupList({ catalog }: { catalog: Catalog | null }) {
  const t = useT();
  const gtr = useItemTr('groups');
  return (
    <dl className="space-y-4 pt-1">
      {(catalog ? orderGroups(catalog.groups) : Object.keys(GROUP_INFO).map((key) => ({ key, count: 0, note: '' }))).map((g) => {
        const info = GROUP_INFO[g.key];
        if (!info) return null;
        return (
          <div key={g.key}>
            <dt className="font-kai text-lg">
              {zhName(g.key)}
              {g.note && <span className="ml-2 text-sm text-ink-soft">{t(g.note)}</span>}
              {g.count > 0 && <span className="ml-2 font-sans text-sm text-ink-soft">{t('本站 {n} 部', { n: g.count })}</span>}
            </dt>
            <dd className="mt-1">
              {gtr[g.key]?.short ?? info.short}
              <span className="text-ink-soft">
                {' '}
                {t('如')}
                {info.picks.map(([id, title], i) => (
                  <span key={id}>
                    {i > 0 && t('、')}
                    <Link to={`/daozang/${id.toLowerCase()}/info`} className={LINK_CLASS}>
                      《{title}》
                    </Link>
                  </span>
                ))}
                {t('。')}
              </span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Contributors() {
  const t = useT();
  if (CONTRIBUTORS.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-line bg-paper-2/30 px-4 py-4 text-sm text-ink-soft">
        {tn('暂虚以待。欢迎通过「{link}」或在读经时点击「勘误」参与完善本站；凡经采纳且本人同意署名者，将陆续补录于此。', {
          link: (
            <a href="#contact" className={LINK_CLASS}>
              {t('勘误、补充与联系')}
            </a>
          ),
        })}
      </p>
    );
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {CONTRIBUTORS.map((c) => (
        <li key={`${c.name}-${c.since ?? ''}`} className="card px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-kai text-base text-ink">{c.url ? <Ext href={c.url}>{c.name}</Ext> : c.name}</span>
            {c.since && <span className="text-xs tabular-nums text-ink-soft">{c.since}</span>}
          </div>
          {c.roles.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {c.roles.map((r) => (
                <span key={r} className="rounded border border-line bg-paper-2/60 px-1.5 py-0.5 text-xs text-ink-soft">
                  {r}
                </span>
              ))}
            </div>
          )}
          <p className="mt-1.5 text-sm leading-relaxed text-ink/85">{c.note}</p>
        </li>
      ))}
    </ul>
  );
}

function Faq() {
  const t = useT();
  const ABOUT = useAbout();
  const titleOf = Object.fromEntries(ABOUT.groups.flatMap((g) => g.sections).map((x) => [x.id, x.title]));
  return (
    <dl className="space-y-4">
      {ABOUT.faq.map(({ q, a, to }) => (
        <div key={q}>
          <dt className="flex items-center gap-1.5 font-kai text-lg text-ink">
            <Fishtail size={10} dir="right" color="cinnabar" className="shrink-0" />
            {q}
          </dt>
          <dd className="mt-1 pl-4">
            {a}
            <a href={`#${to}`} className="ml-1 whitespace-nowrap text-sm text-ink-soft underline underline-offset-2 hover:text-cinnabar">
              {t('详见「{x}」', { x: titleOf[to] ?? to })}
            </a>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** 更新记录：默认只显示最新一条，更早的折叠 */
function Changelog() {
  const [open, setOpen] = useState(false);
  const log = useAbout().changelog;
  const t = useT();
  return (
    <>
      <ol className="divide-y divide-line border-y border-line">
        {log.map(([date, items], i) => (
          <li key={date} hidden={i > 0 && !open} className="grid gap-1 py-3 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4">
            <time dateTime={date} className="font-kai tabular-nums text-cinnabar">
              {date}
            </time>
            <ul className="list-disc space-y-0.5 pl-5">
              {items.map((x) => (
                <li key={x}><Inline text={x} /></li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      {log.length > 1 && (
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="btn btn-sm">
          <ChevronRight className={`size-4 transition-transform ${open ? 'rotate-90' : ''}`} />
          {open ? t('收起') : t('展开更早的记录（{n} 条）', { n: log.length - 1 })}
        </button>
      )}
    </>
  );
}

/** 一节的正文：按 about.json 的 blocks 依次排 */
function Blocks({ sectionId, blocks, catalog }: { sectionId: string; blocks: Block[]; catalog: Catalog | null }) {
  const ABOUT = useAbout();
  return (
    <>
      {blocks.map((b, i) => {
        if ('p' in b) return <p key={i}><Inline text={b.p} /></p>;
        if ('h' in b) return <Sub key={i} first={i === 0}><Inline text={b.h} /></Sub>;
        if ('note' in b) return <p key={i} className="text-sm text-ink-soft"><Inline text={b.note} /></p>;
        if ('ul' in b) {
          return (
            <ul key={i} className={b.cols === 2 ? 'grid list-disc gap-x-6 gap-y-1 pl-6 sm:grid-cols-2' : 'list-disc space-y-1 pl-6'}>
              {b.ul.map((x, j) => (
                <li key={j}><Inline text={x} /></li>
              ))}
            </ul>
          );
        }
        if ('cite' in b) return <Citation key={i} text={b.cite} />;
        if ('fold' in b) {
          return (
            <Fold key={i} sectionId={sectionId} label={b.fold}>
              <Blocks sectionId={sectionId} blocks={b.blocks} catalog={catalog} />
            </Fold>
          );
        }
        switch (b.widget) {
          case 'groups':
            return <GroupList key={i} catalog={catalog} />;
          case 'templates':
            return (
              <div key={i} className="space-y-2">
                {ABOUT.templates.map((t) => (
                  <TemplateCard key={t.title} title={t.title} text={t.text} />
                ))}
              </div>
            );
          case 'contributors':
            return <Contributors key={i} />;
          case 'readingBackup':
            return <ReadingBackup key={i} className="mt-2" />;
          case 'faq':
            return <Faq key={i} />;
          case 'changelog':
            return <Changelog key={i} />;
        }
        return null;
      })}
    </>
  );
}

/** 全文字数：中文写「约 N 万」，英文写成整数（约到千） */
const wan = (n: number) =>
  n < 10000
    ? n.toLocaleString()
    : getLang() === 'en'
      ? (Math.round(n / 1000) * 1000).toLocaleString('en')
      : t('约 {n} 万', { n: Math.round(n / 10000).toLocaleString() });
/** 分组序号：一二三…；英文 1 2 3 */
const groupNo = (i: number) => (getLang() === 'en' ? String(i + 1) : '一二三四五六'[i]);

export default function About() {
  const ABOUT = useAbout();
  const tr = useT();
  useTitle(tr('关于本站'));
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const { hash } = useLocation();

  useEffect(() => {
    api.catalog().then(setCatalog, () => undefined);
  }, []);
  // 书影几何：总索引里有几部经、共几幅影像（取不到或旧版索引没有总数时不显示这一行）
  const [scans, setScans] = useState<{ texts: number; pages: number } | null>(null);
  useEffect(() => {
    scanIndex().then((ix) => {
      const n = Object.keys(ix.texts).length;
      if (n && ix.pages) setScans({ texts: n, pages: ix.pages });
    });
  }, []);

  // 从别处链接到 /about#known-issues 时滚到对应小节
  useEffect(() => {
    if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }, [hash]);

  const t = catalog?.totals;

  // 宽屏左侧目录点亮当前读到的一节
  const [current, setCurrent] = useState<string>(SECTION_IDS[0]);
  useEffect(() => {
    const els = SECTION_IDS.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top)[0];
        if (top) setCurrent(top.target.id);
      },
      { rootMargin: '-80px 0px -65% 0px' }
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);

  return (
    <div className="mx-auto max-w-5xl animate-fade-in pb-10">
      <PageHeader seal={{ text: '藏', kind: 'zhu', color: 'ochre' }} title={tr('关于本站')}
        desc={tr('经文来源、已知问题、许可与引用、勘误与补充、各功能的说明，以及常见问题与更新记录')}
      />

      <div className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-12">
        {/* 目录：手机在页首，分组；宽屏常在左侧，随滚动点亮当前一节 */}
        <nav
          id="toc"
          aria-label={tr('本页目录')}
          className="mb-10 grid scroll-mt-20 gap-4 rounded-md border border-line bg-paper-2/40 px-5 py-4 text-sm sm:grid-cols-2 lg:sticky lg:top-20 lg:mb-0 lg:grid-cols-1 lg:gap-5 lg:self-start lg:border-0 lg:bg-transparent lg:p-0"
        >
          {ABOUT.groups.map((g, gi) => (
            <div key={g.title}>
              <p className="mb-1 font-kai text-xs tracking-widest text-gold">
                {groupNo(gi)}　{g.title}
              </p>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 sm:grid-cols-1">
                {g.sections.map(({ id, title }) => {
                  const on = current === id;
                  return (
                    <li key={id}>
                      <a
                        href={`#${id}`}
                        aria-current={on ? 'location' : undefined}
                        className={`flex items-center gap-1 py-0.5 text-ink-soft hover:text-cinnabar ${on ? 'lg:text-cinnabar' : ''}`}
                      >
                        <Fishtail size={9} dir="right" color="cinnabar" className={`hidden ${on ? 'lg:block' : ''}`} />
                        <span className="truncate">{title}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <article className="min-w-0 max-w-3xl space-y-10">
          {/* 扉页：站名与来历，收经几何 */}
          <header className="rounded-md border border-line bg-paper px-5 py-7 text-center sm:px-8">
            <p className="font-kai text-3xl tracking-display">{ABOUT.intro.name}</p>
            <p className="mt-2 font-kai text-ink-soft">
              <Inline text={ABOUT.intro.origin} />
            </p>
            {/* 收经几何：照书末刊记的样子写成一句，双线框，数目标朱 */}
            {t && (
              <p className="mx-auto mt-6 w-fit max-w-full border-[3px] border-double border-ink/50 p-1">
                <span className="block border border-ink/30 px-4 py-2 font-kai text-base leading-relaxed tracking-title sm:px-6 sm:text-lg">
                  {(() => {
                    const v = {
                      a: <span className="text-cinnabar tabular-nums">{t.texts.toLocaleString()}</span>,
                      b: <span className="text-cinnabar tabular-nums">{t.volumes.toLocaleString()}</span>,
                      c: <span className="text-cinnabar tabular-nums">{wan(t.chars).replace(/^约 /, '')}</span>,
                    };
                    return t.chars >= 10000 ? tn('今收经 {a} 部，分 {b} 卷，全文约 {c} 字', v) : tn('今收经 {a} 部，分 {b} 卷，全文 {c} 字', v);
                  })()}
                  {scans && (
                    <span className="mt-1 block text-sm text-ink-soft sm:text-base">
                      {tn('其中 {a} 部配有原书书影，计 {b} 幅', {
                        a: <span className="text-cinnabar tabular-nums">{scans.texts.toLocaleString()}</span>,
                        b: <span className="text-cinnabar tabular-nums">{scans.pages.toLocaleString()}</span>,
                      })}
                    </span>
                  )}
                </span>
              </p>
            )}
            <p className="mx-auto mt-6 max-w-2xl text-left leading-relaxed text-ink/90 sm:text-center">
              <Inline text={ABOUT.intro.lead} />
            </p>
          </header>

          {ABOUT.groups.map((g, gi) => (
            <div key={g.title} className="space-y-10">
              <GroupRule n={groupNo(gi)} title={g.title} />
              {g.sections.map((x) => (
                <Section key={x.id} id={x.id} title={x.title}>
                  <Blocks sectionId={x.id} blocks={x.blocks} catalog={catalog} />
                </Section>
              ))}
            </div>
          ))}

          <p className="border-t border-line pt-6 text-center text-sm">
            <Link to="/daozang" className="underline underline-offset-4 hover:text-cinnabar">
              {tr('进入道藏')}
            </Link>
          </p>
        </article>
      </div>
    </div>
  );
}
