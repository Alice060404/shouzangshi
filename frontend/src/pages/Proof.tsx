/**
 * 书影校字（只在开发服务器上有：npm run dev 后打开 /proof）
 *
 * 逐条看 docs/gaps/32-书影校字.csv 里的缺字（⬤、[缺]、□）：左边是三家本书影这一面，按源文件的行、字框出大致位置；
 * 右边是这一面的录文（同样竖排，缺字标红）与本站正文的上下文。认出的字填进「改为」，回车保存并跳到下一处，
 * 直接写回 CSV（vite.config 的 daoProof）。改进正文用 npm run proof:apply。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ASSET_BASE_URL } from '../lib/assets';
import { useTitle } from '../lib/useTitle';

type Row = Record<string, string>;
const KINDS = ['⬤', '[缺]', '□'] as const;
const MARKS = ['不辨', '非缺字', '原书亦缺'];

/** 涵芬楼本一面的版框在整叶图里的横向范围（a 面在右半、b 面在左半；按图宽的比例，量自三家本裁好的栏） */
const FACE_X = { a: [0.5, 0.94], b: [0.06, 0.49] } as const;
/** 版框上下（按图高的比例）与每行字数 */
const FACE_Y = [0.05, 0.98] as const;
const LINE_CHARS = 17;

function stateOf(r: Row) {
  if (r['状态'] === '已改') return '已改';
  return r['改为（填）']?.trim() ? '已填' : '待填';
}

/** 录文一行里第 col 字（小注两字一格；源文件的组字式 [車*莫] 算一字）在字符数组里的范围 [起, 止)，找不到为 null */
function cellRange(chars: string[], col: number): [number, number] | null {
  let pos = 0;
  let note = false;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '（' || ch === '）') {
      note = ch === '（';
      continue;
    }
    if (/[，。：、；？！]/.test(ch)) continue;
    const end = ch === '[' && chars.indexOf(']', i) > i ? chars.indexOf(']', i) + 1 : i + 1;
    if (Math.floor(pos) + 1 === col) return [i, end];
    pos += note ? 0.5 : 1;
    i = end - 1;
  }
  return null;
}

