import { Download, Upload } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent } from 'react';
import { exportReading, importReading } from '../lib/reading';
import { useT } from '../i18n';

/**
 * 阅读进度与书签的导出、导入（只存在本浏览器里，换设备或清浏览器数据前可先备份）。
 * 首页「继续阅读」下与「关于本站 · 离线阅读」各放一处；说明写在「关于本站」。
 */
export function ReadingBackup({ canExport = true, className = '' }: { canExport?: boolean; className?: string }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const t = useT();
  const labelId = useId();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const doExport = () => {
    const url = URL.createObjectURL(new Blob([exportReading()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${t('守藏室-阅读进度与书签')}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg({ ok: true, text: t('已导出') });
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error(t('文件太大，不是本站导出的备份'));
      const r = importReading(await file.text());
      setMsg({
        ok: true,
        text:
          r.progress || r.bookmarks
            ? t('已导入：进度 {p} 部、书签 {b} 条', { p: r.progress, b: r.bookmarks })
            : t('没有新的进度或书签，本机已是最新'),
      });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? t(err.message) : t('导入失败') });
    }
  };

  const btn = 'inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-paper-2 hover:text-cinnabar';
  return (
    // 「进度与书签」作两个按钮共用的说明放在前头，按钮都只写两个字，一样长
    <div role="group" aria-labelledby={labelId} className={`flex flex-wrap items-center gap-x-1 gap-y-1 text-xs text-ink-soft ${className}`}>
      <span id={labelId} className="mr-1">
        {t('进度与书签')}
      </span>
      {canExport && (
        <button type="button" onClick={doExport} className={btn} title={t('把阅读进度与书签存成一个文件')}>
          <Download className="size-3.5" />
          {t('导出')}
        </button>
      )}
      <button type="button" onClick={() => fileRef.current?.click()} className={btn} title={t('从导出的文件恢复，与本机已有的合并')}>
        <Upload className="size-3.5" />
        {t('导入')}
      </button>
      <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={onFile} />
      {msg && (
        <span role="status" className={msg.ok ? 'text-ink-soft' : 'text-cinnabar'}>
          {msg.text}
        </span>
      )}
    </div>
  );
}
