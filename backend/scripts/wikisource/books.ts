/**
 * 中文维基文库（zh.wikisource.org）精选导入书目配置。
 *
 * 编号接在现有 shidian-ids.tsv（ZW0249 / OT0113）之后，**只追加，不改不删**。
 * 每部书均属公有领域古籍，维基文库整理文本采用 CC BY-SA 4.0 许可，与本站许可完全一致。
 */
import type { ConvertOptions } from './lib.js';

export interface WsVolumeSpec {
  juan: number;
  title: string;
  /** 本卷对应的维基文库页面（多个页面依次合并，并按 subTitle 插入一级标题） */
  pages: { page: string; subTitle?: string }[];
  /** 若源页面合载多卷，可按 [题:...] 拆分（只取从 startHeading 起至 stopBeforeHeading 前） */
  slice?: { startHeading?: string; stopBeforeHeading?: string };
  /** 对解析并切片后的行做定制整理（如四库本篇题升级为 [题:]） */
  transformLines?: (lines: string[]) => string[];
}

export interface WsBookSpec {
  id: string;
  title: string;
  title_alt?: string[];
  collection: '藏外道书' | '其他';
  authors: { name: string; role: '撰' | '注' | '疏' | '述' | '集' | '编' | '校' | '传'; dynasty?: string }[];
  dynasty: '先秦' | '秦汉' | '魏晋南北朝' | '隋唐五代' | '宋' | '金元' | '明' | '清' | '民国' | '不详';
  /** 主页（用于出处链接） */
  wsMainPage: string;
  base_edition: string;
  summary?: string;
  notes?: string;
  /** 若多卷源页繁简不一，强制统一转为繁或简 */
  normalizeScript?: 'simp' | 'trad';
  /** 底本照原书折行录入时，写满这么多字且不以句末标点收尾的行与下一行合并 */
  mergeWrapped?: number;
  convertOpts?: ConvertOptions;
  volumes: WsVolumeSpec[];
}

const pad3 = (n: number) => String(n).padStart(3, '0');
const CN_NUM = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const cn = (n: number) => (n <= 10 ? CN_NUM[n] : n < 20 ? '十' + CN_NUM[n % 10] : CN_NUM[Math.floor(n / 10)] + '十' + (n % 10 ? CN_NUM[n % 10] : ''));

