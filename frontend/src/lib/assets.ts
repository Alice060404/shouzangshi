/** 静态资源根地址：本地 /mock-assets，生产 https://static.litcheng.com */
export const ASSET_BASE_URL = (import.meta.env.VITE_ASSET_BASE_URL || '/mock-assets').replace(/\/+$/, '');

export function assetUrl(relPath: string): string {
  if (/^https?:\/\//.test(relPath)) return relPath;
  return `${ASSET_BASE_URL}/${relPath.replace(/^\/+/, '')}`;
}

