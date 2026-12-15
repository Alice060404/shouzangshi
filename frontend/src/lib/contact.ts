import contact from '../data/contact.json';

/** 站长邮箱：页脚「联系我」与关于本站「勘误、补充与联系」共用（数据在 data/contact.json，服务器直出 /about 时也读它） */
export const CONTACT_EMAIL = contact.email;
/** 页脚显示的网站地址 */
export const SITE_HOST = contact.site;

/** 写信链接，可带主题（如「【载入失败】/daozang/dz0001/1」） */
export const mailto = (subject?: string) => `mailto:${CONTACT_EMAIL}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;
