import { LoadError } from '../components/LoadError';
import { InfoSkeleton } from '../components/Skeleton';
import { ArrowLeft, Bookmark, BookOpenText, Check, Copy, Download, Flag, History, Loader2, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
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

const PUNCT_NAME = { modern: '新式标点', judou: '句读', none: '白文（无标点）' } as const;

const wan = (n: number) => (n >= 10000 ? `约 ${Number((n / 10000).toFixed(n >= 100000 ? 0 : 1))} 万字` : `${n.toLocaleString()} 字`);

/**
 * 经目信息页 /daozang/{编号}/info：一部经的基本信息、卷目（各卷字数）、出处与许可、引用格式，
 * 以及本浏览器中的阅读进度与书签。字形跟随阅读页的简繁设置。
 */
export default function TextInfo() {
  const tid = useParams<{ tid: string }>().tid?.toUpperCase() ?? '';
  const [trad] = usePersistentState('dao-reader-trad', false);
  const [t, setT] = useState<TextDetail | null>(null);
  useTitle(
    t && t.id === tid
      ? `${t.title_disambig ? `《${t.title}》（${t.title_disambig}）` : `《${t.title}》`}${t.title_alias ? `（又名《${t.title_alias}》）` : ''}经目信息 · 道藏`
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
      .catch((e: Error) => setSaveError(`${e.message}，已存下的卷会保留，可稍后再试`))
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
  const category = [group, t.lei].filter(Boolean).join(' · ');
  const authors = t.authors.map((a) => `${a.dynasty ? `〔${a.dynasty}〕` : ''}${a.name} ${a.role}`);
  const kr = t.source.digital.match(/KR\d[a-z]\d{4}/i)?.[0];
  const lic = licenseInfo(t.source.license);
  const url = `${location.origin}/daozang/${t.id.toLowerCase()}/info`;
  const citation = [
    `《${t.title}》`,
    authors.length ? `，${authors.join('、')}` : '',
    `。底本：${t.source.base_edition}。`,
    kr ? `电子文本据漢籍リポジトリ ${kr}，` : `电子文本：${t.source.digital.replace(/https?:\/\/\S+/g, '').replace(/[：:\s]+$/, '')}，`,
    `经「守藏室」整理${lic.url ? `（${lic.label.replace(/（.*）/, '')}）` : ''}，${url}。`,
  ].join('');
  const copy = () => {
    navigator.clipboard?.writeText(citation).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => undefined
    );
  };

  const facts: [string, string][] = [
    ['部类', category || '—'],
    ['朝代', t.dynasty ?? '不详'],
    ...(t.dynasty_note ? ([['时代说明', t.dynasty_note]] as [string, string][]) : []),
    ['编号', [t.dz_no != null ? `《道藏》DZ ${t.dz_no}` : '', `本站 ${t.id}`, kr ? `漢籍リポジトリ ${kr}` : ''].filter(Boolean).join('；')],
    ['卷数', `${t.volumes.length} 卷`],
    ['字数', wan(chars)],
    ['原文', `${t.script === 'trad' ? '繁体' : '简体'}；${PUNCT_NAME[t.punctuation]}`],
  ];

  return (
    <article className="mx-auto max-w-3xl animate-fade-in pb-10">
      <nav className="mb-4 flex items-center gap-1 text-sm text-ink-soft">
        <Link to={read(progress?.juan ?? first)} className="inline-flex items-center gap-1 hover:text-cinnabar">
          <ArrowLeft className="size-4" />
          返回阅读
        </Link>
        <span className="mx-1">·</span>
        <Link to="/daozang" className="hover:text-cinnabar">
          道藏
        </Link>
        <span>›</span>
        <span>{group}</span>
      </nav>

      <header className="card px-5 py-6 text-center">
        <div className="mb-1 text-xs tracking-widest text-gold">经目信息</div>
        <h1 className="font-kai text-2xl tracking-title sm:text-3xl">{t.title}</h1>
        {t.title_alt.length > 0 && <div className="mt-1 text-sm text-ink-soft">又名：{t.title_alt.join('、')}</div>}
        {authors.length > 0 && <div className="mt-1 text-sm text-ink-soft">{authors.join('　')}</div>}
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Link
            to={read(first)}
            className="btn btn-primary px-4 tracking-widest"
          >
            <BookOpenText className="size-4" />
            开始阅读
          </Link>
          {progress && (
            <Link
              {...readingLink(progress)}
              className="btn btn-accent px-4"
            >
              <History className="size-4" />
              继续阅读：{progress.volTitle} · {whereIn(progress)}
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
            勘误
          </button>
        </div>
      </header>

      <section className="card mt-4 px-5 py-4">
        {/* 短的字段两栏并排，长的（如编号）占整行 */}
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k} className={`flex gap-3 ${v.length > 20 ? 'sm:col-span-2' : ''}`}>
              <dt className="w-[4em] shrink-0 text-ink-soft">{k}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
          {hz && (
            <div className="flex gap-3">
              <dt className="w-[4em] shrink-0 text-ink-soft">讳字</dt>
              <dd>
                <Link to={`/huizi?text=${t.id}`} className="text-cinnabar hover:underline">
                  本经讳字 {hz.count} 个
                </Link>
              </dd>
            </div>
          )}
        </dl>
        {t.summary && <p className="mt-4 border-t border-line pt-3 text-sm leading-relaxed">{t.summary}</p>}
      </section>

      <form onSubmit={findInText} role="search" className="relative mt-4">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-soft" />
        <input
          value={findQ}
          onChange={(e) => setFindQ(e.target.value)}
          placeholder="在本经内检索"
          aria-label="在本经内检索"
          className="field w-full py-2 pr-20 pl-9"
        />
        <button
          type="submit"
          className="absolute top-1 right-1 bottom-1 rounded bg-cinnabar px-3 text-sm tracking-widest text-paper hover:opacity-90"
        >
          检索
        </button>
      </form>

      <Section title={`卷目（${t.volumes.length} 卷）`}>
        <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4">
          {t.volumes.map((v) => (
            <li key={v.juan_no}>
              <Link
                to={read(v.juan_no)}
                className={`flex items-baseline justify-between gap-2 rounded border px-2 py-1 text-sm hover:border-cinnabar hover:text-cinnabar ${
                  progress?.juan === v.juan_no ? 'border-cinnabar' : 'border-line'
                }`}
                title={progress?.juan === v.juan_no ? '上次读到这一卷' : undefined}
              >
                <span className="truncate">{v.title}</span>
                <span className="shrink-0 text-xs text-ink-soft tabular-nums">
                  {cached.has(v.juan_no) && (
                    <span className="mr-1 inline-block size-1.5 rounded-full bg-gold align-middle" title="可离线阅读" />
                  )}
                  {(v.chars ?? 0).toLocaleString()}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-xs text-ink-soft">
          卷名后为该卷字数{cached.size > 0 && '；带圆点的卷可离线阅读'}。
        </p>
      </Section>

      {rel && (rel.shengdan.length > 0 || rel.daoshi.length > 0 || rel.audio.length > 0) && (
        <Section title="相关">
          <dl className="grid gap-y-2 text-sm">
            {rel.shengdan.length > 0 && (
              <RelatedRow label="圣诞">
                {rel.shengdan.map((x) => (
                  <Link key={x.id} to={feastDays[x.id] ? `/daoli?d=${feastDays[x.id]}` : '/daoli'} className="text-cinnabar hover:underline">
                    {feastName(x)} · {x.name}
                  </Link>
                ))}
              </RelatedRow>
            )}
            {rel.daoshi.length > 0 && (
              <RelatedRow label="道史" stack>
                {rel.daoshi.map((x) => (
                  <Link key={x.id} to={`/daoshi?p=${x.period}&open=${x.id}`} className="text-cinnabar hover:underline">
                    {x.periodName} · {x.year} · {x.title}
                  </Link>
                ))}
              </RelatedRow>
            )}
            {rel.audio.length > 0 && (
              <RelatedRow label="道韵">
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

      <Section title="离线阅读">
        {!offlineSupported() ? (
          <p className="text-sm text-ink-soft">此浏览器不支持离线保存。</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              {saving !== null ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-ink-soft">
                  <Loader2 className="size-4 animate-spin" />
                  正在保存 {saving} / {t.volumes.length} 卷…
                </span>
              ) : saved ? (
                <>
                  <span className="inline-flex items-center gap-1.5 text-sm text-cinnabar">
                    <Check className="size-4" />
                    已离线保存全部 {t.volumes.length} 卷
                  </span>
                  <button
                    onClick={unsave}
                    className="btn btn-sm"
                  >
                    移除
                  </button>
                </>
              ) : (
                <button
                  onClick={save}
                  className="btn btn-accent px-4"
                >
                  <Download className="size-4" />
                  离线保存全部 {t.volumes.length} 卷（{wan(chars)}）
                </button>
              )}
            </div>
            {saveError && <p className="mt-1.5 text-sm text-cinnabar">{saveError}</p>}
            <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">
              现已可离线阅读 {cached.size} / {t.volumes.length} 卷，保存的是当前的{trad ? '繁体' : '简体'}字形。缓存与清除的规则见{' '}
              <Link to="/about#offline" className="underline underline-offset-2 hover:text-cinnabar">
                关于本站
              </Link>
              。
              {used != null && used >= 104858 && ` 本站在此浏览器中已用约 ${(used / 1048576).toFixed(1)} MB。`}
            </p>
          </>
        )}
      </Section>

      {marks.length > 0 && (
        <Section title={`书签（${marks.length}）`}>
          <ul className="space-y-1.5">
            {marks.map((b) => (
              <li key={b.id}>
                <Link {...readingLink(b)} className="flex items-baseline gap-2 text-sm hover:text-cinnabar">
                  <Bookmark className="size-3.5 shrink-0 self-center text-cinnabar" />
                  <span className="shrink-0 text-xs text-ink-soft">{b.volTitle}</span>
                  <span className="truncate font-text">{b.excerpt || '（卷首）'}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-ink-soft">书签只保存在本浏览器中。</p>
        </Section>
      )}

      <Section title="出处与许可">
        <div className="space-y-1 text-sm leading-relaxed">
          <SourceLines source={t.source} />
        </div>
      </Section>

      <Section title="引用格式">
        <div className="flex items-start gap-2 card px-3 py-2">
          <p className="min-w-0 flex-1 text-sm leading-relaxed [overflow-wrap:anywhere]">{citation}</p>
          <button
            onClick={copy}
            className="btn btn-sm shrink-0"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? '已复制' : '复制'}
          </button>
        </div>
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
