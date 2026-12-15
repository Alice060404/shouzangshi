/**
 * 贡献者名单（展示于「关于本站」#contributors）。
 * 凡经文录校、补缺、勘误指正、提供底本影像或改进建议，经采纳且本人同意署名者，按条列于此；
 * 同一人多次贡献时合并至其 `roles` 与 `note`。
 *
 * 示例：
 * {
 *   name: '某道友',
 *   url: 'https://example.com',
 *   roles: ['勘误', '补缺'],
 *   note: '指正《道德真经》卷一错字，补录《某某经》脱文',
 *   since: '2026-12',
 * }
 */
export interface Contributor {
  /** 署名（网名、道号或实名） */
  name: string;
  /** 可选个人主页或相关链接 */
  url?: string;
  /** 贡献类别标签，如：经文录校、补缺、勘误、底本影像、考证、建议 */
  roles: string[];
  /** 一句话说明具体贡献 */
  note: string;
  /** 可选，首次贡献年月（如 2026-12） */
  since?: string;
}

export const CONTRIBUTORS: Contributor[] = [];
