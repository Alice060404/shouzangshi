import { PageHeader } from '../components/PageHeader';
import { ReadingBackup } from '../components/ReadingBackup';
import { Fishtail, FishtailTitle } from '../components/Marks';
import { Check, ChevronRight, Copy } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { CONTACT_EMAIL } from '../lib/contact';
import { CONTRIBUTORS } from '../data/contributors';
import { GROUP_INFO } from '../lib/format';
import { orderGroups } from '../components/CategoryTree';
import type { Catalog } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import aboutData from '../data/about.json';

/**
 * 关于本站：正文全在 data/about.json（服务器写给搜索引擎的 /about 正文也读它），这里只管排版。
 * 新加一节：在 about.json 的 groups 里加，页面目录随之更新；写法见该文件的「说明」。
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
const ABOUT = aboutData as unknown as {
  intro: { name: string; origin: string; lead: string };
  groups: { title: string; sections: AboutSection[] }[];
  templates: { title: string; text: string }[];
  faq: { q: string; a: string; to: string }[];
  changelog: [date: string, items: string[]][];
};

const SECTIONS = ABOUT.groups.flatMap((g) => g.sections);
const SECTION_IDS = SECTIONS.map((x) => x.id);
const TITLE_OF = Object.fromEntries(SECTIONS.map((x) => [x.id, x.title]));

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
  return (
    <section id={id} className="scroll-mt-20">
      <div className="flex items-center gap-3">
        <FishtailTitle className="flex-1">{title}</FishtailTitle>
        {/* 手机上目录在页首，每节给一个回去的链接；宽屏目录常在左侧，不用 */}
        <a href="#toc" className="shrink-0 text-xs text-ink-soft hover:text-cinnabar lg:hidden">
          目录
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
      {copied ? '已复制' : label}
    </button>
  );
}

/** 署名示例：框内一段文字，右上角可复制 */
function Citation({ text }: { text: string }) {
  return (
    <blockquote className="card flex flex-col gap-2 px-4 py-2 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <span>{text}</span>
      <span className="self-end sm:self-start">
        <CopyButton text={text} label="复制" small />
      </span>
    </blockquote>
  );
}

/** 来信模板：可展开预览，也可直接复制 */
function TemplateCard({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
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
          <span className="text-ink-soft">（{open ? '收起' : '展开看看'}）</span>
        </button>
        <CopyButton text={text} label="复制" small />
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
        {open ? '收起' : label}
      </button>
      <div hidden={!open} className="space-y-3">
        {children}
      </div>
    </>
  );
}