export default function Proof() {
  useTitle('书影校字');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') ?? '⬤';
  const show = params.get('show') ?? '待填';
  const textQ = params.get('text') ?? '';
  const key = params.get('k');

  const load = useCallback(async () => {
    const r = await fetch('/__proof/rows');
    const j = (await r.json()) as { head: string[]; rows: string[][]; error?: string };
    if (!r.ok) return setError(j.error ?? r.statusText);
    setRows(j.rows.map((cells) => Object.fromEntries(j.head.map((h, i) => [h, cells[i] ?? '']))));
  }, []);
  useEffect(() => {
    load().catch((e) => setError(String(e)));
  }, [load]);

  const list = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (kind === '全部' || r['类型'] === kind) &&
          (show === '全部' || stateOf(r) === show) &&
          (!textQ || r['本站编号'].toLowerCase().includes(textQ.toLowerCase()) || r['经名'].includes(textQ))
      ),
    [rows, kind, show, textQ]
  );
  // 当前这一处：网址里的 k；保存后它可能已不在筛选结果里（待填 → 已填），所以另记它在列表里的位置
  const [stick, setStick] = useState<Row | null>(null);
  const cur = (key && (list.find((r) => r['编号'] === key) ?? (stick?.['编号'] === key ? stick : null))) || list[0] || null;
  const idx = cur ? list.indexOf(cur) : -1;

  const set = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v === null ? p.delete(k) : p.set(k, v));
    setParams(p, { replace: true });
  };
  const go = (r: Row | undefined) => r && (setStick(r), set({ k: r['编号'] }));

  const [fix, setFix] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setFix(cur?.['改为（填）'] ?? '');
    setNote(cur?.['备注（填）'] ?? '');
    setMsg('');
    input.current?.focus();
    input.current?.select();
  }, [cur?.['编号']]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (value: string, next = true) => {
    if (!cur) return;
    const r = await fetch('/__proof/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: cur['编号'], fix: value, note }),
    });
    const j = (await r.json()) as { error?: string };
    if (!r.ok) return setMsg(j.error ?? '保存失败');
    const updated = { ...cur, '改为（填）': value.trim(), '备注（填）': note.trim() };
    setRows((rs) => rs?.map((x) => (x['编号'] === cur['编号'] ? updated : x)) ?? rs);
    // 下一处：取保存前列表里的下一条（保存后这一条可能被筛掉）
    if (next) go(list[idx + 1] ?? list[idx - 1]);
    else setStick(updated);
  };

  if (error) return <p className="py-16 text-center text-cinnabar">{error}</p>;
  if (!rows) return <p className="py-16 text-center text-ink-soft">载入清单……</p>;

  const count = (k: string, s: string) => rows.filter((r) => (k === '全部' || r['类型'] === k) && (s === '全部' || stateOf(r) === s)).length;

  return (
    <div className="mx-auto max-w-7xl py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <h1 className="font-kai text-xl">书影校字</h1>
        <div className="flex gap-1">
          {[...KINDS, '全部'].map((k) => (
            <button key={k} className={`btn btn-sm ${k === kind ? 'btn-accent' : ''}`} onClick={() => set({ kind: k, k: null })}>
              {k} <span className="opacity-70">{count(k, show)}</span>
            </button>
          ))}
        </div>
        <div className="flex gap-1">
          {['待填', '已填', '已改', '全部'].map((s) => (
            <button key={s} className={`btn btn-sm ${s === show ? 'btn-accent' : ''}`} onClick={() => set({ show: s, k: null })}>
              {s} <span className="opacity-70">{count(kind, s)}</span>
            </button>
          ))}
        </div>
        <input
          className="w-40 rounded border border-line bg-paper px-2 py-1"
          placeholder="经号或经名"
          value={textQ}
          onChange={(e) => set({ text: e.target.value || null, k: null })}
        />
        <span className="text-ink-soft">
          {list.length ? `${idx + 1} / ${list.length}` : '没有符合的条目'}
        </span>
        <span className="ml-auto text-xs text-ink-soft">填好后运行 npm run proof:apply 改进正文</span>
      </div>

      {cur && (
        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <FaceImage row={cur} />
          <div className="min-w-0 space-y-4">
            <div className="rounded border border-line p-3 text-sm">
              <div className="font-kai text-lg">
                {cur['经名']} · {cur['卷']}
              </div>
              <div className="mt-1 text-ink-soft">
                {cur['本站编号']} · 叶面 {cur['叶面']}
                {cur['行'] ? ` · 第 ${cur['行']} 行第 ${cur['字']} 字` : ' · 源文件里没找到这一处，看整面'}
                {' · '}
                <a className="underline underline-offset-2 hover:text-cinnabar" href={cur['网址'].replace(/^https?:\/\/[^/]+/, '')} target="_blank" rel="noreferrer">
                  阅读页
                </a>
              </div>
              <p className="mt-3 break-all font-serif text-base leading-relaxed">
                {cur['上下文（【】为该字）'].split(/(【[^】]*】)/).map((s, i) =>
                  s.startsWith('【') ? (
                    <mark key={i} className="rounded bg-cinnabar/15 px-0.5 text-cinnabar">
                      {s.slice(1, -1)}
                    </mark>
                  ) : (
                    <span key={i}>{s}</span>
                  )
                )}
              </p>
            </div>

            <form
              className="rounded border border-line p-3 text-sm"
              onSubmit={(e) => {
                e.preventDefault();
                void save(fix);
              }}
            >
              <label className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-ink-soft">改为</span>
                <input
                  ref={input}
                  className="w-28 rounded border border-line bg-paper px-2 py-1 text-center font-serif text-2xl"
                  value={fix}
                  onChange={(e) => setFix(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'PageDown') (e.preventDefault(), go(list[idx + 1]));
                    if (e.key === 'PageUp') (e.preventDefault(), go(list[idx - 1]));
                  }}
                />
                <button type="submit" className="btn btn-accent">
                  保存，下一处
                </button>
              </label>
              <div className="mt-2 flex flex-wrap gap-1 pl-12">
                {MARKS.filter((m) => m !== '原书亦缺' || cur['类型'] === '□').map((m) => (
                  <button key={m} type="button" className="btn btn-sm" onClick={() => void save(m)}>
                    {m}
                  </button>
                ))}
              </div>
              <label className="mt-2 flex items-center gap-2">
                <span className="w-10 shrink-0 text-ink-soft">备注</span>
                <input className="min-w-0 flex-1 rounded border border-line bg-paper px-2 py-1" value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              <div className="mt-2 flex items-center gap-2 pl-12">
                <button type="button" className="btn btn-sm" disabled={idx <= 0} onClick={() => go(list[idx - 1])}>
                  上一处
                </button>
                <button type="button" className="btn btn-sm" disabled={idx >= list.length - 1} onClick={() => go(list[idx + 1])}>
                  跳过
                </button>
                <span className="text-xs text-ink-soft">回车保存；PageUp / PageDown 翻条目</span>
              </div>
              {cur['状态'] === '已改' && <p className="mt-2 text-malachite">已改进正文（{cur['改为（填）']}）</p>}
              {msg && <p className="mt-2 text-cinnabar">{msg}</p>}
              <p className="mt-2 text-xs text-ink-soft">
                填一个字，Unicode 没有的写组字式如 [⿰木咅]；看不清选「不辨」，原是圈号等、不是缺字选「非缺字」
                {cur['类型'] === '□' ? '，书影上也是空的选「原书亦缺」' : ''}。
              </p>
            </form>

            <FaceText row={cur} />
          </div>
        </div>
      )}
    </div>
  );
}

