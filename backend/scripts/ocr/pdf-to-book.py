#!/usr/bin/env python3
"""
清末民国公版古籍扫描件 → OCR → book.json（对接 npm run books:convert 流水线）

支持：
  1. 竖排单版古籍（--layout single-vert，如清光绪丁亥《玄门日诵早晚功课经》）
  2. 上下双版影印（--layout stacked-2up-vert，如《藏外道书》/ CADAL 影印 PDF）
  3. 民国横排铅印（--layout horiz，如《扬善半月刊》《白云观志》）

输出目录包含：
  - book.json        结构化底稿（可直接放入 docs/gaps/file/ 走 books:convert）
  - text.txt         带 [页:N] 标记的纯文本
  - ocr-review.csv   低于阈值置信度的待校行清单（UTF-8 BOM，「校改为（填）」列供人工修订）
  - review.html      本地左右对照校对页（左原书扫描图，右识别正文，高亮低置信度行）
  - images/          压缩后的扫描页 WebP 图像

也可在人工填完 ocr-review.csv 的「校改为（填）」列后，用 --apply-review 无损回写 book.json，无需重跑 OCR。
"""

from __future__ import annotations

import argparse
import csv
import html
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image


def parse_page_spec(spec: str | None, total_pages: int) -> list[int]:
    """解析 1-based 页码范围（如 '3-97' 或 '2-5,10,12-15'），返回 0-based 索引列表。"""
    if not spec or not spec.strip():
        return list(range(total_pages))
    out: list[int] = []
    seen: set[int] = set()
    for part in re.split(r"[,，\s]+", spec.strip()):
        if not part:
            continue
        m = re.match(r"^(\d+)(?:[-–](\d+))?$", part)
        if not m:
            raise ValueError(f"无法解析页码范围片段：{part}")
        a = int(m.group(1))
        b = int(m.group(2)) if m.group(2) else a
        if a < 1 or b < a or a > total_pages:
            raise ValueError(f"页码超出范围：{part}（总页数 {total_pages}）")
        for p in range(a - 1, min(b, total_pages)):
            if p not in seen:
                seen.add(p)
                out.append(p)
    return out


def parse_chapters_spec(spec: str | None, default_title: str) -> list[tuple[int, str]]:
    """解析分章规则：'1:序,7:早坛功课经,55:晚坛功课经' → [(1, '序'), (7, '早坛功课经'), ...]。"""
    if not spec or not spec.strip():
        return [(1, default_title)]
    res: list[tuple[int, str]] = []
    for part in re.split(r"[,，;；]+", spec.strip()):
        if not part:
            continue
        m = re.match(r"^(\d+)[:：](.+)$", part.strip())
        if not m:
            raise ValueError(f"无法解析分章片段（应为 页序:章名）：{part}")
        res.append((int(m.group(1)), m.group(2).strip()))
    res.sort(key=lambda x: x[0])
    if not res or res[0][0] > 1:
        res.insert(0, (1, default_title))
    return res


def find_stacked_split_y(im: Image.Image) -> int:
    """在上下双版扫描图的中部（35%~65% 高度）自动寻找最白水平缝作为裁切线。"""
    gray = np.array(im.convert("L"))
    h, _w = gray.shape
    y0, y1 = int(h * 0.38), int(h * 0.62)
    row_means = gray[y0:y1, :].mean(axis=1)
    # 轻微平滑避免单像素噪点
    kernel = np.ones(11) / 11.0
    smooth = np.convolve(row_means, kernel, mode="same")
    best_offset = int(np.argmax(smooth))
    return y0 + best_offset


