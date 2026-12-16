import groupsData from '../data/groups.json';
import { msg } from '../i18n';
/** 时长：不足一小时 m:ss，一小时以上 h:mm:ss */
export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return h ? `${h}:${m.toString().padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** 三洞四辅固定次序 */
export const BU_ORDER = ['洞真部', '洞玄部', '洞神部', '太玄部', '太平部', '太清部', '正一部'] as const;
/** 各部的短名（显示时 t()） */
export const BU_NOTE: Record<string, string> = {
  洞真部: msg('上清经系'),
  洞玄部: msg('灵宝经系'),
  洞神部: msg('三皇经系'),
  太玄部: msg('辅洞真'),
  太平部: msg('辅洞玄'),
  太清部: msg('辅洞神'),
  正一部: msg('通贯三洞'),
};

/**
 * 各分组的短注与代表经：道藏目录栏（展开一部时）与书架（抽出一本时）共用。
 * 数据在 data/groups.json（「关于本站」#groups 与服务器写给搜索引擎的 /about 正文也读它）。
 */
export const GROUP_INFO = groupsData.groups as unknown as Record<string, { short: string; picks: [id: string, title: string][] }>;

/** 一部经所在的目录分组（与后端 /api/catalog 一致：有部用部，否则用所属丛书） */
export const groupOf = (t: { bu: string | null; collection: string }) => t.bu ?? t.collection;
