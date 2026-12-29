import { LoadError } from '../components/LoadError';
import { InfoSkeleton } from '../components/Skeleton';
import { ArrowLeft, Bookmark, BookOpenText, Check, Copy, Download, Flag, History, Loader2, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrataModal, type ErrataTarget } from '../components/ErrataModal';
import { SourceLines } from '../components/SourceInfo';
import { api } from '../lib/api';
import { groupOf } from '../lib/format';
import { licenseInfo } from '../lib/license';
import { cachedJuans, isSaved, offlineSupported, removeSaved, saveText, useStorageEstimate } from '../lib/offline';
import { readingLink, useBookmarks, useProgress, whereIn } from '../lib/reading';
import type { HuiziText, Related, TextDetail } from '../lib/types';
import { usePersistentState } from '../lib/usePersistentState';
import { useTitle } from '../lib/useTitle';
import { READER_TRAD_EVENT, READER_TRAD_KEY, getLang, msg, t, tn, useT } from '../i18n';
import { useItemTr } from '../i18n/data';
import { zhName } from '../i18n/names';

/** 英文放在行首时首字母大写（中文不受影响） */
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const PUNCT_NAME = { modern: msg('新式标点'), judou: msg('句读'), none: msg('白文（无标点）') } as const;

const wan = (n: number) =>
  n < 10000
    ? t('{n} 字', { n: n.toLocaleString() })
    : getLang() === 'en'
      ? t('约 {n} 字', { n: (Math.round(n / 1000) * 1000).toLocaleString('en') })
      : t('约 {n} 万字', { n: Number((n / 10000).toFixed(n >= 100000 ? 0 : 1)) });

/**
 * 经目信息页 /daozang/{编号}/info：一部经的基本信息、卷目（各卷字数）、出处与许可、引用格式，
 * 以及本浏览器中的阅读进度与书签。字形跟随阅读页的简繁设置。
 */
