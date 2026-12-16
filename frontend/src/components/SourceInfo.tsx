import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { licenseInfo } from '../lib/license';
import type { TextMeta } from '../lib/types';
import { useT } from '../i18n';

/** 本站录入的经文（npm run books:convert 写的 source.digital） */
export const SELF_ENTERED = /自行录入/;

/** 文字中的网址变为链接 */
export function Linkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s；，。）)]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-cinnabar">
            {p}
          </a>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        )
      )}
    </>
  );
}

/**
 * 出处与许可（署名类许可要求注明来源、许可与所做修改）：底本、电子文本、许可、修改说明。
 * 阅读页每卷末尾与经目信息页共用。
 */
export function SourceLines({ source }: { source: TextMeta['source'] }) {
  const lic = licenseInfo(source.license);
  const t = useT();
  return (
    <>
      <div>
        {t('底本：')}
        {source.base_edition}　{t('电子文本：')}
        <Linkify text={source.digital} />
      </div>
      <div>
        {t('许可：')}
        {lic.url ? (
          <a href={lic.url} target="_blank" rel="noopener noreferrer license" className="underline underline-offset-2 hover:text-cinnabar">
            {t(lic.label)}
          </a>
        ) : (
          t(lic.label)
        )}
        {lic.shareAlike && (SELF_ENTERED.test(source.digital) ? t('。本站录入、整理的文本以该许可提供。') : t('。本站据此转换、整理的文本同样以该许可提供。'))}
      </div>
      {source.notes && (
        <div>
          <Linkify text={source.notes} />
        </div>
      )}
      <div>
        <Link to="/about#known-issues" className="underline underline-offset-2 hover:text-cinnabar">
          {t('已知问题与本站修改说明')}
        </Link>
      </div>
    </>
  );
}
