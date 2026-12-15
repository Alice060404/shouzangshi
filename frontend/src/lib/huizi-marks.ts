/**
 * 阅读页标讳字用的对照表：经文里的写法（讳字本身或「[组字式]」）→ 讳字条目。
 * 全站只取一次讳字列表（几十条），各卷共用。
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import type { Huizi } from './types';

export interface HuiziMarks {
  /** 写法 → 条目；组字式的键带方括号，与经文 raw 的写法一致 */
  byMark: Map<string, Huizi>;
  /** 匹配文字里讳字的正则（只含单字的写法）；没有时为 null */
  charRe: RegExp | null;
}

let loading: Promise<HuiziMarks> | null = null;

function build(list: Huizi[]): HuiziMarks {
  const byMark = new Map(list.flatMap((h) => h.marks.map((m) => [m, h] as const)));
  const chars = [...byMark.keys()].filter((m) => !m.startsWith('['));
  return { byMark, charRe: chars.length ? new RegExp(`(${chars.join('|')})`, 'u') : null };
}

/** 某一卷用的对照表：去掉在这一卷里同字不作讳用的讳（occ_skip） */
export function marksFor(m: HuiziMarks, textId: string, juan: number): HuiziMarks {
  const all = [...new Set(m.byMark.values())];
  const keep = all.filter((h) => !h.occ_skip?.some((k) => k.text_id === textId && (k.juan == null || k.juan === juan)));
  return keep.length === all.length ? m : build(keep);
}

function load(): Promise<HuiziMarks> {
  loading ??= api
    .huizi()
    .then(build)
    .catch(() => {
      loading = null; // 取不到就不标，下次再试
      return { byMark: new Map(), charRe: null };
    });
  return loading;
}

/** 讳字对照表；还没取到时为 undefined */
export function useHuiziMarks(): HuiziMarks | undefined {
  const [marks, setMarks] = useState<HuiziMarks>();
  useEffect(() => {
    let alive = true;
    void load().then((m) => alive && setMarks(m));
    return () => {
      alive = false;
    };
  }, []);
  return marks;
}
