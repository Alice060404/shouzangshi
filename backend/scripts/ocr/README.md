# 公版古籍影印本 OCR → `book.json` 整理流水线

用于将清末民国公有领域扫描件（国家图书馆、书格、Internet Archive、Wikimedia Commons、哈佛燕京等来源的 PDF 或图片集）自动识别为与 `backend/scripts/books/` 兼容的 `book.json` 底稿，并产出左右对照校对页与低置信度待核表。

## 环境依赖

Python 3.10+ 及以下包：

```powershell
pip install pymupdf pillow rapidocr-onnxruntime
```

## 快速用法

### 1. 竖排单版扫描 PDF（如清光绪《玄门日诵早晚功课经》）

```powershell
python backend/scripts/ocr/pdf-to-book.py `
  --input "path\to\xmzwgkj.pdf" `
  --out "docs\gaps\file\PD0001_玄门日诵早晚功课经" `
  --book-id "PD0001" `
  --title "玄门日诵早晚功课经" `
  --edition "清光绪十三年（1887）刻本" `
  --edition-dynasty "清" `
  --layout single-vert `
  --pages 3-97
```

### 2. 上下双版影印 PDF（如《藏外道书》/ CADAL 扫描件）

```powershell
python backend/scripts/ocr/pdf-to-book.py `
  --input "path\to\cadal.pdf" `
  --out "tmp\ocr-out" `
  --book-id "PD0002" `
  --title "青玄济炼铁罐施食全集" `
  --layout stacked-2up-vert `
  --pages 2-49
```

### 3. 民国横排铅印本（如《扬善半月刊》《白云观志》）

```powershell
python backend/scripts/ocr/pdf-to-book.py `
  --input "path\to\baiyunguan.pdf" `
  --out "tmp\ocr-baiyunguan" `
  --book-id "PD0003" `
  --title "白云观志" `
  --edition "民国二十三年（1934）铅印本" `
  --edition-dynasty "民国" `
  --layout horiz
```

## 校对与回写流程

1. 打开输出目录中的 `review.html`，左右对照原书影印图与识别正文（可勾选「仅看含低置信度行的页」）；
2. 在 Excel 中打开 `ocr-review.csv`，把误识行填入最后一列 `校改为（填）`；
3. 运行回写命令（无需重跑 OCR）：

```powershell
python backend/scripts/ocr/pdf-to-book.py `
  --out "docs\gaps\file\PD0001_玄门日诵早晚功课经" `
  --apply-review "docs\gaps\file\PD0001_玄门日诵早晚功课经\ocr-review.csv"
```

4. 校验并导入本站：
   - 若为识典书目已有编号，直接走 `npm run books:convert -- --only <编号>`；
   - 若为全新公版自录本，转写为 `data/<OTxxxx>/` 后运行 `npm run import -- data --only <OTxxxx> --dry-run` → `npm run import -- data --only <OTxxxx>` → `npm run fonts && npm run gaps`。
