import { Download, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { exportReading, importReading } from '../lib/reading';

/**
 * 阅读进度与书签的导出、导入（只存在本浏览器里，换设备或清浏览器数据前可先备份）。
 * 首页「继续阅读」下与「关于本站 · 离线阅读」各放一处；说明写在「关于本站」。
 */
export function ReadingBackup({ canExport = true, className = '' }: { canExport?: boolean; className?: string }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const doExport = () => {
    const url = URL.createObjectURL(new Blob([exportReading()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `守藏室-阅读进度与书签-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg({ ok: true, text: '已导出' });
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('文件太大，不是本站导出的备份');
      const r = importReading(await file.text());
      setMsg({
        ok: true,
        text: r.progress || r.bookmarks ? `已导入：进度 ${r.progress} 部、书签 ${r.bookmarks} 条` : '没有新的进度或书签，本机已是最新',
      });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : '导入失败' });
    }
  };

  const btn = 'inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-paper-2 hover:text-cinnabar';
  return (
    <div className={`flex flex-wrap items-center gap-x-1 gap-y-1 text-xs text-ink-soft ${className}`}>
      {canExport && (
        <button type="button" onClick={doExport} className={btn} title="把阅读进度与书签存成一个文件">
          <Download className="size-3.5" />
          导出进度与书签
        </button>
      )}
      <button type="button" onClick={() => fileRef.current?.click()} className={btn} title="从导出的文件恢复，与本机已有的合并">
        <Upload className="size-3.5" />
        导入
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
