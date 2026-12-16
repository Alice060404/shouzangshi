/** text.json 中 source.license 的取值 → 显示名称与链接（数据规范 §3） */
import { msg } from '../i18n';
export interface LicenseInfo {
  label: string;
  url?: string;
  /** 相同方式共享：本站据此整理的文本须以同一许可提供 */
  shareAlike?: boolean;
}

const KNOWN: Record<string, LicenseInfo> = {
  'CC-BY-SA-4.0': {
    label: msg('CC BY-SA 4.0（署名—相同方式共享）'),
    url: 'https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans',
    shareAlike: true,
  },
  'CC-BY-4.0': { label: msg('CC BY 4.0（署名）'), url: 'https://creativecommons.org/licenses/by/4.0/deed.zh-hans' },
  'CC0-1.0': { label: msg('CC0（公有领域贡献）'), url: 'https://creativecommons.org/publicdomain/zero/1.0/deed.zh-hans' },
  'public-domain': { label: msg('公有领域') },
  'self-entered': { label: msg('本站录入') },
  authorized: { label: msg('已获授权') },
};

export function licenseInfo(id: string): LicenseInfo {
  return KNOWN[id] ?? { label: id };
}
