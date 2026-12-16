import { LoadError } from '../components/LoadError';
import { InfoSkeleton } from '../components/Skeleton';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, Download, ExternalLink } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { glyphSourceShown, meaningSourceShown } from '../lib/huizi-source';
import { HuiziGlyphs, huiziForms } from '../components/HuiziGlyph';
import { FishtailTitle, Seal } from '../components/Marks';
import { IdsDiagram } from '../components/IdsDiagram';
import { downloadHuiziSvg, HuiziMeaning } from '../components/HuiziModal';
import { api } from '../lib/api';
import { IdsChar } from '../components/Glyph';
import type { HuiziDetail, HuiziOccurrence } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { msg, tn, useT } from '../i18n';

/**
 * 讳字信息页 /huizi/{id}：版式同经目信息页。上面是字、讳名，下接释义与用途，
 * 下面是码位、结构、字形来源，再下是出处、说明与引用格式。
 */
export default function HuiziInfo() {
  const id = useParams<{ id: string }>().id ?? '';
  // 从讳字点进来的：state.back 记着离那一页有几步（同类里翻上一个、下一个时加一），返回时退回去，筛选、详情、滚动位置都在
  const back = (useLocation().state as { back?: number } | null)?.back ?? 0;
  const navigate = useNavigate();
  const [h, setH] = useState<HuiziDetail | null>(null);
  const t = useT();
  useTitle(h && h.id === id ? `${t('{name}：字形、释义与出处', { name: h.name })} · ${t('讳字')}` : null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    let alive = true;
    setError('');
    window.scrollTo({ top: 0 }); // 翻到同类下一个时回到页首
    api
      .huiziOne(id)
      .then((d) => alive && setH(d))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [id]);

  if (error) return <LoadError message={error} back={{ to: '/huizi', label: msg('回讳字') }} />;
  if (!h || h.id !== id) return <InfoSkeleton />;

  const url = `${location.origin}/huizi/${h.id}`;
  // 每种写法都引：有码位的写字与码位，没有的写结构式；几种写法的前面加写法名
  const forms = huiziForms(h);
  const many = forms.length > 1;
  const cite = (f: (typeof forms)[number]) => (f.char ? `「${f.char}」（${f.codepoint}）` : f.ids ? `（${f.ids}）` : '');
  const citation = t('{name}，「守藏室」讳字，{url}。', {
    name: `${h.name}${many ? `（${forms.map((f) => `${f.label}${cite(f).replace(/^（(.*)）$/, ' $1')}`).join('；')}）` : cite(forms[0])}`,
    url,
  });
  const copy = (what: string, text: string) => {
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(what);
        setTimeout(() => setCopied(''), 1500);
      },
      () => undefined
    );
  };

  // 有几种写法的（如真武讳的玄讳、武讳），每种写法各列字、码位、结构、字形来源
  const facts: [string, ReactNode][] = [
    [t('分类'), h.category],
    [t('所属'), h.deity],
    ...forms.flatMap((f): [string, ReactNode][] => [
      ...(many ? ([[t('写法'), <span className="font-kai text-base tracking-widest">{f.label}</span>]] as [string, ReactNode][]) : []),
      [t('字'), f.char ? <span className="text-base">{f.char}</span> : t('Unicode 未收')],
      ...(f.codepoint ? ([[t('码位'), <span className="font-mono">{f.codepoint}</span>]] as [string, ReactNode][]) : []),
      ...(f.ids ? ([[t('结构'), <IdsDiagram ids={f.ids} />]] as [string, ReactNode][]) : []),
      [t('字形'), glyphSourceShown(f.glyph_source)],
    ]),
  ];
  const btn = 'inline-flex items-center gap-1 btn btn-sm';

  return (
    <article className="mx-auto max-w-3xl animate-fade-in pb-10">
      <nav className="mb-4 flex items-center gap-1 text-sm text-ink-soft">
        <Link
          to="/huizi"
          onClick={(e) => {
            if (!back) return;
            e.preventDefault();
            navigate(-back);
          }}
          className="inline-flex items-center gap-1 hover:text-cinnabar"
        >
          <ArrowLeft className="size-4" />
          {t('讳字')}
        </Link>
        <span>›</span>
        <Link to={`/huizi?category=${encodeURIComponent(h.category)}`} className="hover:text-cinnabar">
          {h.category}
        </Link>
      </nav>

      <header className="flex flex-col items-center gap-5 card px-5 py-6 sm:flex-row sm:items-center sm:text-left">
        <div className={`shrink-0 rounded-md border border-line bg-paper p-3 ${many ? 'h-36 w-60' : 'aspect-square w-32'}`}>
          <HuiziGlyphs item={h} label grid className="h-full w-full" />
        </div>
        <div className="min-w-0 text-center sm:text-left">
          <div className="mb-1 flex items-center justify-center gap-2 text-xs tracking-widest text-gold sm:justify-start">
            <Seal text="讳" kind="zhu" size={22} />
            {t('讳字信息')}
          </div>
          <h1 className="font-kai text-2xl tracking-title sm:text-3xl">{h.name}</h1>
          <div className="mt-1 text-sm text-ink-soft">{h.deity}</div>
          <div className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start">
            {forms.map((f) => (
              <span key={f.label} className="contents">
                {f.char && (
                  <button onClick={() => copy(`char${f.label}`, f.char)} className={btn}>
                    {copied === `char${f.label}` ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    {copied === `char${f.label}` ? t('已复制') : many ? t('复制{label}', { label: t(f.label) }) : t('复制字')}
                  </button>
                )}
                <button onClick={() => downloadHuiziSvg(h, f)} className={btn}>
                  <Download className="size-3.5" />
                  {many ? `${t(f.label)} SVG` : t('下载 SVG')}
                </button>
              </span>
            ))}
          </div>
        </div>
      </header>

      <section className="mt-6">
        <dl className="grid grid-cols-[4.5em_1fr] gap-x-3 gap-y-1.5 text-sm">
          {facts.map(([k, v], i) => (
            <div key={i} className="contents">
              <dt className="text-ink-soft">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <HuiziMeaning item={h} className="mt-5 text-sm" />
      </section>

      <Section title={t('出处（{n}）', { n: h.sources.length + (h.origin ? 1 : 0) })}>
        <ul className="space-y-3 text-sm leading-relaxed">
          {h.origin && (
            <li>
              {h.origin_parts.map((p, i) =>
                p.href ? (
                  <Link key={i} to={p.href} className="text-cinnabar hover:underline">
                    {p.text}
                  </Link>
                ) : (
                  <span key={i}>{p.text}</span>
                )
              )}
              {meaningSourceShown(h.meaning_source) && <span className="block text-ink-soft">{t('据{src}', { src: h.meaning_source })}</span>}
            </li>
          )}
          {h.sources.map((s, i) =>
            s.type === 'daozang' ? (
              <li key={i}>
                {s.text_title ? (
                  <Link to={`/daozang/${s.text_id.toLowerCase()}/${s.juan}`} className="text-cinnabar hover:underline">
                    《{s.text_title}》{s.juan_title}
                  </Link>
                ) : (
                  <span>
                    {s.text_id} {t('卷 {n}', { n: s.juan })}
                  </span>
                )}
                <span className="ml-1 font-text">「{s.quote}」</span>
                {s.note && <span className="block text-ink-soft">{s.note}</span>}
              </li>
            ) : (
              <li key={i}>
                {s.url ? (
                  <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-cinnabar hover:underline">
                    {s.title}
                    <ExternalLink className="size-3" />
                  </a>
                ) : (
                  s.title
                )}
                {s.detail && <span className="block text-ink-soft">{s.detail}</span>}
              </li>
            )
          )}
        </ul>
      </Section>

      {h.occurrences.length > 0 && <Occurrences id={h.id} list={h.occurrences} />}

      {h.note && (
        <Section title={t('说明')}>
          <p className="text-sm leading-relaxed whitespace-pre-line">{h.note}</p>
        </Section>
      )}

      <Section title={t('引用格式')}>
        <div className="flex items-start gap-2 card px-3 py-2">
          <p className="min-w-0 flex-1 text-sm leading-relaxed [overflow-wrap:anywhere]">{citation}</p>
          <button onClick={() => copy('cite', citation)} className={`${btn} shrink-0`}>
            {copied === 'cite' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied === 'cite' ? t('已复制') : t('复制')}
          </button>
        </div>
      </Section>

      {/* 同一类里翻页 */}
      {(h.prev || h.next) && (
        <nav className="mt-8 flex items-center gap-3 border-t border-line pt-5 text-sm" aria-label={t('{cat}里的上一个、下一个', { cat: h.category })}>
          {h.prev && (
            <Link to={`/huizi/${h.prev.id}`} state={back ? { back: back + 1 } : undefined} className="inline-flex items-center gap-1 hover:text-cinnabar">
              <ChevronLeft className="size-4" />
              {h.prev.name}
            </Link>
          )}
          <span className="flex-1 text-center text-xs text-ink-soft">{h.category}</span>
          {h.next && (
            <Link to={`/huizi/${h.next.id}`} state={back ? { back: back + 1 } : undefined} className="inline-flex items-center gap-1 hover:text-cinnabar">
              {h.next.name}
              <ChevronRight className="size-4" />
            </Link>
          )}
        </nav>
      )}
    </article>
  );
}

/** 上下文片段：【】里是讳字，标出；组字式显示为字 */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/(【[^】]*】|\[[⿰-⿿][^[\]]*\])/u);
  const piece = (p: string, i: number) => (/^\[[⿰-⿿]/u.test(p) ? <IdsChar key={i} ids={p.slice(1, -1)} /> : p);
  return (
    <span className="font-text">
      {parts.map((p, i) =>
        p.startsWith('【') ? <mark key={i}>{piece(p.slice(1, -1), 0)}</mark> : piece(p, i)
      )}
    </span>
  );
}

const OCC_FIRST = 10;

/** 本站经文中所见：按经列出，每卷链接到阅读页并跳到这个字（?hz=） */
function Occurrences({ id, list }: { id: string; list: HuiziOccurrence[] }) {
  const [all, setAll] = useState(false);
  const tr = useT();
  const juans = list.reduce((a, t) => a + t.juans.length, 0);
  const shown = all ? list : list.slice(0, OCC_FIRST);
  return (
    <Section title={tr('本站经文中所见（{n} 部经，{m} 卷）', { n: list.length, m: juans })}>
      <p className="mb-3 text-xs text-ink-soft">
        {tn('点卷次到阅读页，那个字在正文中标为朱色。怎么查得的见 {link}。', {
          link: (
            <Link to="/about#huizi" className="underline underline-offset-2 hover:text-cinnabar">
              {tr('关于本站')}
            </Link>
          ),
        })}
      </p>
      <ul className="space-y-3 text-sm leading-relaxed">
        {shown.map((t) => (
          <li key={t.text_id}>
            <Link to={`/daozang/${t.text_id.toLowerCase()}/info`} className="hover:text-cinnabar">
              《{t.title}》
            </Link>
            <span className="ml-1 text-xs text-ink-soft">{t.text_id}</span>
            <span className="ml-2 inline-flex flex-wrap gap-x-2 text-xs">
              {t.juans.map((j) => (
                <Link key={j.juan} to={`/daozang/${t.text_id.toLowerCase()}/${j.juan}?hz=${id}`} className="text-cinnabar hover:underline">
                  {j.juan === 0 ? tr('卷首') : tr('卷{n}', { n: j.juan })}
                  {j.n > 1 && tr('（{n} 处）', { n: j.n })}
                </Link>
              ))}
            </span>
            <span className="mt-0.5 block text-ink-soft">
              <Snippet text={t.juans[0].snippet} />
            </span>
          </li>
        ))}
      </ul>
      {list.length > OCC_FIRST && (
        <button onClick={() => setAll(!all)} className="mt-3 text-xs text-cinnabar hover:underline">
          {all ? tr('收起') : tr('显示全部 {n} 部', { n: list.length })}
        </button>
      )}
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-9">
      <FishtailTitle className="mb-3">{title}</FishtailTitle>
      {children}
    </section>
  );
}