export const WS_BOOKS: WsBookSpec[] = [
  /* ---------- 藏外道书（ZW0250 起） ---------- */
  {
    id: 'ZW0250',
    title: '性命圭旨',
    title_alt: ['性命双修万神圭旨', '万神圭旨'],
    collection: '藏外道书',
    authors: [{ name: '尹真人高弟', role: '述', dynasty: '明' }],
    dynasty: '明',
    wsMainPage: '性命圭旨',
    base_edition: '明万历刊本（清末民国屡次翻刻，亦收《藏外道书》）',
    summary: '明末万历间刊行、清至民国流传最广的性命双修内丹入门名著，分元、亨、利、贞四集，融通儒释道修养之旨。',
    notes: '《藏外道书》收（识典编号 ZWDS0146）；原书所附内丹图示暂未配图',
    volumes: [
      { juan: 0, title: '序', pages: [{ page: '性命圭旨' }] },
      { juan: 1, title: '元集', pages: [{ page: '性命圭旨/元集' }] },
      { juan: 2, title: '亨集', pages: [{ page: '性命圭旨/亨集' }] },
      { juan: 3, title: '利集', pages: [{ page: '性命圭旨/利集' }] },
      { juan: 4, title: '贞集', pages: [{ page: '性命圭旨/貞集' }] },
    ],
  },
  {
    id: 'ZW0251',
    title: '吕祖全书',
    title_alt: ['重刊吕祖全书', '纯阳吕祖全书', '吕祖全书三十二卷本'],
    collection: '藏外道书',
    authors: [
      { name: '吕洞宾', role: '撰', dynasty: '唐' },
      { name: '刘体恕', role: '编', dynasty: '清' },
    ],
    dynasty: '清',
    wsMainPage: '呂祖全書 (32卷本)',
    base_edition: '清乾隆刘体恕辑三十二卷本（《藏外道书》《中华续道藏》均收）',
    summary: '清乾隆间刘体恕汇辑之吕纯阳祖师经忏、内丹、传记与劝善总集。现据中文维基文库已校诸卷收 20 卷（序、凡例、卷一至二、卷九至二十三、卷二十八至三十三及附九品仙经）；原书卷三至八、卷二十四至二十七待补。',
    notes: '《藏外道书》《中华续道藏》收（识典编号 ZHXDZ179、ZHXDZ181、ZWDS0130）；维基文库三十二卷本现缺卷三至八及卷二十四至二十七，日后补全',
    volumes: [
      { juan: 0, title: '卷首（序、凡例）', pages: [{ page: '呂祖全書 (32卷本)/序', subTitle: '吕祖全书序' }, { page: '呂祖全書 (32卷本)/凡例', subTitle: '凡例' }] },
      { juan: 1, title: '卷一 吕祖本传', pages: [{ page: '呂祖全書 (32卷本)/卷一' }] },
      { juan: 2, title: '卷二 灵应事迹', pages: [{ page: '呂祖全書 (32卷本)/卷二' }] },
      { juan: 3, title: '卷九至十 前八品经', pages: [{ page: '呂祖全書 (32卷本)/卷九' }] },
      { juan: 4, title: '卷十一 后八品经', pages: [{ page: '呂祖全書 (32卷本)/卷十一' }] },
      { juan: 5, title: '卷十二 五品仙经', pages: [{ page: '呂祖全書 (32卷本)/卷十二' }] },
      { juan: 6, title: '卷十三至十五 清微三品经', pages: [{ page: '呂祖全書 (32卷本)/卷十三' }] },
      { juan: 7, title: '卷十六至十八 参同经', pages: [{ page: '呂祖全書 (32卷本)/卷十六' }] },
      { juan: 8, title: '卷十九 圣德诸品经', pages: [{ page: '呂祖全書 (32卷本)/卷十九' }] },
      { juan: 9, title: '卷二十 金丹直指诸品经', pages: [{ page: '呂祖全書 (32卷本)/卷二十' }] },
      { juan: 10, title: '卷二十一 醒心真经', pages: [{ page: '呂祖全書 (32卷本)/卷二十一' }] },
      { juan: 11, title: '卷二十二 四神咒经', pages: [{ page: '呂祖全書 (32卷本)/卷二十二' }] },
      { juan: 12, title: '卷二十三 修真仙忏', pages: [{ page: '呂祖全書 (32卷本)/卷二十三' }] },
      { juan: 13, title: '卷二十八 涵三语录', pages: [{ page: '呂祖全書 (32卷本)/卷二十八' }] },
      { juan: 14, title: '卷二十九至三十 修真传道论', pages: [{ page: '呂祖全書 (32卷本)/卷二十九' }] },
      { juan: 15, title: '卷三十一 敲爻歌沁园春注解', pages: [{ page: '呂祖全書 (32卷本)/卷三十一' }] },
      { juan: 16, title: '卷三十二 吕祖诰附诸诰', pages: [{ page: '呂祖全書 (32卷本)/卷三十二' }] },
      { juan: 17, title: '卷三十三 附灵宝毕法', pages: [{ page: '呂祖全書 (32卷本)/卷三十三' }] },
      { juan: 18, title: '附 九品仙经', pages: [{ page: '呂祖全書 (32卷本)/九品仙经' }] },
    ],
  },
  {
    id: 'ZW0252',
    title: '修真辨难',
    title_alt: ['修真辩难', '修真后辨', '修真后辩', '道书十二种'],
    collection: '藏外道书',
    authors: [{ name: '刘一明', role: '撰', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '修真辯難',
    base_edition: '清嘉庆刻《道书十二种》本（《藏外道书》收）',
    summary: '清代全真龙门派悟元子刘一明著，为《道书十二种》中最负盛名的内丹答问入门书。卷一为《修真辨难》（卷上），卷二为《修真后辨》（卷下），辨正旁门邪说、阐明性命双修纲要。',
    volumes: [
      { juan: 1, title: '卷上 修真辨难', pages: [{ page: '修真辯難' }], slice: { startHeading: '修真辯難卷上', stopBeforeHeading: '修真後辯卷下' } },
      { juan: 2, title: '卷下 修真后辨', pages: [{ page: '修真辯難' }], slice: { startHeading: '修真後辯卷下' } },
    ],
  },
  {
    id: 'ZW0253',
    title: '神室八法',
    title_alt: ['道书十二种'],
    collection: '藏外道书',
    authors: [{ name: '刘一明', role: '撰', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '神室八法',
    base_edition: '清嘉庆刻《道书十二种》本（《藏外道书》收）',
    summary: '清代刘一明著，以营建神室为喻，分述炼己筑基、性命双修之八大法度。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '神室八法' }] }],
  },
  {
    id: 'ZW0254',
    title: '会心内集',
    title_alt: ['道书十二种'],
    collection: '藏外道书',
    authors: [{ name: '刘一明', role: '撰', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '會心內集',
    base_edition: '清嘉庆六年（1801）刻《道书十二种》本（《藏外道书》收）',
    summary: '清代刘一明著，与本站已收《会心外集》（ZW0048）相配，以诗词歌诀阐发丹道心法。',
    volumes: [
      { juan: 1, title: '卷上', pages: [{ page: '會心內集/卷上' }] },
      { juan: 2, title: '卷下', pages: [{ page: '會心內集/卷下' }] },
    ],
  },
  {
    id: 'ZW0255',
    title: '文昌帝君功过格',
    title_alt: ['文昌功过格', '功过格'],
    collection: '藏外道书',
    authors: [{ name: '文昌帝君（托名）', role: '撰' }],
    dynasty: '清',
    wsMainPage: '文昌帝君功過格',
    base_edition: '清代善堂通行刻本（亦见《藏外道书》诸功过格体系）',
    summary: '清末民国善堂最普及的修身劝善功过格，逐条列出善功与过失之计分准则，便于日省改过。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '文昌帝君功過格' }] }],
  },

  /* ---------- 其他（清末民国流行经忏、善书、丹经、通书、演义，OT0114 起） ---------- */
  {
    id: 'OT0114',
    title: '关圣帝君觉世真经',
    title_alt: ['觉世真经', '觉世经', '关帝觉世经'],
    collection: '其他',
    authors: [{ name: '关圣帝君（托名）', role: '撰' }],
    dynasty: '清',
    wsMainPage: '關聖帝君覺世真經',
    base_edition: '清末民国善堂通行单行本',
    summary: '与《太上感应篇》《文昌帝君阴骘文》并称明清民国三大劝善书，宣扬忠孝节义与因果报应，单行白文本流传极广。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '關聖帝君覺世真經' }] }],
  },
  {
    id: 'OT0115',
    title: '孚佑帝君醒心真经',
    title_alt: ['吕祖醒心真经', '醒心真经', '吕帝醒心经'],
    collection: '其他',
    authors: [{ name: '吕洞宾（托名）', role: '撰' }],
    dynasty: '清',
    wsMainPage: '孚佑帝君醒心真經',
    base_edition: '清末民国吕祖道堂通行本',
    summary: '清末民国吕祖道堂与鸾堂极流行的劝善修心经典，见载《吕祖全书》并常以单行本印送。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '孚佑帝君醒心真經' }] }],
  },
  {
    id: 'OT0116',
    title: '太上洞玄灵宝天尊说救苦拔罪妙经',
    title_alt: ['救苦拔罪妙经', '救苦经', '太乙救苦拔罪妙经'],
    collection: '其他',
    authors: [],
    dynasty: '清',
    wsMainPage: '太上洞玄灵宝天尊说救苦拔罪妙经',
    base_edition: '清末民国宫观晚坛功课通行本',
    summary: '道教晚坛功课与度亡法事必诵之救苦经典通行本，题名与部分经句同《正统道藏》本《太上洞玄灵宝救苦妙经》（DZ0374）略有异文。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '太上洞玄灵宝天尊说救苦拔罪妙经' }] }],
  },
  {
    id: 'OT0117',
    title: '文昌帝君阴骘文',
    title_alt: ['阴骘文', '文昌阴骘文'],
    collection: '其他',
    authors: [{ name: '文昌帝君（托名）', role: '撰' }],
    dynasty: '明',
    wsMainPage: '文昌帝君陰騭文',
    base_edition: '明清民国善堂通行单行本',
    summary: '明清民国三大劝善书之一，历述积德行善、济急扶危之理，此为独立诵读白文本（诸家注本见 KR5I0087、ZW0119–0120、ZW0191）。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '文昌帝君陰騭文' }] }],
  },
  {
    id: 'OT0118',
    title: '太上感应篇直讲',
    title_alt: ['感应篇直讲'],
    collection: '其他',
    authors: [],
    dynasty: '清',
    wsMainPage: '太上感應篇直講',
    base_edition: '清乾嘉间刻、民国屡次重印通行本（卷首附印光法师序）',
    summary: '清末民国流传最广的《太上感应篇》白话浅解直讲本，分十章逐句演说并举感应事例。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '太上感應篇直講' }] }],
  },
  {
    id: 'OT0119',
    title: '纯阳吕公百字碑',
    title_alt: ['吕祖百字碑', '百字碑', '百字铭'],
    collection: '其他',
    authors: [{ name: '吕洞宾（托名）', role: '撰', dynasty: '唐' }],
    dynasty: '不详',
    wsMainPage: '百字碑',
    base_edition: '明清民国通行单行本',
    summary: '全书百字概括内丹「养气忘言守，降心为不为」之要旨，明清民国流传极广（陆西星测疏见 ZW0017）。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '百字碑' }] }],
  },
  {
    id: 'OT0120',
    title: '大成捷要',
    title_alt: ['内丹大成捷要', '仙佛合宗大成捷要'],
    collection: '其他',
    authors: [{ name: '陈圆普', role: '校', dynasty: '民国' }],
    dynasty: '民国',
    wsMainPage: '大成捷要',
    base_edition: '民国石印本（京都白云观秉澄子陈圆普序）',
    summary: '清末民初广为传抄刊印的内丹实修总汇，由中岳嵩山崇福宫传出、白云观陈圆普作序，系统论述三元丹法与火候节次。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '大成捷要' }] }],
  },
  {
    id: 'OT0121',
    title: '增补玉匣记',
    title_alt: ['增补万全玉匣记', '玉匣记通书', '万全玉匣记', '玉匣记'],
    collection: '其他',
    authors: [{ name: '许逊（托名）', role: '撰', dynasty: '东晋' }],
    dynasty: '清',
    wsMainPage: '玉匣記',
    base_edition: '清末民国通行扩增本（已去维基文库编者现代导语）',
    summary: '清末民国民间流传最广的道教日用择吉通书，载三元五腊、诸神圣诞、十殿阎君圣诞、二十八宿、彭祖百忌及各类占验法诀（明代早期短本见 DZ1480B）。',
    convertOpts: {
      dropBeforeFirstHeading: true,
      skipSectionHeadings: [/^目錄$|^目录$|^前言$|^理論吉凶日篇$|^理论吉凶日篇$/],
      cleanHeading: (h) => h.replace(/^(?:理論吉凶日篇|理论吉凶日篇|民俗吉凶日篇|日常吉凶日篇|居家吉凶日篇|占卜篇|雜占篇|杂占篇)[\s　]+/, '').trim(),
    },
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '玉匣記' }] }],
  },
  {
    id: 'OT0122',
    title: '洞冥宝记',
    title_alt: ['游冥宝记'],
    collection: '其他',
    authors: [{ name: '洱源惟一子', role: '编', dynasty: '民国' }],
    dynasty: '民国',
    wsMainPage: '洞冥寶記',
    base_edition: '民国十四年（1925）云南洱源初刊本',
    summary: '民国时期西南与港台流传极广的劝善游冥善书，分十卷三十八回，借神仙导游幽冥诸殿与天界圣境警醒世人改过迁善。',
    volumes: [
      {
        juan: 0,
        title: '卷首（凡例、或问、序）',
        pages: [
          { page: '洞冥寶記/凡例', subTitle: '凡例' },
          { page: '洞冥寶記/或問', subTitle: '或问' },
          { page: '洞冥寶記/序', subTitle: '诸圣序文' },
        ],
      },
      { juan: 1, title: '卷一（第1–8回）', pages: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ page: `洞冥寶記/${n}` })) },
      { juan: 2, title: '卷二（第9–12回）', pages: [9, 10, 11, 12].map((n) => ({ page: `洞冥寶記/${n}` })) },
      { juan: 3, title: '卷三（第13–15回）', pages: [13, 14, 15].map((n) => ({ page: `洞冥寶記/${n}` })) },
      { juan: 4, title: '卷四（第16–18回）', pages: [16, 17, 18].map((n) => ({ page: `洞冥寶記/${n}` })) },
      { juan: 5, title: '卷五（第19–21回）', pages: [19, 20, 21].map((n) => ({ page: `洞冥寶記/${n}` })) },
      { juan: 6, title: '卷六（第22–24回）', pages: [22, 23, 24].map((n) => ({ page: `洞冥寶記/${n}` })) },
      { juan: 7, title: '卷七（第25–27回）', pages: [25, 26, 27].map((n) => ({ page: `洞冥寶記/${n}` })) },
      { juan: 8, title: '卷八（第28–30回）', pages: [28, 29, 30].map((n) => ({ page: `洞冥寶記/${n}` })) },
      { juan: 9, title: '卷九（第31–33回）', pages: [31, 32, 33].map((n) => ({ page: `洞冥寶記/${n}` })) },
      { juan: 10, title: '卷十（第34–38回、跋）', pages: [...[34, 35, 36, 37, 38].map((n) => ({ page: `洞冥寶記/${n}` })), { page: '洞冥寶記/跋', subTitle: '跋' }] },
    ],
  },
  {
    id: 'OT0123',
    title: '八仙得道传',
    title_alt: ['八仙得道', '八仙全传'],
    collection: '其他',
    authors: [{ name: '无垢道人', role: '撰', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '八仙得道',
    base_edition: '清同治七年（1868）成书，清末民国石印/铅印百回本',
    summary: '清末民国流传最广的道教神仙章回演义，全书一百回（本站按每十回编为一卷，共十卷），详述八仙修道得度之因缘并寓内丹修真之理。',
    volumes: Array.from({ length: 10 }, (_, idx) => {
      const start = idx * 10 + 1;
      const end = start + 9;
      return {
        juan: idx + 1,
        title: `卷${cn(idx + 1)}（第${start}–${end}回）`,
        pages: Array.from({ length: 10 }, (_, k) => ({ page: `八仙得道/${pad3(start + k)}` })),
      };
    }),
  },
  {
    id: 'OT0124',
    title: '无根树',
    title_alt: ['无根树词', '张三丰无根树'],
    collection: '其他',
    authors: [{ name: '张三丰（托名）', role: '撰', dynasty: '明' }],
    dynasty: '明',
    wsMainPage: '無根樹',
    base_edition: '清代《张三丰全书》及民国通行单行本',
    summary: '托名张三丰所作二十四首内丹道情词，清末民国丹道入门传诵极广。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '無根樹' }] }],
  },
  {
    id: 'OT0126',
    title: '太上玄门正一日诵早晚功课经',
    title_alt: ['正一玄门早晚功课经', '太上正一早晚功课经', '正一早晚功课经', '正一早课', '正一晚课'],
    collection: '其他',
    authors: [],
    dynasty: '清',
    wsMainPage: '太上玄门正一日诵早课',
    base_edition: '清末民国以来正一派宫观与道坛通行本',
    summary: '正一派宫观及散居道士每日卯酉二时日诵功课，分早课、晚课二卷，含澄清韵、步虚韵、八大神咒、《常清静经》《救苦妙经》《生天经》及天师与雷部诸真宝诰。',
    normalizeScript: 'trad',
    convertOpts: { dropBeforeFirstHeading: true },
    volumes: [
      { juan: 1, title: '卷一 正一日诵早课', pages: [{ page: '太上玄门正一日诵早课' }] },
      { juan: 2, title: '卷二 正一日诵晚课', pages: [{ page: '太上玄门正一日诵晚课' }] },
    ],
  },
  {
    id: 'OT0127',
    title: '福德正神金经',
    title_alt: ['福德正神土地真经', '太上老君说福德正神土地真经', '土地真经', '土地经', '地主经', '福德正神宝经'],
    collection: '其他',
    authors: [],
    dynasty: '清',
    wsMainPage: '福德正神金經',
    base_edition: '清末民国民间善堂与宫庙通行经本',
    summary: '清末民国基层乡社与宫庙朔望、社日及安宅祈福最常持诵的福德正神（土地公）真经，含福神咒、净心咒、明经咒、通神咒及经文收经偈。',
    convertOpts: {
      dropTitles: ['道經 > 福德正神金經', '福德正神金經'],
    },
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '福德正神金經' }] }],
  },
  {
    id: 'OT0129',
    title: '吕祖心经',
    title_alt: ['吕帝心经', '纯阳帝君心经', '纯阳吕祖心经'],
    collection: '其他',
    authors: [{ name: '吕洞宾（托名）', role: '撰', dynasty: '唐' }],
    dynasty: '清',
    wsMainPage: '呂祖心經',
    base_edition: '清末民国宫观与鸾堂通行单行本',
    summary: '清末民国流传极广的吕祖修心劝善短经，全篇四言韵文，以「天生万物，惟人最灵」「欲善其身，先治其心」为纲，畅论以正心治妄心、明心见性之要。',
    convertOpts: { dropTitles: ['呂祖心經'] },
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '呂祖心經' }] }],
  },
  {
    id: 'OT0130',
    title: '太上老君说天仙玉女碧霞元君护世弘济妙经',
    title_alt: ['碧霞元君护世弘济妙经', '碧霞元君护世弘恩宝经', '泰山碧霞元君护世弘济妙经', '泰山老母经', '泰山奶奶经'],
    collection: '其他',
    authors: [],
    dynasty: '明',
    wsMainPage: '太上老君說天仙玉女碧霞元君護世弘濟妙經',
    base_edition: '明清民国华北泰山香会及宫观通行经本',
    summary: '与《万历续道藏》所收《碧霞元君护国庇民普济保生妙经》（DZ1445）异本并行的泰山碧霞元君核心经典，述永寿二年太上老君于王屋洞天为碧霞元君演说护世弘济之法，文末附《碧霞元君宝诰》。',
    convertOpts: {
      dropTitles: ['太上老君說天仙玉女碧霞元君護世弘濟妙經', '太上老君說天仙玉女碧霞元君護世弘濟妙經 終'],
    },
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '太上老君說天仙玉女碧霞元君護世弘濟妙經' }] }],
  },
  {
    id: 'ZW0261',
    title: '女金丹法要',
    title_alt: ['女金丹', '坤道丹经', '真一坤宁妙品经', '坤宁经'],
    collection: '藏外道书',
    authors: [{ name: '傅金铨', role: '编', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '女金丹法要',
    base_edition: '清嘉庆道光间济一子傅金铨汇辑刊本（民国翻刻通行）',
    summary: '清代傅金铨（济一子）汇辑的女丹修炼代表专著，收《上药灵镜》《太阴炼形法》《先天玄微》《真一坤宁妙品经》及诸家女丹口诀，与《女丹合编》（KR5I0109）互为补足。',
    volumes: [{ juan: 1, title: '全一卷（卷上、卷下）', pages: [{ page: '女金丹法要' }] }],
  },
  // ZW0262《太上十三经注解》2026-12-28 已据清道光刊本三册公版扫描（NCPSSD-71005063..65）重录前三册并保留旧录独有《黄庭外景经》注与《无根树词》注于卷四，禁 wikisource 重抓覆盖
  /*
  {
    id: 'ZW0262',
    title: '太上十三经注解',
    title_alt: ['太上十三经全', '李涵虚太上十三经注解', '清静经李涵虚注', '无根树词注', '无根树词注解'],
    collection: '藏外道书',
    authors: [{ name: '李涵虚', role: '注', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '圓嶠內篇/太上十三經注解',
    base_edition: '清道光咸丰间李西月（涵虚）《圆峤内篇》本',
    summary: '内丹西派开山祖师李涵虚合注道教十三部核心经典，含《老子真传》《阴符经类解》《太上黄庭外景经》《清静经解》《玉枢经约解》《护命经约解》《日用经约解》《大通经约解》《赤文洞古经约解》《定观经约解》《五厨经解》《明镜匣经》《金谷经》并附《无根树词注解》，清末民国单行广传。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '圓嶠內篇/太上十三經注解' }] }],
  },
  */
  {
    id: 'ZW0263',
    title: '圆峤内篇',
    title_alt: ['李涵虚西派丹经', '后天串述', '后天串述文终经', '循途录', '李涵虚道情诗词杂著'],
    collection: '藏外道书',
    authors: [{ name: '李涵虚', role: '撰', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '圓嶠內篇',
    base_edition: '清道光咸丰间李西月（涵虚）《圆峤内篇》刻本',
    summary: '内丹西派祖师李涵虚代表作《圆峤内篇》未收三编合刊：卷一《后天串述文终经》（九层筑基入门次第）、卷二《循途录》（九层炼心功夫）、卷三《道情诗词杂著》。全编另含《道窍谈》（ZW0187）、《三车秘旨》（ZW0188）及《太上十三经注解》（ZW0262），至此六编全齐。',
    volumes: [
      { juan: 1, title: '卷一 後天串述文終經', pages: [{ page: '圓嶠內篇/后天串述文終經' }] },
      { juan: 2, title: '卷二 循途錄', pages: [{ page: '圓嶠內篇/循途录' }] },
      { juan: 3, title: '卷三 道情詩詞雜著', pages: [{ page: '圓嶠內篇/道情詩詞雜著' }] },
    ],
  },
  {
    id: 'OT0133',
    title: '梵音斗科',
    title_alt: ['大梵先天奏告科仪', '大梵先天奏告元科', '大梵先天奏告符秘', '礼斗科仪', '拜斗科仪', '先天斗科'],
    collection: '其他',
    authors: [{ name: '娄近垣', role: '撰', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '梵音斗科',
    base_edition: '清雍正间四色套印刊本（香港大学图书馆藏本）',
    summary: '清代龙虎山大真人娄近垣所撰礼斗奏告科仪名著（一名《大梵先天奏告科仪》），全二卷：卷上《大梵先天奏告元科》（本站 OT0022 仅收卷上），卷下补全《大梵先天奏告符秘》《文检》《先天奏告符盆二十八宿占验》与《先天奏告乐谱》，清末民国宫观礼斗拜斗与发奏科仪奉为圭臬。',
    volumes: [
      { juan: 1, title: '卷上 大梵先天奏告元科', pages: [{ page: '梵音斗科/卷上' }] },
      { juan: 2, title: '卷下 大梵先天奏告符秘', pages: [{ page: '梵音斗科/卷下' }] },
    ],
  },
  {
    id: 'OT0134',
    title: '吕祖说三世因果经',
    title_alt: ['吕祖三世因果说', '吕祖因果说', '纯阳吕祖三世因果经'],
    collection: '其他',
    authors: [{ name: '吕洞宾（托名）', role: '撰', dynasty: '唐' }],
    dynasty: '清',
    wsMainPage: '呂祖說三世因果經',
    base_edition: '清末民国善堂与鸾堂通行刊本',
    summary: '清末民国民间流传极广的吕祖降笔劝善因果经典，首载孚佑帝君自序、原序，详述前生今世因果报应与改过积善之理。',
    convertOpts: { dropTitles: ['呂祖說三世因果經'] },
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '呂祖說三世因果經' }] }],
  },
  {
    id: 'ZW0264',
    title: '指南针',
    title_alt: ['道书十二种指南针', '阴符经注刘一明', '黄庭经解', '金丹四百字解', '敲爻歌直解', '百字碑注', '无根树解', '修真九要'],
    collection: '藏外道书',
    authors: [{ name: '刘一明', role: '撰', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '道書十二種',
    base_edition: '清嘉庆至光绪庚辰（1880）刊《栖云山悟元子道书十二种》本',
    summary: '清代全真龙门派大师刘一明（悟元子）《道书十二种》核心合编《指南针》之未收七种全辑：卷一《阴符经注》、卷二《黄庭经解》、卷三《金丹四百字解》、卷四《敲爻歌直解》、卷五《百字碑注》、卷六《无根树解》、卷七《修真九要》。连同站内既有《周易阐真》至《修真辨难》《神室八法》《会心内集》诸编，《道书十二种》实修丹经体系至此完备。',
    volumes: [
      { juan: 1, title: '卷一 陰符經註', pages: [{ page: '陰符經註 (劉一明)' }] },
      { juan: 2, title: '卷二 黃庭經解', pages: [{ page: '黃庭經解' }] },
      { juan: 3, title: '卷三 金丹四百字解', pages: [{ page: '金丹四百字解' }] },
      { juan: 4, title: '卷四 敲爻歌直解', pages: [{ page: '敲爻歌直解' }] },
      { juan: 5, title: '卷五 百字碑註', pages: [{ page: '百字碑注 (劉一明)' }] },
      { juan: 6, title: '卷六 無根樹解', pages: [{ page: '無根樹解' }] },
      { juan: 7, title: '卷七 修真九要', pages: [{ page: '修真九要' }] },
    ],
  },
  {
    id: 'ZW0265',
    title: '金华直指女功正法',
    title_alt: ['女功正法', '陈撄宁删订金华直指女功正法', '陈撄宁女丹'],
    collection: '藏外道书',
    authors: [
      { name: '青霞灵阳道人', role: '撰', dynasty: '清' },
      { name: '陈撄宁', role: '校', dynasty: '民国' },
    ],
    dynasty: '民国',
    wsMainPage: '金華直指女功正法',
    base_edition: '民国上海翼化堂《扬善半月刊》陈撄宁删订刊本（参校清咸丰八年杨一羽刻本）',
    summary: '清代青霞灵阳道人所撰女丹功法专著，民国仙学大师陈撄宁据咸丰八年杨一羽刻本细加删订、去芜存菁并作长序评析女丹实修要领，为民国仙学复兴运动整理传统女丹典籍之代表作。',
    convertOpts: { dropTitles: ['《金華直指女功正法》', '金華直指女功正法'] },
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '金華直指女功正法' }] }],
  },
  {
    id: 'ZW0266',
    title: '文昌帝君阴骘文广义节录',
    title_alt: ['文昌帝君阴骘文广义', '阴骘文广义', '周安士阴骘文广义', '安士全书阴骘文广义'],
    collection: '藏外道书',
    authors: [{ name: '周安士', role: '注', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '安士全書/文昌帝君陰騭文廣義節錄',
    base_edition: '清康熙至民国通行《安士全书》刊本',
    summary: '清代周梦颜（安士）注疏《文昌帝君阴骘文》之经典广义本，分上下二卷，逐句融会儒道佛三教经史与感应事迹详加阐发，清末民国善堂翻刻宣讲极盛。',
    volumes: [
      { juan: 1, title: '卷上', pages: [{ page: '安士全書/文昌帝君陰騭文廣義節錄/卷上' }] },
      { juan: 2, title: '卷下', pages: [{ page: '安士全書/文昌帝君陰騭文廣義節錄/卷下' }] },
    ],
  },
  {
    id: 'ZW0267',
    title: '如是我闻',
    title_alt: ['古书隐楼藏书如是我闻', '闵一得如是我闻'],
    collection: '藏外道书',
    authors: [{ name: '闵一得', role: '编', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '如是我聞',
    base_edition: '清道光辑、光绪三十年（1904）重刻《古书隐楼藏书》第七册本',
    summary: '清代全真龙门金盖山派宗师闵一得（小艮）《古书隐楼藏书》第七册未收单篇，记述师承问难与清净修持要旨。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '如是我聞' }] }],
  },
  {
    id: 'ZW0268',
    title: '与林奋千先生书',
    title_alt: ['与林奋千书', '古书隐楼藏书与林奋千书', '闵一得与林奋千书'],
    collection: '藏外道书',
    authors: [{ name: '闵一得', role: '撰', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '與林奮千先生書',
    base_edition: '清道光辑、光绪三十年（1904）重刻《古书隐楼藏书》第十二册附刻本',
    summary: '清代闵一得《古书隐楼藏书》第十二册《清规玄妙》附刻未收单篇，以书札往还形式详答全真内丹修持与心性功夫关窍。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '與林奮千先生書' }] }],
  },
  /* ---------- 2026-12-18 补收公版古籍与老庄名注（OT0147–OT0161） ---------- */
  {
    id: 'OT0147',
    title: '老子想尔注',
    title_alt: ['想尔注', '道德经想尔注', '老子想尔注（敦煌本）'],
    collection: '其他',
    authors: [{ name: '张道陵（旧题）', role: '注', dynasty: '东汉' }],
    dynasty: '秦汉',
    wsMainPage: '老子想爾注',
    base_edition: '英藏敦煌写本 S.6825（Or.8210/S.6825，六朝残卷）',
    summary: '早期天师道解《老子》的注本，旧题张道陵（一说张鲁）撰。仅存敦煌写本 S.6825 残卷，起第三章末至第三十七章，以道诫与守道长生之义解《老》，原卷残缺处照留。',
    notes: '敦煌吐鲁番写本 Or.8210/S.6825（识典书目对应条目）',
    volumes: [{ juan: 1, title: '全一卷（残卷）', pages: [{ page: '老子想爾注' }] }],
  },
  {
    id: 'OT0148',
    title: '老子道德经解（憨山注）',
    title_alt: ['老子道德经憨山注', '老子道德经解', '道德经憨山注', '憨山道德经解', '老子道德经注（憨山）'],
    collection: '其他',
    authors: [{ name: '释德清', role: '注', dynasty: '明' }],
    dynasty: '明',
    wsMainPage: '老子道德經註',
    base_edition: '明万历间憨山大师德清刻本（清代屡次重刻）',
    summary: '明释德清（憨山）注。分叙意、上篇、下篇，以佛教心性之说解《老子》。',
    volumes: [
      { juan: 0, title: '序（叙意）', pages: [{ page: '老子道德經註/序' }] },
      { juan: 1, title: '上篇', pages: [{ page: '老子道德經註/上篇' }] },
      { juan: 2, title: '下篇', pages: [{ page: '老子道德經註/下篇' }] },
    ],
  },
  {
    id: 'OT0149',
    title: '老子衍',
    title_alt: ['船山老子衍', '王船山老子衍'],
    collection: '其他',
    authors: [{ name: '王夫之', role: '撰', dynasty: '明末清初' }],
    dynasty: '清',
    wsMainPage: '船山遺書/老子衍',
    base_edition: '清同治刻《船山遗书》本（原成书于清顺治十二年，1655）',
    summary: '王夫之逐章推演《老子》之作，成于清顺治十二年（1655），收入《船山遗书》，自序称不依傍汉宋旧注。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '船山遺書/老子衍' }] }],
  },
  {
    id: 'OT0150',
    title: '一贯天机直讲',
    title_alt: ['后觉道人一贯天机直讲', '魏尧一贯天机直讲'],
    collection: '其他',
    authors: [{ name: '魏尧', role: '撰', dynasty: '民国' }],
    dynasty: '民国',
    wsMainPage: '一貫天機直講',
    base_edition: '民国三十年（1941）后觉道人魏尧（则之）口讲刊本',
    summary: '民国三十年（1941）后觉道人魏尧（字则之）讲述，凡四十九讲，用白话讲性命双修、筑基炼己、周天火候与天元、人元丹法。',
    normalizeScript: 'trad',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '一貫天機直講' }] }],
  },
  // OT0151《吕祖金华宗旨阐幽问答》系 KR5I0046《金华宗旨》卷二《阐幽问答》全段重录（相似度 0.9636，KR5I0046 尚多「礼斗科仪」问及惠觉又志、后跋），2026-12-28 已并入 KR5I0046 别名，禁重抓重建
  /*
  {
    id: 'OT0151',
    title: '吕祖金华宗旨阐幽问答',
    title_alt: ['金华宗旨阐幽问答', '太乙金华宗旨阐幽问答'],
    collection: '其他',
    authors: [{ name: '惠觉', role: '撰', dynasty: '清' }],
    dynasty: '清',
    wsMainPage: '金華宗旨闡幽問答',
    base_edition: '清代刊本（《太乙金华宗旨》阐注问答单行本）',
    summary: '清代惠觉以师徒问答体阐发《太乙金华宗旨》回光守中、先天心性及动静修持要诀的丹道注疏。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '金華宗旨闡幽問答' }] }],
  },
  */
  {
    id: 'OT0152',
    title: '吕祖指玄篇诗注',
    title_alt: ['指玄篇诗注', '指玄三灿', '吕纯阳指玄篇白玉蟾注'],
    collection: '其他',
    authors: [
      { name: '吕洞宾（托名）', role: '撰', dynasty: '唐' },
      { name: '白玉蟾', role: '注', dynasty: '宋' },
    ],
    dynasty: '宋',
    wsMainPage: '呂祖指玄篇詩注',
    base_edition: '传统丹经单行刊本（题吕祖自序、白玉蟾注，与 DZ0263A《修真十书·杂著指玄篇》异书）',
    summary: '题唐吕纯阳真人撰、南宗五祖白玉蟾逐首注释的内丹七律诗注本，分《指玄三灿》上、中、下篇，歌咏铅汞龙虎与还丹火候之旨。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '呂祖指玄篇詩注' }] }],
  },
  {
    id: 'OT0153',
    title: '内炼金丹心法',
    title_alt: ['伍冲虚内炼金丹心法', '冲虚子内炼金丹心法'],
    collection: '其他',
    authors: [{ name: '伍守阳', role: '撰', dynasty: '明' }],
    dynasty: '明',
    wsMainPage: '內煉金丹心法',
    base_edition: '明清通行伍冲虚（守阳）内丹心法传本',
    summary: '题明代伍柳派宗师伍守阳（冲虚子）所著内丹心法专论，首列《生死说》，次分先后二天、药物、鼎器、火候、炼己、筑基、炼药、伏气、胎息九章，系统阐明内炼金丹次第。',
    normalizeScript: 'simp',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '內煉金丹心法' }] }],
  },
  {
    id: 'OT0154',
    title: '体真山人真诀语录',
    title_alt: ['汪东亭体真山人真诀语录', '体真山人语录'],
    collection: '其他',
    authors: [
      { name: '汪东亭', role: '述', dynasty: '清' },
      { name: '玄隐外史', role: '编', dynasty: '清' },
    ],
    dynasty: '清',
    wsMainPage: '體真山人真訣語錄',
    base_edition: '清末民国浙西门人玄隐外史笔录刊本',
    mergeWrapped: 74,
    summary: '清末内丹东派传人汪东亭（号体真山人）讲授丹道实修真诀、由浙西门人玄隐外史笔录而成的语录专著，直陈玄关一窍、静坐火候与师承口诀。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '體真山人真訣語錄' }] }],
  },
  {
    id: 'OT0155',
    title: '御制周颠仙人传',
    title_alt: ['周颠仙人传', '御制周颠僊人传', '周颠仙传'],
    collection: '其他',
    authors: [{ name: '朱元璋', role: '撰', dynasty: '明' }],
    dynasty: '明',
    wsMainPage: '御製周顛仙人傳',
    base_edition: '明洪武二十六年（1393）庐山御制碑刻及《国朝典故》传本',
    summary: '明太祖朱元璋于洪武二十六年亲撰并勒石庐山之神仙传记，详述奇人周颠仙在南昌、鄱阳湖战役与建康间屡显异迹、预言兴亡并隐去庐山天池之始末。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '御製周顛仙人傳' }] }],
  },
  {
    id: 'OT0156',
    title: '归藏（辑佚本）',
    title_alt: ['归藏', '传本归藏辑校', '归藏易'],
    collection: '其他',
    authors: [
      { name: '薛贞', role: '注', dynasty: '晋' },
      { name: '马国翰', role: '集', dynasty: '清' },
      { name: '严可均', role: '校', dynasty: '清' },
    ],
    dynasty: '先秦',
    wsMainPage: '歸藏',
    base_edition: '清马国翰《玉函山房辑佚书》及严可均辑校本（附晋薛贞注）',
    summary: '先秦三易之一《归藏》的传世辑佚本，收《启筮篇》及历代类书所引卦辞、繇辞与晋薛贞旧注，清代马国翰、严可均辑校。',
    normalizeScript: 'trad',
    volumes: [
      { juan: 1, title: '卷一 启筮篇', pages: [{ page: '歸藏/啟筮篇' }] },
      { juan: 2, title: '卷二 辑校', pages: [{ page: '歸藏/輯校' }] },
    ],
  },
  {
    id: 'OT0157',
    title: '洗髓经',
    title_alt: ['达摩洗髓经'],
    collection: '其他',
    authors: [{ name: '达摩（托名）', role: '撰', dynasty: '南北朝' }],
    dynasty: '明',
    wsMainPage: '洗髓經',
    base_edition: '明清以来传世《易筋》《洗髓》养生导引刻本',
    summary: '托名达摩，约出于明清，与《易筋经》相配。含总义、无始钟气至洗髓还原六篇及偈子，杂糅佛道炼气养神之说。',
    volumes: [
      {
        juan: 1,
        title: '全一卷',
        pages: [
          { page: '洗髓經' },
          { page: '洗髓經/第一' },
          { page: '洗髓經/第二' },
          { page: '洗髓經/第三' },
          { page: '洗髓經/第四' },
          { page: '洗髓經/第五' },
          { page: '洗髓經/第六' },
          { page: '洗髓經/偈子', subTitle: '偈子' },
        ],
      },
    ],
  },
  {
    id: 'OT0158',
    title: '素女经',
    title_alt: ['黄帝素女经'],
    collection: '其他',
    authors: [],
    dynasty: '秦汉',
    wsMainPage: '素女經',
    base_edition: '日本丹波康赖《医心方》所引及清叶德辉《双梅景闇丛书》辑本',
    summary: '古代房中养生书，托黄帝与素女、彭祖与采女问答，论阴阳交接、节欲保精与养生延年。原书久佚，清末叶德辉据日本丹波康赖《医心方》所引辑出。',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '素女經' }] }],
  },
  {
    id: 'OT0159',
    title: '洞玄子',
    title_alt: ['洞玄子房中术'],
    collection: '其他',
    authors: [{ name: '洞玄子', role: '撰', dynasty: '唐' }],
    dynasty: '隋唐五代',
    wsMainPage: '洞玄子',
    base_edition: '日本《医心方》引录及清叶德辉《双梅景闇丛书》辑本',
    summary: '房中养生书，撰人不详（或题唐张鼎），约出于唐代。原书久佚，清末叶德辉据《医心方》所引辑出，论阴阳交合、调神养性之法。',
    normalizeScript: 'trad',
    volumes: [{ juan: 1, title: '全一卷', pages: [{ page: '洞玄子' }] }],
  },
  {
    id: 'OT0160',
    title: '素女妙论',
    title_alt: ['神仙活谈录'],
    collection: '其他',
    authors: [],
    dynasty: '明',
    wsMainPage: '素女妙論',
    base_edition: '明刊《素女妙论》（一名《神仙活谈录》）传本',
    summary: '明代房中摄养专著（又名《神仙活谈录》），含序及原始、九势、浅深、大小长短、五欲五伤、四至九到、大伦、养生八篇，系统综述古代房中养身之论。',
    volumes: [
      {
        juan: 1,
        title: '全一卷',
        pages: [
          { page: '素女妙論/序', subTitle: '序' },
          { page: '素女妙論/原始篇', subTitle: '原始篇' },
          { page: '素女妙論/九勢篇', subTitle: '九勢篇' },
          { page: '素女妙論/淺深篇', subTitle: '淺深篇' },
          { page: '素女妙論/大小長短篇', subTitle: '大小長短篇' },
          { page: '素女妙論/五欲五傷篇', subTitle: '五欲五傷篇' },
          { page: '素女妙論/四至九到篇', subTitle: '四至九到篇' },
          { page: '素女妙論/大倫篇', subTitle: '大倫篇' },
          { page: '素女妙論/養生篇', subTitle: '養生篇' },
        ],
      },
    ],
  },
  {
    id: 'OT0161',
    title: '叶净能诗',
    title_alt: ['叶净能诗（敦煌本）', '敦煌变文叶净能诗', '叶法善变文'],
    collection: '其他',
    authors: [],
    dynasty: '隋唐五代',
    wsMainPage: '叶净能诗',
    base_edition: '英藏敦煌写本 S.6836（《中华道藏》道史仙传部亦收）',
    summary: '敦煌写本 S.6836 所存唐五代讲唱故事，叙道士叶净能（史称叶法善）得符修道、伏妖除魅，及携唐玄宗游月宫、往剑南观灯等事。',
    normalizeScript: 'trad',
    volumes: [{ juan: 1, title: '全一卷（残卷）', pages: [{ page: '叶净能诗' }] }],
  },
  {
    id: 'OT0162',
    title: '庄子翼附录（含庄子阙误）',
    title_alt: ['庄子阙误', '庄子翼附录', '庄子翼阙误'],
    collection: '其他',
    authors: [
      { name: '焦竑', role: '集', dynasty: '明' },
      { name: '陈景元', role: '撰', dynasty: '宋' },
    ],
    dynasty: '明',
    wsMainPage: '莊子翼 (四庫全書本)/闕誤',
    base_edition: '《钦定四库全书》本《庄子翼》书末所附（《庄子阙误》为宋陈景元撰）',
    summary: '明焦竑《庄子翼》（DZ1487B，本站《续道藏》本止于卷八）书末所附两卷，据《四库全书》本补收：卷一为宋陈景元《庄子阙误》，详载《庄子》三十三篇古今本异文与阙文；卷二为《庄子翼附录》，收司马迁《庄子列传》、阮籍《庄论》、王安石《庄子论》、苏轼《庄子祠堂记》、潘佑《赠别》、王雱《杂说》及李士表《庄子九论》。',
    notes: '据维基文库《莊子翼 (四庫全書本)/闕誤》整理，补回维基文库 SKchar 缺字（衒、跂、弦、鉉、揚、鬚、說、𨃠、軱等）并统一異寫（𫝊、𨗇、𫎇、𩔖、𤣥、𨽻、𡨋、𠈃、荘）',
    convertOpts: { unwrapPoem: true },
    volumes: [
      {
        juan: 1,
        title: '庄子阙误',
        pages: [{ page: '莊子翼 (四庫全書本)/闕誤' }],
        transformLines: (lines) => {
          const end = lines.findIndex((l) => l.includes('附録') || l.includes('附錄'));
          const part = (end >= 0 ? lines.slice(0, end) : lines).filter(
            (l) => l !== '欽定四庫全書' && l !== '莊子闕誤',
          );
          // 将篇名行（含 [注:〈計…字〉] 或〈訃七字〉）及「覽過南華經名氏」升为 [题:]
          return part.map((l) => {
            if (/^[^\s\[]+\[注:〈[計訃][^〉]+〉\]$/.test(l)) {
              const m = l.match(/^([^\s\[]+)(\[注:.*\])$/);
              if (m) return `[题:${m[1]}]\n${m[2]}`;
            }
            if (l === '覽過南華經名氏') return `[题:${l}]`;
            return l;
          }).flatMap((l) => l.split('\n'));
        },
      },
      {
        juan: 2,
        title: '庄子翼附录',
        pages: [{ page: '莊子翼 (四庫全書本)/闕誤' }],
        transformLines: (lines) => {
          const start = lines.findIndex((l) => l.includes('附録') || l.includes('附錄'));
          if (start < 0) return [];
          const part = lines.slice(start + 1).filter(
            (l) => l !== '欽定四庫全書' && !/^[莊荘]子翼附[録錄]$/.test(l),
          );
          const out: string[] = [];
          for (const l of part) {
            // 「莊子九論　李士表[注:〈元卓〉]夢蝶」拆为题、撰者注、首篇小标题
            const jiu = l.match(/^(莊子九論)[　 ]+(李士表\[注:〈元卓〉\])(夢蝶)$/);
            if (jiu) {
              out.push(`[题:${jiu[1]}]`, jiu[2], `[题2:${jiu[3]}]`);
              continue;
            }
            // 「篇名　撰者」拆为题与撰者行
            const essay = l.match(/^([^　]{2,8})[　 ]+([^　]{2,8})$/);
            if (essay && !/[。，]/.test(l)) {
              out.push(`[题:${essay[1]}]`, essay[2]);
              continue;
            }
            if (l === '莊子論下') {
              out.push(`[题:${l}]`);
              continue;
            }
            if (/^(?:解牛|藏舟|坐忘|壺子|[𤣥玄]珠|濠梁|墜車|道術)$/.test(l)) {
              out.push(`[题2:${l}]`);
              continue;
            }
            out.push(l);
          }
          return out;
        },
      },
    ],
  },
];
