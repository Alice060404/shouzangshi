/**
 * 字图（数据规范 §8）：`glyphs/gXXXXXX.svg`，`glyphs/index.json` 登记字图编号 → 组字式。
 *
 * - 正文里的组字式 `[⿰木咅]` 在 index.json 里有字图时显示字图，没有时照旧显示部件。
 * - SVG 用 fetch 取（静态资源域名须允许跨域，与字体相同），只取出其中 `<path d>` 画成内联 SVG：
 *   字形随文字颜色（夜间模式、检索高亮）变化，也不会执行文件里的任何其他内容。
 * - index.json 在页面上第一次遇到组字式时才取，全站只取一次；每个字图也只取一次。
 */
import { useEffect, useState } from 'react';
import { assetUrl } from './assets';

export interface GlyphShape {
  viewBox: string;
  paths: string[];
}

let indexPromise: Promise<Map<string, string>> | null = null;
let indexMap: Map<string, string> | null = null;

/** 组字式 → 字图编号（取不到 index.json 时为空表） */
export function loadGlyphIndex(): Promise<Map<string, string>> {
  indexPromise ??= fetch(assetUrl('glyphs/index.json'))
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, string>>) : {}))
    .catch(() => ({}) as Record<string, string>)
    .then((obj) => {
      const m = new Map<string, string>();
      for (const [gid, ids] of Object.entries(obj)) if (/^g\d{6}$/.test(gid) && !m.has(ids)) m.set(ids, gid);
      indexMap = m;
      return m;
    });
  return indexPromise;
}

const shapes = new Map<string, Promise<GlyphShape | null>>();
const shapeDone = new Map<string, GlyphShape | null>();

export function parseGlyphSvg(text: string): GlyphShape | null {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.nodeName !== 'svg') return null;
  const paths = [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d') ?? '').filter(Boolean);
  if (!paths.length) return null;
  const viewBox = /^[\d.\s-]+$/.test(svg.getAttribute('viewBox') ?? '') ? svg.getAttribute('viewBox')! : '0 0 200 200';
  return { viewBox, paths };
}

export function loadGlyph(gid: string): Promise<GlyphShape | null> {
  let p = shapes.get(gid);
  if (!p) {
    p = fetch(assetUrl(`glyphs/${gid}.svg`))
      .then((r) => (r.ok ? r.text() : null))
      .then((t) => (t ? parseGlyphSvg(t) : null))
      .catch(() => null)
      .then((s) => {
        shapeDone.set(gid, s);
        return s;
      });
    shapes.set(gid, p);
  }
  return p;
}

/** 组字式对应的字图编号：undefined = 还在取 index.json，null = 没有字图 */
export function useGlyphIdFor(ids: string): string | null | undefined {
  const [gid, setGid] = useState<string | null | undefined>(() => (indexMap ? (indexMap.get(ids) ?? null) : undefined));
  useEffect(() => {
    if (gid !== undefined) return;
    let live = true;
    loadGlyphIndex().then((m) => live && setGid(m.get(ids) ?? null));
    return () => {
      live = false;
    };
  }, [ids, gid]);
  return gid;
}

/** 字图字形：undefined = 加载中，null = 取不到 */
export function useGlyphShape(gid: string | null | undefined): GlyphShape | null | undefined {
  const [shape, setShape] = useState<GlyphShape | null | undefined>(() => (gid ? shapeDone.get(gid) : undefined));
  useEffect(() => {
    if (!gid) return;
    if (shapeDone.has(gid)) {
      setShape(shapeDone.get(gid));
      return;
    }
    let live = true;
    setShape(undefined);
    loadGlyph(gid).then((s) => live && setShape(s));
    return () => {
      live = false;
    };
  }, [gid]);
  return shape;
}