/** 书影这一面，按行、字框出大致位置；可放大 */
function FaceImage({ row }: { row: Row }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [hdFailed, setHdFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const face = row['叶面'].endsWith('b') ? 'b' : 'a';
  const src = `${ASSET_BASE_URL}/scans/${row['书影']}`;
  const hd = src.replace(/\/([^/]+)$/, '/hd/$1');
  const useHd = zoom > 1 && !hdFailed;
  useEffect(() => {
    setSize(null);
    setHdFailed(false);
  }, [src]);

  const lines = Number(row['本面行数']) || 10;
  const line = Number(row['行']);
  const col = Number(row['字']);
  const canBox = line > 0 && col > 0 && lines <= 12;
  // 框的位置（按这一面的宽高比例）
  const [x0, x1] = FACE_X[face].map((x) => (face === 'a' ? (x - 0.5) / 0.5 : x / 0.5));
  const cw = (x1 - x0) / lines;
  const rh = (FACE_Y[1] - FACE_Y[0]) / LINE_CHARS;
  const left = x1 - line * cw;
  const top = FACE_Y[0] + (col - 1) * rh;

  useEffect(() => {
    // 放大后把框滚到视野中间
    const el = box.current;
    const sc = scroller.current;
    if (!el || !sc) return;
    sc.scrollTo({ left: el.offsetLeft - sc.clientWidth / 2 + el.offsetWidth / 2, top: el.offsetTop - sc.clientHeight / 2 });
  }, [zoom, size, row['编号']]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="min-w-0">
      <div ref={scroller} className="max-h-[80vh] overflow-auto rounded border border-line bg-white">
        <div
          className="relative overflow-hidden"
          style={{ width: `${zoom * 100}%`, aspectRatio: size ? `${size.w / 2} / ${size.h}` : '1 / 1' }}
        >
          <img
            src={useHd ? hd : src}
            alt={`${row['经名']} ${row['叶面']}`}
            className="absolute top-0 h-full max-w-none"
            style={{ width: '200%', left: face === 'a' ? '-100%' : '0' }}
            onLoad={(e) => !size && setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => useHd && setHdFailed(true)}
          />
          {canBox && (
            <div
              ref={box}
              className="pointer-events-none absolute rounded-sm border-2 border-cinnabar bg-cinnabar/10"
              style={{
                left: `${(left - cw * 0.15) * 100}%`,
                width: `${cw * 1.3 * 100}%`,
                top: `${(top - rh * 0.6) * 100}%`,
                height: `${rh * 2.2 * 100}%`,
              }}
            />
          )}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        {[1, 2, 3].map((z) => (
          <button key={z} className={`btn btn-sm ${z === zoom ? 'btn-accent' : ''}`} onClick={() => setZoom(z)}>
            {z}×
          </button>
        ))}
        <span className="text-xs text-ink-soft">
          三家本 {row['叶面']}（{face === 'a' ? '右半叶' : '左半叶'}）{canBox ? '，框是按行、字估的大致位置' : '，这一面行款不齐，没有框'}
          {useHd ? '，高清图' : ''}
        </span>
      </div>
    </div>
  );
}

/** 这一面的录文，竖排、从右往左，缺字所在格标红 */
function FaceText({ row }: { row: Row }) {
  const lines = row['本面录文（／分行）'] ? row['本面录文（／分行）'].split('／') : [];
  if (!lines.length) return null;
  const line = Number(row['行']);
  const col = Number(row['字']);
  return (
    <div className="rounded border border-line p-3">
      <div className="mb-2 text-xs text-ink-soft">源文件这一面的录文（每行即底本一行，小注在（）里）</div>
      <div className="max-h-[22rem] overflow-x-auto font-serif text-base leading-[1.9]" style={{ writingMode: 'vertical-rl' }}>
        {lines.map((l, i) => {
          const chars = [...l];
          const at = i + 1 === line ? cellRange(chars, col) : null;
          return (
            <div key={i} className={`${i + 1 === line ? 'bg-mark/40' : ''} min-h-[1em] whitespace-pre`}>
              {!at
                ? l || ' '
                : [chars.slice(0, at[0]).join(''), chars.slice(at[0], at[1]).join(''), chars.slice(at[1]).join('')].map((s, j) =>
                    j === 1 ? (
                      <span key={j} className="font-bold text-cinnabar">
                        {s}
                      </span>
                    ) : (
                      <span key={j}>{s}</span>
                    )
                  )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
