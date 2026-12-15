# 守藏室

**道藏与道教文化数字典藏 · [dao.litcheng.com](https://dao.litcheng.com)**

站名取《史记》所载老子「周守藏室之史也」。

本站整理《正统道藏》《万历续道藏》《道藏辑要》及藏外道书，供在线阅读、检索与引用。全库现收经两千余部、七千余卷，约五千万字。

## 网站内容

- **[道藏](https://dao.litcheng.com/daozang)**：按三洞四辅分部浏览，全文检索，逐卷阅读；每部经附经目信息与出处。部分经附原书书影，《度人经》附云篆对照。
- **[讳字大全](https://dao.litcheng.com/huizi)**：道经中神仙讳字的字形与出处。
- **[道历](https://dao.litcheng.com/daoli)**：农历、节气与神仙圣诞，圣诞逐条注明经中出处。
- **[道史](https://dao.litcheng.com/daoshi)**：道教大事年表，学界看法与教内所传分列。
- **[道韵](https://dao.litcheng.com/audio)**：经韵、神咒、宝诰与道教古琴，链到本站经文。

网站支持离线阅读，可添加到手机主屏幕。

## 仓库内容

```
frontend/   网站前端（Vite + React + Tailwind）
backend/    服务端与数据处理脚本（Hono + SQLite FTS5）
data/       本站录入、整理的经文
glyphs/     生僻字字图（SVG）
docs/       数据格式说明与示例
```

## 许可

- **经文**：以 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans) 许可提供。《道藏》《道藏辑要》等大部分经文取自 [漢籍リポジトリ（Kanseki Repository）](https://www.kanripo.org/)，经本站整理；转载或再利用请注明出处，修改后的作品以同一许可发布。少数据公有领域书影或网络传本整理的经，以网站经目信息页「出处」所列许可为准。
- **云篆字图**：取自开源字体[云篆度人经](https://github.com/Lawrence-of-AnKing/yunzhuan-duren)，以 SIL Open Font License 1.1 许可发布。
- **程序代码**（`frontend/`、`backend/`、`scripts/` 等）：以 [MIT 许可](LICENSE)发布。MIT 许可只管代码，不包括经文、字图等内容。

署名示例：

> 经文据漢籍リポジトリ（Kanseki Repository，https://www.kanripo.org/）录文，经「守藏室」（dao.litcheng.com）整理，以 CC BY-SA 4.0 许可发布。

详见网站[关于本站 · 许可与引用](https://dao.litcheng.com/about#license)。

## 勘误与联系

发现错字、断句不当、分类或出处有误，可在网站阅读页直接提交勘误，或来信 dao@litcheng.com。
