/**
 * 讳字的「据…」「字形…」来源说明里，核心讳字表已由项目负责人逐条核对，这句话在每个讳下面都一样，
 * 统一写在「关于本站」（/about#huizi），各处不再重复。
 */
export const CORE_VERIFIED = '核心讳字表（项目整理，项目负责人已核对）';
const GLYPH_VERIFIED = ['，项目负责人已对照原书核对', '，项目负责人已对照图谱核对'];

/** 释义、用途的来源：核心讳字表且已核对的不再逐条注明 */
export const meaningSourceShown = (s: string) => (s === CORE_VERIFIED ? '' : s);

/** 字形来源：去掉「项目负责人已对照原书（图谱）核对」这句，关于本站统一说明 */
export const glyphSourceShown = (s: string) => {
  const v = GLYPH_VERIFIED.find((x) => s.endsWith(x));
  return v ? s.slice(0, -v.length) : s;
};
