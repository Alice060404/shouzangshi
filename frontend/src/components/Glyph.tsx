/** 字图与组字式的显示：阅读页正文、检索结果共用 */
import { useGlyphIdFor, useGlyphShape, type GlyphShape } from '../lib/glyphs';
import { useT } from '../i18n';

/** 字图字形：内联 SVG，随文字颜色；加载中占一个字的空位 */
function GlyphSvg({ shape, label }: { shape: GlyphShape | undefined; label: string }) {
  // 外层 dz-gw 用 ::after 补一个不可见字符，让字图后面也有段落、标题的字距（letter-spacing 只加在文字后）
  return (
    <span className="dz-gw">
      {shape ? (
        <svg className="dz-glyph" viewBox={shape.viewBox} fill="currentColor" role="img" aria-label={label}>
          <title>{label}</title>
          {shape.paths.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </svg>
      ) : (
        <span className="dz-glyph" role="img" aria-label={label} title={label} />
      )}
    </span>
  );
}

/** 字图 [字:g000123]：加载失败时显示 □ */
export function Glyph({ id }: { id: string }) {
  const shape = useGlyphShape(id);
  const t = useT();
  if (shape === null) return <span title={t('字图 {id} 缺失', { id })}>□</span>;
  return <GlyphSvg shape={shape} label={t('字图 {id}', { id })} />;
}

/** 组字式的部件显示（没有字图时） */
function IdsParts({ ids }: { ids: string }) {
  const t = useT();
  // 常用字体多不含组字符（⿰ 等），直接显示会成方框：只显示部件、外加虚线框表示「合为一字」，完整组字式见悬停提示
  return (
    <span className="dz-ids" title={t('组字式 {ids}（Unicode 未收字）', { ids })}>
      {ids.replace(/[⿰-⿿㇯]/g, '')}
    </span>
  );
}

/** 组字式 [⿰木咅]：glyphs/index.json 登记了字图就显示字图，否则（或字图取不到时）显示部件 */
export function IdsChar({ ids }: { ids: string }) {
  const gid = useGlyphIdFor(ids);
  const shape = useGlyphShape(gid);
  const t = useT();
  if (gid === null || shape === null) return <IdsParts ids={ids} />;
  return <GlyphSvg shape={shape} label={gid ? t('组字式 {ids}（Unicode 未收字，字图 {gid}）', { ids, gid }) : t('组字式 {ids}（Unicode 未收字）', { ids })} />;
}