export default function TextInfo() {
  const tid = useParams<{ tid: string }>().tid?.toUpperCase() ?? '';
  // 没选过时随界面：繁体界面默认繁体；界面换成简体 / 繁体时跟着换（见 i18n setLang）
  const [trad] = usePersistentState(READER_TRAD_KEY, getLang() === 'zh-Hant', READER_TRAD_EVENT);
  const [t, setT] = useState<TextDetail | null>(null);
  const tr = useT();
  /** 提要、时代说明的繁体、英文译本（简体界面为空，用原文） */
  const ttr = useItemTr('texts');
  useTitle(
    t && t.id === tid
      ? `${t.title_disambig ? `《${t.title}》（${t.title_disambig}）` : `《${t.title}》`}${t.title_alias ? tr('（又名《{t}》）', { t: t.title_alias }) : ''}${getLang() === 'en' ? ' · ' : ''}${tr('经目信息')} · ${tr('道藏')}`
      : null
  );
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const [findQ, setFindQ] = useState('');
  /** 在本经内检索：转到道藏检索结果，限这一部经 */
  const findInText = (e: FormEvent) => {
    e.preventDefault();
    const q = findQ.trim();
    if (q) navigate(`/daozang?q=${encodeURIComponent(q)}&text=${tid.toLowerCase()}`);
  };
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const citeRef = useRef<HTMLParagraphElement>(null);
  const [errataTarget, setErrataTarget] = useState<ErrataTarget | null>(null);
  const closeErrata = useCallback(() => setErrataTarget(null), []);
  const progress = useProgress()[tid];
  const allMarks = useBookmarks();
  const marks = useMemo(
    () => allMarks.filter((b) => b.tid === tid).sort((a, b) => a.juan - b.juan || a.block - b.block || a.frac - b.frac),
    [allMarks, tid]
  );

  // 离线：各卷是否已缓存、是否整部保存过；保存或移除后重新查
  const [cached, setCached] = useState<Set<number>>(new Set());
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);
  const [saveError, setSaveError] = useState('');
  const [rev, setRev] = useState(0);
  const used = useStorageEstimate([rev, t?.id]);
  const juans = useMemo(() => t?.volumes.map((v) => v.juan_no) ?? [], [t]);
  useEffect(() => {
    if (!t) return;
    let alive = true;
    Promise.all([cachedJuans(t.id, juans, trad), isSaved(t.id, trad)]).then(([c, s]) => {
      if (!alive) return;
      setCached(c);
      setSaved(s);
    });
    return () => {
      alive = false;
    };
  }, [t, juans, trad, rev]);
  const save = () => {
    if (!t) return;
    setSaveError('');
    setSaving(0);
    saveText(t.id, juans, trad, setSaving)
      .catch((e: Error) => setSaveError(tr('{err}，已存下的卷会保留，可稍后再试', { err: tr(e.message) })))
      .finally(() => {
        setSaving(null);
        setRev((r) => r + 1);
      });
  };
  const unsave = () => {
    if (t) removeSaved(t.id, juans, trad).finally(() => setRev((r) => r + 1));
  };

  useEffect(() => {
    let alive = true;
    setError('');
    api
      .text(tid, trad)
      .then((d) => alive && setT(d))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [tid, trad]);

  // 本经讳字：这部经里有讳字（经文中所见或讳字出处引到）时，链接到讳字页按这部经筛
  const [hz, setHz] = useState<HuiziText | null>(null);
  useEffect(() => {
    let alive = true;
    setHz(null);
    api
      .huiziTexts()
      .then((l) => alive && setHz(l.find((x) => x.text_id === tid) ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [tid]);

  // 相关：引到这部经的神仙圣诞、道史大事、道韵曲目；圣诞链到道历上最近的那一天（日历换算按需载入）
  const [rel, setRel] = useState<Related | null>(null);
  const [feastDays, setFeastDays] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    setRel(null);
    setFeastDays({});
    api
      .related(tid)
      .then(async (r) => {
        if (!alive) return;
        setRel(r);
        if (!r.shengdan.length) return;
        const { nextFeastDay, today, ymdOf } = await import('../lib/calendar');
        const now = today();
        const days: Record<string, string> = {};
        for (const x of r.shengdan) {
          const n = nextFeastDay(x, now);
          if (n === undefined) continue;
          const { y, m, d } = ymdOf(n);
          days[x.id] = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
        if (alive) setFeastDays(days);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [tid]);

  if (error) return <LoadError message={error} />;
  if (!t || t.id !== tid) return <InfoSkeleton />;

  const read = (juan: number) => `/daozang/${t.id.toLowerCase()}/${juan}`;
  const first = t.volumes[0]?.juan_no ?? 1;
  const chars = t.volumes.reduce((a, v) => a + (v.chars ?? 0), 0);
  const group = groupOf(t);
  const category = [group, t.lei].filter((x): x is string => !!x).map(zhName).join(' · ');
  const authors = t.authors.map((a) => `${a.dynasty ? `〔${a.dynasty}〕` : ''}${a.name} ${a.role}`);
  const kr = t.source.digital.match(/KR\d[a-z]\d{4}/i)?.[0];
  const lic = licenseInfo(t.source.license);
  const url = `${location.origin}/daozang/${t.id.toLowerCase()}/info`;
  const citation = [
    `《${t.title}》`,
    authors.length ? `${tr('，')}${authors.join(tr('、'))}` : '',
    tr('。底本：{ed}。', { ed: t.source.base_edition }),
    kr
      ? tr('电子文本据漢籍リポジトリ {kr}，', { kr })
      : tr('电子文本：{src}，', { src: t.source.digital.replace(/https?:\/\/\S+/g, '').replace(/[：:\s]+$/, '') }),
    tr('经「守藏室」整理{lic}，{url}。', { lic: lic.url ? tr('（{l}）', { l: lic.label.replace(/（.*）/, '') }) : '', url }),
  ].join('');
  // 复制不成（浏览器不许、非安全连接等）：替读者选中引用文字，提示手动复制
  const copyFallback = () => {
    const el = citeRef.current;
    const sel = window.getSelection();
    if (el && sel) {
      const r = document.createRange();
      r.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    setCopyFailed(true);
  };
  const copy = () => {
    setCopyFailed(false);
    if (!navigator.clipboard) return copyFallback();
    navigator.clipboard.writeText(citation).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }, copyFallback);
  };

  const facts: [string, string][] = [
    [tr('部类'), category || '—'],
    [tr('朝代'), t.dynasty ? zhName(t.dynasty) : tr('不详')],
    ...(t.dynasty_note ? ([[tr('时代说明'), ttr[t.id]?.dynasty_note ?? t.dynasty_note]] as [string, string][]) : []),
    [
      tr('编号'),
      [t.dz_no != null ? tr('《道藏》DZ {n}', { n: t.dz_no }) : '', tr('本站 {id}', { id: t.id }), kr ? `漢籍リポジトリ ${kr}` : '']
        .filter(Boolean)
        .join(tr('；')),
    ],
    [tr('卷数'), tr('{n} 卷', { n: t.volumes.length })],
    [tr('字数'), wan(chars)],
    [tr('原文'), `${cap(t.script === 'trad' ? tr('繁体') : tr('简体'))}${tr('；')}${tr(PUNCT_NAME[t.punctuation])}`],
  ];

  return (
    <article className="mx-auto max-w-3xl animate-fade-in pb-10">
      <nav className="mb-4 flex items-center gap-1 text-sm text-ink-soft">
        <Link to={read(progress?.juan ?? first)} className="inline-flex items-center gap-1 hover:text-cinnabar">
          <ArrowLeft className="size-4" />
          {tr('返回阅读')}
        </Link>
        <span className="mx-1">·</span>
        <Link to="/daozang" className="hover:text-cinnabar">
          {tr('道藏')}
        </Link>
        <span>›</span>
        <span>{group}</span>
      </nav>

      <header className="card px-5 py-6 text-center">
        <div className="mb-1 text-xs tracking-widest text-gold">{tr('经目信息')}</div>
        <h1 className="font-kai text-2xl tracking-title sm:text-3xl">{t.title}</h1>
        {t.title_alt.length > 0 && <div className="mt-1 text-sm text-ink-soft">{tr('又名：')}{t.title_alt.join(tr('、'))}</div>}
        {authors.length > 0 && <div className="mt-1 text-sm text-ink-soft">{authors.join('　')}</div>}
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {/* 读过的：「继续阅读」是主按钮，另给一个次一等的「从头读」；没读过的只有「开始阅读」 */}
          {progress ? (
            <>
              <Link {...readingLink(progress)} className="btn btn-primary px-4">
                <History className="size-4" />
                {tr('继续阅读：')}
                {progress.volTitle} · {whereIn(progress)}
              </Link>
              <Link to={read(first)} className="btn px-4">
                <BookOpenText className="size-4" />
                {tr('从头读')}
              </Link>
            </>
          ) : (
            <Link to={read(first)} className="btn btn-primary px-4 tracking-widest">
              <BookOpenText className="size-4" />
              {tr('开始阅读')}
            </Link>
          )}
          <button
            type="button"
            onClick={() =>
              setErrataTarget({
                scope: 'text',
                textId: t.id,
                textTitle: t.title,
                script: trad ? 'trad' : 'simp',
              })
            }
            className="btn px-3"
          >
            <Flag className="size-4" />
            {tr('勘误')}
          </button>
        </div>
      </header>

      <section className="card mt-4 px-5 py-4">
        {/* 短的字段两栏并排，长的（如编号）占整行 */}
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k} className={`flex gap-3 ${v.length > 20 ? 'sm:col-span-2' : ''}`}>
              <dt className="min-w-[4em] shrink-0 text-ink-soft">{k}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
          {hz && (
            <div className="flex gap-3">
              <dt className="min-w-[4em] shrink-0 text-ink-soft">{tr('讳字')}</dt>
              <dd>
                <Link to={`/huizi?text=${t.id}`} className="text-cinnabar hover:underline">
                  {tr('本经讳字 {n} 个', { n: hz.count })}
                </Link>
              </dd>
            </div>
          )}
        </dl>
        {t.summary && <p className="mt-4 border-t border-line pt-3 text-sm leading-relaxed">{ttr[t.id]?.summary ?? t.summary}</p>}
      </section>

      <form onSubmit={findInText} role="search" className="relative mt-4">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-soft" />
        <input
          value={findQ}
          onChange={(e) => setFindQ(e.target.value)}
          placeholder={tr('在本经内检索')}
          aria-label={tr('在本经内检索')}
          className="field w-full py-2 pr-20 pl-9"
        />
        <button
          type="submit"
          className="absolute top-1 right-1 bottom-1 rounded bg-cinnabar px-3 text-sm tracking-widest text-paper hover:opacity-90"
        >
          {tr('检索')}
        </button>
      </form>

      <Section title={tr('卷目（{n} 卷）', { n: t.volumes.length })}>
        <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4">
          {t.volumes.map((v) => (
            <li key={v.juan_no}>
              <Link
                to={read(v.juan_no)}
                className={`flex items-baseline justify-between gap-2 rounded border px-2 py-1 text-sm hover:border-cinnabar hover:text-cinnabar ${
                  progress?.juan === v.juan_no ? 'border-cinnabar' : 'border-line'
                }`}
                title={progress?.juan === v.juan_no ? tr('上次读到这一卷') : undefined}
              >
                <span className="truncate">{v.title}</span>
                <span className="shrink-0 text-xs text-ink-soft tabular-nums">
                  {cached.has(v.juan_no) && (
                    <span className="mr-1 inline-block size-1.5 rounded-full bg-gold align-middle" title={tr('可离线阅读')} />
                  )}
                  {(v.chars ?? 0).toLocaleString()}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-xs text-ink-soft">
          {tr('卷名后为该卷字数')}
          {cached.size > 0 && tr('；带圆点的卷可离线阅读')}
          {tr('。')}
        </p>
      </Section>

      {rel && (rel.shengdan.length > 0 || rel.daoshi.length > 0 || rel.audio.length > 0) && (
        <Section title={tr('相关')}>
          <dl className="grid gap-y-2 text-sm">
            {rel.shengdan.length > 0 && (
              <RelatedRow label={tr('圣诞')}>
                {rel.shengdan.map((x) => (
                  <Link key={x.id} to={feastDays[x.id] ? `/daoli?d=${feastDays[x.id]}` : '/daoli'} className="text-cinnabar hover:underline">
                    {feastName(x)} · {x.name}
                  </Link>
                ))}
              </RelatedRow>
            )}
            {rel.daoshi.length > 0 && (
              <RelatedRow label={tr('道史')} stack>
                {rel.daoshi.map((x) => (
                  <Link key={x.id} to={`/daoshi?p=${x.period}&open=${x.id}`} className="text-cinnabar hover:underline">
                    {x.periodName} · {x.year} · {x.title}
                  </Link>
                ))}
              </RelatedRow>
            )}
            {rel.audio.length > 0 && (
              <RelatedRow label={tr('道韵')}>
                {rel.audio.map((x) => (
                  <Link key={x.id} to={`/audio?id=${x.id}`} className="text-cinnabar hover:underline">
                    {x.title}
                  </Link>
                ))}
              </RelatedRow>
            )}
          </dl>
        </Section>
      )}

      <Section title={tr('离线阅读')}>
        {!offlineSupported() ? (
          <p className="text-sm text-ink-soft">{tr('此浏览器不支持离线保存。')}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              {saving !== null ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-ink-soft">
                  <Loader2 className="size-4 animate-spin" />
                  {tr('正在保存 {a} / {b} 卷…', { a: saving, b: t.volumes.length })}
                </span>
              ) : saved ? (
                <>
                  <span className="inline-flex items-center gap-1.5 text-sm text-cinnabar">
                    <Check className="size-4" />
                    {tr('已离线保存全部 {n} 卷', { n: t.volumes.length })}
                  </span>
                  <button
                    onClick={unsave}
                    className="btn btn-sm"
                  >
                    {tr('移除')}
                  </button>
                </>
              ) : (
                <button
                  onClick={save}
                  className="btn btn-accent px-4"
                >
                  <Download className="size-4" />
                  {tr('离线保存全部 {n} 卷（{c}）', { n: t.volumes.length, c: wan(chars) })}
                </button>
              )}
            </div>
            {saveError && <p className="mt-1.5 text-sm text-cinnabar">{saveError}</p>}
            <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">
              {tn('现已可离线阅读 {a} / {b} 卷，保存的是当前的{script}字形。缓存与清除的规则见 {link}。', {
                a: cached.size,
                b: t.volumes.length,
                script: trad ? tr('繁体') : tr('简体'),
                link: (
                  <Link to="/about#offline" className="underline underline-offset-2 hover:text-cinnabar">
                    {tr('关于本站')}
                  </Link>
                ),
              })}
              {used != null && used >= 104858 && ` ${tr('本站在此浏览器中已用约 {n} MB。', { n: (used / 1048576).toFixed(1) })}`}
            </p>
          </>
        )}
      </Section>

      {marks.length > 0 && (
        <Section title={tr('书签（{n}）', { n: marks.length })}>
          <ul className="space-y-1.5">
            {marks.map((b) => (
              <li key={b.id}>
                <Link {...readingLink(b)} className="flex items-baseline gap-2 text-sm hover:text-cinnabar">
                  <Bookmark className="size-3.5 shrink-0 self-center text-cinnabar" />
                  <span className="shrink-0 text-xs text-ink-soft">{b.volTitle}</span>
                  <span className="truncate font-text">{b.excerpt || tr('（卷首）')}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={tr('出处与许可')}>
        <div className="space-y-1 text-sm leading-relaxed">
          <SourceLines source={t.source} />
        </div>
      </Section>

      <Section title={tr('引用格式')}>
        <div className="flex items-start gap-2 card px-3 py-2">
          <p ref={citeRef} className="min-w-0 flex-1 text-sm leading-relaxed [overflow-wrap:anywhere]">{citation}</p>
          <button
            onClick={copy}
            className="btn btn-sm shrink-0"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? tr('已复制') : tr('复制')}
          </button>
        </div>
        {copyFailed && (
          <p role="status" className="mt-1.5 text-xs text-cinnabar">
            {tr('没能自动复制：已替你选中引用文字，请手动复制。')}
          </p>
        )}
      </Section>

      <ErrataModal target={errataTarget} onClose={closeErrata} />
    </article>
  );
}

const LUNAR_MONTHS = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const LUNAR_DAY_TENS = ['初', '十', '廿', '三'];
/** 圣诞的日子：节气名，或「正月初九」 */
function feastName(x: { term?: string; month?: number; day?: number }) {
  if (x.term) return x.term;
  const d = x.day ?? 1;
  const digits = '一二三四五六七八九十';
  const day = d === 10 ? '初十' : d === 20 ? '二十' : d === 30 ? '三十' : LUNAR_DAY_TENS[Math.floor(d / 10)] + digits[(d % 10) - 1];
  return `${LUNAR_MONTHS[(x.month ?? 1) - 1]}月${day}`;
}

/** 相关的一行：短的（圣诞、道韵）并排换行，长的（道史大事）一条一行 */
function RelatedRow({ label, stack, children }: { label: string; stack?: boolean; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-[4em] shrink-0 text-ink-soft">{label}</dt>
      <dd className={`flex min-w-0 gap-x-4 gap-y-1 [overflow-wrap:anywhere] ${stack ? 'flex-col items-start' : 'flex-wrap'}`}>{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8 border-t border-line pt-5">
      <h2 className="mb-3 font-kai text-xl tracking-title">{title}</h2>
      {children}
    </section>
  );
}
