import { RotateCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { mailto } from '../lib/contact';
import { useTitle } from '../lib/useTitle';
import { msg, tn, useT } from '../i18n';

/** 取数据失败（如经不存在、网络断了）：说明原因，给「重试」与返回的路 */
export function LoadError({ message, back = { to: '/daozang', label: msg('回道藏') } }: { message: string; back?: { to: string; label: string } }) {
  const t = useT();
  const offline = typeof navigator !== 'undefined' && !navigator.onLine;
  /** 找不到（编号有误、已移走）：重试没用，不给「重试」 */
  const missing = /未找到|不存在/.test(message);
  // 标签页标题跟着说明白：找不到的写「页面不存在」（与服务器直出的 404 页一致），其余写「加载失败」
  useTitle(missing ? t('页面不存在') : t('加载失败'));
  return (
    <div role="alert" className="card mx-auto max-w-lg px-6 py-10 text-center">
      <p className="font-kai text-xl text-cinnabar">{t(message)}</p>
      <p className="mt-2 text-sm text-ink-soft">
        {offline
          ? t('当前离线：没保存过的内容要联网才能打开。')
          : missing
            ? t('网址里的编号可能有误，请从列表重新进入。')
            : (
              tn('可以重试一次；若一再出现，烦请{mail}。', {
                mail: (
                  <a href={mailto(`【载入失败】${location.pathname}`)} className="underline underline-offset-2 hover:text-cinnabar">
                    {t('来信告知')}
                  </a>
                ),
              })
            )}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {!missing && (
          <button onClick={() => location.reload()} className="btn btn-accent">
            <RotateCw className="size-4" />
            {t('重试')}
          </button>
        )}
        <Link to={back.to} className={missing ? 'btn btn-accent' : 'btn'}>
          {t(back.label)}
        </Link>
      </div>
    </div>
  );
}