/** 三洞四辅各部：有目录数据时按目录次序并写部数 */
function GroupList({ catalog }: { catalog: Catalog | null }) {
  return (
    <dl className="space-y-4 pt-1">
      {(catalog ? orderGroups(catalog.groups) : Object.keys(GROUP_INFO).map((key) => ({ key, count: 0, note: '' }))).map((g) => {
        const info = GROUP_INFO[g.key];
        if (!info) return null;
        return (
          <div key={g.key}>
            <dt className="font-kai text-lg">
              {g.key}
              {g.note && <span className="ml-2 text-sm text-ink-soft">{g.note}</span>}
              {g.count > 0 && <span className="ml-2 font-sans text-sm text-ink-soft">本站 {g.count} 部</span>}
            </dt>
            <dd className="mt-1">
              {info.short}
              <span className="text-ink-soft">
                {' '}如
                {info.picks.map(([id, title], i) => (
                  <span key={id}>
                    {i > 0 && '、'}
                    <Link to={`/daozang/${id.toLowerCase()}/info`} className={LINK_CLASS}>
                      《{title}》
                    </Link>
                  </span>
                ))}
                。
              </span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Contributors() {
  if (CONTRIBUTORS.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-line bg-paper-2/30 px-4 py-4 text-sm text-ink-soft">
        暂虚以待。欢迎通过「
        <a href="#contact" className={LINK_CLASS}>
          勘误、补充与联系
        </a>
        」或在读经时点击「勘误」参与完善本站；凡经采纳且本人同意署名者，将陆续补录于此。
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
              详见「{TITLE_OF[to] ?? to}」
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
  const log = ABOUT.changelog;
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
                <li key={x}>{x}</li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      {log.length > 1 && (
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="btn btn-sm">
          <ChevronRight className={`size-4 transition-transform ${open ? 'rotate-90' : ''}`} />
          {open ? '收起' : `展开更早的记录（${log.length - 1} 条）`}
        </button>
      )}
    </>
  );
}

/** 一节的正文：按 about.json 的 blocks 依次排 */
function Blocks({ sectionId, blocks, catalog }: { sectionId: string; blocks: Block[]; catalog: Catalog | null }) {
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

const wan = (n: number) => (n >= 10000 ? `约 ${Math.round(n / 10000).toLocaleString()} 万` : n.toLocaleString());

export default function About() {
  useTitle('关于本站');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const { hash } = useLocation();

  useEffect(() => {
    api.catalog().then(setCatalog, () => undefined);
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
      <PageHeader seal={{ text: '藏', kind: 'zhu', color: 'ochre' }} title="关于本站" desc="经文来源、已知问题、许可与引用、勘误与补充、各功能的说明，以及常见问题与更新记录" />

      <div className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-12">
        {/* 目录：手机在页首，分组；宽屏常在左侧，随滚动点亮当前一节 */}
        <nav
          id="toc"
          aria-label="本页目录"
          className="mb-10 grid scroll-mt-20 gap-4 rounded-md border border-line bg-paper-2/40 px-5 py-4 text-sm sm:grid-cols-2 lg:sticky lg:top-20 lg:mb-0 lg:grid-cols-1 lg:gap-5 lg:self-start lg:border-0 lg:bg-transparent lg:p-0"
        >
          {ABOUT.groups.map((g, gi) => (
            <div key={g.title}>
              <p className="mb-1 font-kai text-xs tracking-widest text-gold">
                {'一二三四五六'[gi]}　{g.title}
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
          {/* 扉页：站名与来历，收经三数 */}
          <header className="rounded-md border border-line bg-paper px-5 py-7 text-center sm:px-8">
            <p className="font-kai text-3xl tracking-display">{ABOUT.intro.name}</p>
            <p className="mt-2 font-kai text-ink-soft">{ABOUT.intro.origin}</p>
            {t && (
              <dl className="mx-auto mt-6 grid max-w-md grid-cols-3 divide-x divide-line">
                {(
                  [
                    ['收经', t.texts.toLocaleString(), '部'],
                    ['分卷', t.volumes.toLocaleString(), '卷'],
                    [t.chars >= 10000 ? '全文约' : '全文', wan(t.chars).replace(/^约 /, ''), '字'],
                  ] as const
                ).map(([k, v, u]) => (
                  <div key={k} className="px-2">
                    <dt className="text-xs tracking-widest text-ink-soft">{k}</dt>
                    <dd className="mt-1 font-kai text-2xl text-cinnabar tabular-nums sm:text-3xl">
                      {v}
                      <span className="ml-0.5 text-sm text-ink-soft">{u}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <p className="mx-auto mt-6 max-w-2xl text-left leading-relaxed text-ink/90 sm:text-center">{ABOUT.intro.lead}</p>
          </header>

          {ABOUT.groups.map((g, gi) => (
            <div key={g.title} className="space-y-10">
              <GroupRule n={'一二三四五六'[gi]} title={g.title} />
              {g.sections.map((x) => (
                <Section key={x.id} id={x.id} title={x.title}>
                  <Blocks sectionId={x.id} blocks={x.blocks} catalog={catalog} />
                </Section>
              ))}
            </div>
          ))}

          <p className="border-t border-line pt-6 text-center text-sm">
            <Link to="/daozang" className="underline underline-offset-4 hover:text-cinnabar">
              进入道藏
            </Link>
          </p>
        </article>
      </div>
    </div>
  );
}