def load_frames(input_path: Path, layout: str, pages_spec: str | None, dpi: int, max_dim: int = 2400) -> list[tuple[int, str, Image.Image]]:
    """返回 [(frame_num, source_label, PIL.Image), ...]。"""
    frames: list[tuple[int, str, Image.Image]] = []
    raw_pages: list[tuple[str, Image.Image]] = []

    if input_path.is_file() and input_path.suffix.lower() == ".pdf":
        import pymupdf

        doc = pymupdf.open(str(input_path))
        indices = parse_page_spec(pages_spec, len(doc))
        for idx in indices:
            page = doc[idx]
            # 防止某些扫描 PDF 页面尺寸（pt）异常偏大导致渲染出 6000px+ 巨图拖慢 OCR
            scale = dpi / 72.0
            longest = max(page.rect.width, page.rect.height)
            if max_dim > 0 and longest * scale > max_dim:
                scale = max_dim / longest
            pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale))
            im = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
            raw_pages.append((f"pdf-p{idx + 1}", im))
        doc.close()
    elif input_path.is_dir():
        exts = {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp"}
        files = sorted(p for p in input_path.iterdir() if p.is_file() and p.suffix.lower() in exts)
        indices = parse_page_spec(pages_spec, len(files))
        for idx in indices:
            im = Image.open(files[idx]).convert("RGB")
            raw_pages.append((files[idx].name, im))
    else:
        raise FileNotFoundError(f"找不到输入 PDF 或图片目录：{input_path}")

    fnum = 0
    for label, im in raw_pages:
        if layout == "stacked-2up-vert":
            w, h = im.size
            split_y = find_stacked_split_y(im)
            fnum += 1
            frames.append((fnum, f"{label}-上", im.crop((0, 0, w, split_y))))
            fnum += 1
            frames.append((fnum, f"{label}-下", im.crop((0, split_y, w, h))))
        else:
            fnum += 1
            frames.append((fnum, label, im))
    return frames


def clean_ocr_line(text: str) -> str:
    """清理竖排木刻/石印古籍 OCR 常见标点伪影（不改汉字正文，保留原貌待人工校对）。"""
    s = text.strip()
    # 木刻句读圆圈「。」常被误识为度数符号「°」或空心圆点
    s = re.sub(r"(?<=[\u3400-\u9fff\uF900-\uFAFF])[°˚º](?=$|[\u3400-\u9fff\s])", "。", s)
    s = re.sub(r"[ \t]+", " ", s)
    return s.strip()


def sort_boxes(res: list[Any], img_w: int, img_h: int, layout: str, drop_margin_nums: bool) -> list[dict[str, Any]]:
    """按竖排（自右向左分栏、栏内自上而下）或横排（自上而下分行、行内自左向右）排序。"""
    if not res:
        return []

    items = []
    for box, text, score in res:
        t = clean_ocr_line(str(text or ""))
        if not t:
            continue
        xs = [float(p[0]) for p in box]
        ys = [float(p[1]) for p in box]
        x0, x1 = min(xs), max(xs)
        y0, y1 = min(ys), max(ys)
        cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        w, h = x1 - x0, y1 - y0
        # 过滤木刻叶码（靠左右边缘极窄区域且仅为汉字数字，如「一」「四三」）
        if drop_margin_nums and layout != "horiz":
            is_edge = cx < img_w * 0.08 or cx > img_w * 0.92
            if is_edge and re.fullmatch(r"[一二三四五六七八九十百〇零廿卅\d\s]{1,4}", t):
                continue
        items.append({"cx": cx, "cy": cy, "w": w, "h": h, "x0": x0, "y0": y0, "text": t, "score": float(score)})

    if not items:
        return []

    if layout == "horiz":
        med_h = sorted(it["h"] for it in items)[len(items) // 2]
        tol = max(12.0, med_h * 0.55)
        items.sort(key=lambda it: it["cy"])
        rows: list[dict[str, Any]] = []
        for it in items:
            placed = False
            for row in rows:
                if abs(it["cy"] - row["cy"]) < tol:
                    row["items"].append(it)
                    row["cy"] = sum(x["cy"] for x in row["items"]) / len(row["items"])
                    placed = True
                    break
            if not placed:
                rows.append({"cy": it["cy"], "items": [it]})
        rows.sort(key=lambda r: r["cy"])
        lines = []
        for idx, row in enumerate(rows, 1):
            row["items"].sort(key=lambda x: x["x0"])
            joined = "".join(x["text"] for x in row["items"])
            avg_sc = sum(x["score"] for x in row["items"]) / len(row["items"])
            min_sc = min(x["score"] for x in row["items"])
            lines.append({"col": idx, "text": joined, "score": round(avg_sc, 4), "min_score": round(min_sc, 4)})
        return lines

    # 竖排：自右向左聚类分栏，栏内自上而下拼接
    med_w = sorted(it["w"] for it in items)[len(items) // 2]
    tol = max(22.0, med_w * 0.58)
    items.sort(key=lambda it: -it["cx"])
    cols: list[dict[str, Any]] = []
    for it in items:
        placed = False
        for col in cols:
            if abs(it["cx"] - col["cx"]) < tol:
                col["items"].append(it)
                col["cx"] = sum(x["cx"] for x in col["items"]) / len(col["items"])
                placed = True
                break
        if not placed:
            cols.append({"cx": it["cx"], "items": [it]})
    cols.sort(key=lambda c: -c["cx"])
    lines = []
    for idx, col in enumerate(cols, 1):
        col["items"].sort(key=lambda x: x["y0"])
        joined = " ".join(x["text"] for x in col["items"]) if len(col["items"]) > 1 else col["items"][0]["text"]
        avg_sc = sum(x["score"] for x in col["items"]) / len(col["items"])
        min_sc = min(x["score"] for x in col["items"])
        lines.append({"col": idx, "text": joined, "score": round(avg_sc, 4), "min_score": round(min_sc, 4)})
    return lines


def build_book_and_artifacts(
    out_dir: Path,
    meta: dict[str, Any],
    page_records: list[dict[str, Any]],
    chapters_spec: list[tuple[int, str]],
    low_conf: float,
) -> tuple[dict[str, Any], int]:
    """根据逐页识别结果生成 book.json、text.txt、ocr-review.csv 与 review.html。"""
    chapters: list[dict[str, Any]] = []
    for ci, (start_page, ch_title) in enumerate(chapters_spec):
        end_page = chapters_spec[ci + 1][0] - 1 if ci + 1 < len(chapters_spec) else 10**9
        ch_pages = [pr for pr in page_records if start_page <= pr["pageNum"] <= end_page]
        blocks: list[dict[str, Any]] = []
        paragraphs: list[str] = []
        pages_meta: list[dict[str, Any]] = []
        for pr in ch_pages:
            if pr.get("image"):
                pages_meta.append({"pageNum": pr["pageNum"], "image": pr["image"]})
            for ln in pr["lines"]:
                txt = ln["text"].strip()
                if not txt:
                    continue
                blocks.append({"type": "paragraph", "text": txt, "pageNum": pr["pageNum"]})
                paragraphs.append(txt)
        chapters.append(
            {
                "chapterId": f"{meta['bookId']}_ch{ci + 1:03d}",
                "title": ch_title,
                "order": ci + 1,
                "pageStartNum": ch_pages[0]["pageNum"] if ch_pages else None,
                "pageEndNum": ch_pages[-1]["pageNum"] if ch_pages else None,
                "paragraphs": paragraphs,
                "blocks": blocks,
                "pages": pages_meta,
            }
        )

    book = {
        "bookId": meta["bookId"],
        "title": meta["title"],
        "authorText": meta.get("authorText", ""),
        "edition": meta.get("edition", ""),
        "editionDynasty": meta.get("editionDynasty", ""),
        "totalPage": len(page_records),
        "ocrEngine": "rapidocr-onnxruntime",
        "layout": meta.get("layout", "single-vert"),
        "chapters": chapters,
    }
    (out_dir / "book.json").write_text(json.dumps(book, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 保存原始逐页结构，供 --apply-review 精准回写
    (out_dir / "ocr-pages.json").write_text(
        json.dumps({"meta": meta, "chaptersSpec": chapters_spec, "pages": page_records}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    # 生成纯文本 text.txt
    txt_lines: list[str] = []
    for pr in page_records:
        txt_lines.append(f"[页:{pr['pageNum']}]")
        for ln in pr["lines"]:
            if ln["text"].strip():
                txt_lines.append(ln["text"].strip())
    (out_dir / "text.txt").write_text("\n".join(txt_lines) + "\n", encoding="utf-8")

    # 生成待校清单 ocr-review.csv（UTF-8 BOM, CRLF）
    review_rows: list[list[str]] = []
    seq = 0
    for pr in page_records:
        for ln in pr["lines"]:
            if ln["min_score"] < low_conf:
                seq += 1
                review_rows.append(
                    [
                        str(seq),
                        str(pr["pageNum"]),
                        str(ln["col"]),
                        f"{ln['min_score']:.3f}",
                        ln["text"],
                        "",
                    ]
                )
    with open(out_dir / "ocr-review.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, lineterminator="\r\n")
        w.writerow(["序号", "页码", "栏序", "置信度", "识别文本", "校改为（填）"])
        w.writerows(review_rows)

    # 生成本地左右对照校对页 review.html
    cards: list[str] = []
    for pr in page_records:
        has_low = any(ln["min_score"] < low_conf for ln in pr["lines"])
        line_html = []
        for ln in pr["lines"]:
            cls = "line low" if ln["min_score"] < low_conf else "line"
            line_html.append(
                f'<div class="{cls}"><span class="meta">栏{ln["col"]} · {ln["min_score"]:.2f}</span>'
                f'<span class="txt">{html.escape(ln["text"])}</span></div>'
            )
        img_tag = (
            f'<img src="{html.escape(pr["image"])}" loading="lazy" alt="第 {pr["pageNum"]} 页">'
            if pr.get("image")
            else '<div class="no-img">（未导出影像）</div>'
        )
        cards.append(
            f'<section class="page{" has-low" if has_low else ""}" data-low="{1 if has_low else 0}">'
            f'<h2>第 {pr["pageNum"]} 页 <small>{html.escape(pr["source"])}</small></h2>'
            f'<div class="grid"><div class="scan">{img_tag}</div><div class="ocr">{"".join(line_html) or "<em>（本页无识别文字）</em>"}</div></div>'
            f"</section>"
        )

    review_html = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>{html.escape(meta['title'])} — OCR 对照校对</title>
<style>
body{{margin:0;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;background:#f4efe4;color:#2b261f}}
header{{position:sticky;top:0;z-index:5;background:#2b261f;color:#faf6ec;padding:12px 20px;display:flex;gap:16px;align-items:center;flex-wrap:wrap}}
header h1{{margin:0;font-size:18px;font-weight:600}}
header .stat{{font-size:13px;color:#d9cdb7}}
header label{{font-size:13px;cursor:pointer;margin-left:auto}}
main{{max-width:1440px;margin:16px auto;padding:0 16px 48px}}
.page{{background:#fffdf8;border:1px solid #dfd5c2;border-radius:8px;padding:16px;margin-bottom:18px}}
.page h2{{margin:0 0 12px;font-size:15px;color:#6f5434;border-bottom:1px solid #eee5d3;padding-bottom:6px}}
.page h2 small{{font-weight:400;color:#998b77;margin-left:8px}}
.grid{{display:grid;grid-template-columns:minmax(280px,46%) 1fr;gap:18px;align-items:start}}
.scan img{{width:100%;height:auto;border:1px solid #e6decb;border-radius:4px;background:#fff}}
.ocr{{font-family:"Noto Serif CJK SC","Source Han Serif SC","SimSun",serif;font-size:16px;line-height:1.8}}
.line{{padding:4px 8px;border-radius:4px;margin-bottom:4px;display:flex;gap:10px;align-items:baseline}}
.line.low{{background:#fff3cd;border-left:3px solid #c97a16}}
.line .meta{{font-family:system-ui,sans-serif;font-size:11px;color:#8a7a64;white-space:nowrap;min-width:68px}}
@media(max-width:860px){{.grid{{grid-template-columns:1fr}}}}
</style>
</head>
<body>
<header>
  <h1>{html.escape(meta['title'])}（{html.escape(meta['bookId'])}）OCR 校对视图</h1>
  <span class="stat">共 {len(page_records)} 页 · 低置信度（&lt;{low_conf}）共 {len(review_rows)} 行</span>
  <label><input type="checkbox" id="only-low"> 仅看含低置信度行的页</label>
</header>
<main>{"".join(cards)}</main>
<script>
document.getElementById('only-low').addEventListener('change', function(e) {{
  var on = e.target.checked;
  document.querySelectorAll('.page').forEach(function(el) {{
    el.style.display = (!on || el.dataset.low === '1') ? '' : 'none';
  }});
}});
</script>
</body>
</html>
"""
    (out_dir / "review.html").write_text(review_html, encoding="utf-8")
    return book, len(review_rows)


def apply_review(out_dir: Path, csv_path: Path, low_conf: float) -> None:
    """将 ocr-review.csv 中已填的「校改为（填）」回写到 ocr-pages.json、book.json 与 text.txt。"""
    pages_file = out_dir / "ocr-pages.json"
    if not pages_file.exists():
        raise FileNotFoundError(f"找不到 {pages_file}，请先运行 OCR 生成初稿")
    state = json.loads(pages_file.read_text(encoding="utf-8"))
    edits: dict[tuple[int, int], str] = {}
    with open(csv_path, encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            fix = (row.get("校改为（填）") or "").strip()
            if not fix:
                continue
            edits[(int(row["页码"]), int(row["栏序"]))] = fix

    applied = 0
    for pr in state["pages"]:
        for ln in pr["lines"]:
            key = (pr["pageNum"], ln["col"])
            if key in edits:
                ln["text"] = edits[key]
                ln["score"] = 1.0
                ln["min_score"] = 1.0
                applied += 1

    chapters_spec = [tuple(x) for x in state["chaptersSpec"]]
    book, remain = build_book_and_artifacts(out_dir, state["meta"], state["pages"], chapters_spec, low_conf)
    print(f"[ocr] 已应用 {applied} 处人工校改 → {out_dir / 'book.json'}（剩余低置信度 {remain} 行，共 {len(book['chapters'])} 章）")


def main() -> None:
    ap = argparse.ArgumentParser(description="清末民国公版古籍扫描件 OCR 转 book.json 工具")
    ap.add_argument("--input", help="输入 PDF 文件或图片目录")
    ap.add_argument("--out", required=True, help="输出目录（建议 docs/gaps/file/<编号>_<经名> 或临时目录）")
    ap.add_argument("--book-id", help="书目编号（如 PD0001）")
    ap.add_argument("--title", help="经名")
    ap.add_argument("--author", default="", help="撰者/辑者（如 [清] 佚名 撰）")
    ap.add_argument("--edition", default="", help="底本版本说明（如 清光绪十三年刻本）")
    ap.add_argument("--edition-dynasty", default="清", help="底本时代（如 清、民国）")
    ap.add_argument("--layout", choices=["single-vert", "stacked-2up-vert", "horiz"], default="single-vert", help="版面类型")
    ap.add_argument("--pages", default="", help="1-based 页码范围（如 3-97）")
    ap.add_argument("--chapters", default="", help="分章规则（如 1:序,7:早坛功课经,55:晚坛功课经）")
    ap.add_argument("--dpi", type=int, default=180, help="PDF 渲染 DPI（默认 180）")
    ap.add_argument("--low-conf", type=float, default=0.88, help="低置信度标黄阈值（默认 0.88）")
    ap.add_argument("--keep-margin-nums", action="store_true", help="保留左右边缘叶码（默认自动过滤）")
    ap.add_argument("--no-images", action="store_true", help="不导出 WebP 校对影像")
    ap.add_argument("--apply-review", help="将填好的 ocr-review.csv 回写至已有输出目录，不重跑 OCR")
    args = ap.parse_args()

    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    if args.apply_review:
        apply_review(out_dir, Path(args.apply_review).resolve(), args.low_conf)
        return

    if not args.input or not args.book_id or not args.title:
        ap.error("执行 OCR 时必须提供 --input、--book-id 与 --title")

    from rapidocr_onnxruntime import RapidOCR

    input_path = Path(args.input).resolve()
    frames = load_frames(input_path, args.layout, args.pages, args.dpi)
    print(f"[ocr] 载入 {len(frames)} 页（版面：{args.layout}，DPI：{args.dpi}）", flush=True)

    img_dir = out_dir / "images"
    if not args.no_images:
        img_dir.mkdir(parents=True, exist_ok=True)

    ocr = RapidOCR()
    page_records: list[dict[str, Any]] = []
    total_chars = 0
    scores: list[float] = []

    for idx, (fnum, src_label, im) in enumerate(frames, 1):
        img_rel = ""
        if not args.no_images:
            img_name = f"page-{fnum:04d}.webp"
            im.save(img_dir / img_name, format="WEBP", quality=80)
            img_rel = f"images/{img_name}"

        res, _ = ocr(np.array(im))
        lines = sort_boxes(res or [], im.width, im.height, args.layout, drop_margin_nums=not args.keep_margin_nums)
        page_chars = sum(len(ln["text"]) for ln in lines)
        total_chars += page_chars
        for ln in lines:
            scores.append(ln["score"])
        page_records.append({"pageNum": fnum, "source": src_label, "image": img_rel, "lines": lines})
        if idx % 10 == 0 or idx == len(frames):
            avg = (sum(scores) / len(scores)) if scores else 0.0
            print(f"[ocr] 进度 {idx}/{len(frames)} 页，累计 {total_chars:,} 字，平均置信度 {avg:.3f}", flush=True)

    chapters_spec = parse_chapters_spec(args.chapters, args.title)
    meta = {
        "bookId": args.book_id,
        "title": args.title,
        "authorText": args.author,
        "edition": args.edition,
        "editionDynasty": args.edition_dynasty,
        "layout": args.layout,
    }
    book, low_cnt = build_book_and_artifacts(out_dir, meta, page_records, chapters_spec, args.low_conf)
    avg = (sum(scores) / len(scores)) if scores else 0.0
    print(
        f"[ocr] 完成：{args.book_id}《{args.title}》共 {len(page_records)} 页、{total_chars:,} 字，"
        f"平均置信度 {avg:.3f}，待核低置信度 {low_cnt} 行"
    )
    print(f"[ocr] 校对页：{out_dir / 'review.html'}")
    print(f"[ocr] 校对表：{out_dir / 'ocr-review.csv'}")
    print(f"[ocr] 底稿 JSON：{out_dir / 'book.json'}")


if __name__ == "__main__":
    main()
