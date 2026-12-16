/**
 * 名目的三种写法：节气、节日、目录的部与类等专名，英文界面仍写中文、旁附英文（如「洞真部 Cavern of Perfection」），
 * 繁体界面转繁体字形，简体照旧。英文写在 en.json（键为中文名）；名目须在这里或 calendar.ts 用 msg() 登记，npm run i18n 才收得到。
 */
import { getLang, msg, t } from '.';

/** 目录的部、丛书与三洞十二类 */
export const CATALOG_NAMES = [
  msg('洞真部'), msg('洞玄部'), msg('洞神部'), msg('太玄部'), msg('太平部'), msg('太清部'), msg('正一部'),
  msg('续道藏'), msg('藏外道书'), msg('其他'),
  msg('本文类'), msg('神符类'), msg('玉诀类'), msg('灵图类'), msg('谱录类'), msg('戒律类'),
  msg('威仪类'), msg('方法类'), msg('众术类'), msg('记传类'), msg('赞颂类'), msg('表奏类'),
];

/** 英文界面「中文 英文」，繁体界面繁体，简体原样；没登记的名目原样 */
export function zhName(zh: string): string {
  const lang = getLang();
  if (lang === 'en') {
    const en = t(zh);
    return en === zh ? zh : `${zh} ${en}`;
  }
  return lang === 'zh-Hant' ? t(zh) : zh;
}
/** 只写中文（竖排书脊、窄格等处）：繁体界面转繁体 */
export const zhOnly = (zh: string) => (getLang() === 'zh-Hant' ? t(zh) : zh);
/** 只要英文释名（写在中文旁另起一行时用）；非英文界面或没有英文时为空串 */
export const enGloss = (zh: string) => {
  if (getLang() !== 'en') return '';
  const en = t(zh);
  return en === zh ? '' : en;
};

/** 道韵的分类、投稿标签、同组功课（显示时 t()，英文只写英文）与宫观、韵腔（专名，zhName） */
export const AUDIO_NAMES = [
  msg('早晚功课与经韵'), msg('经典诵持'), msg('常用神咒'), msg('诸真宝诰'), msg('地方韵腔与科仪'), msg('道教古琴'),
  msg('UP主转载整理'), msg('原创诵读'), msg('原创发布'), msg('原创唱诵'), msg('琴家原创'), msg('非遗基地官号'),
  msg('早课'), msg('晚课'), msg('澄清韵'), msg('步虚韵'), msg('八大神咒'), msg('清静经'), msg('北斗经'), msg('三官经'), msg('玉枢经'),
  msg('吊挂'), msg('返魂香'), msg('白鹤飞'), msg('云乐歌'), msg('阴符经'), msg('丘祖忏悔文'), msg('皇忏'),
  msg('三皈依'), msg('倒卷帘'), msg('灵官咒'), msg('救苦经'), msg('解冤经'),
  msg('心印经'), msg('护命经'), msg('度厄经'), msg('升天经'), msg('解厄韵'), msg('三宝香'), msg('祝香咒'), msg('香赞'), msg('开天符'),
  msg('白云观'), msg('龙门洞'), msg('茅山'), msg('武当紫霄宫'), msg('龙虎山'), msg('永修天师宫'), msg('北极宫'),
  msg('台湾天师府'), msg('南岳大庙'), msg('蓬瀛仙馆'), msg('青羊宫'), msg('上海韵虹庙'),
  msg('瑞安马鞍山道院'), msg('泰山碧霞祠'), msg('武当琼台'), msg('南昌万寿宫'),
  msg('八仙宫'), msg('阁皂山'), msg('鹤鸣山'), msg('南岳'), msg('茅山乾元观'),
  msg('上海城隍庙'), msg('西安都城隍庙'), msg('台州玉仙宫'), msg('武汉长春观'), msg('苏州玄妙观'),
  msg('崂山'), msg('至德宫'), msg('武当太和宫'), msg('马来玉虚宫'), msg('广州三元宫'), msg('葛仙山'),
  msg('昆明龙泉观'), msg('香港黄大仙祠'), msg('海南玉蟾宫'), msg('吕祖宫'), msg('崂山太清宫'), msg('青城山'), msg('武当山'),
  msg('十方韵'), msg('武当韵'), msg('茅山韵'), msg('龙虎山韵'), msg('广府韵'), msg('清微韵'), msg('闽南语'), msg('广成韵'), msg('江南正一'),
  msg('灵宝韵'), msg('福州韵'), msg('浙江韵'), msg('阴韵'), msg('东北韵'), msg('上海韵'), msg('邕州韵'), msg('甘肃地方韵'),
  msg('禅和韵'), msg('苏州韵'),
];

/** 经目的时代（书目「朝代」一栏与道藏检索的朝代筛选；道史各期的名字另在道史译本里） */
export const ERA_NAMES = [
  msg('先秦'), msg('秦汉'), msg('魏晋南北朝'), msg('隋唐五代'), msg('宋'), msg('金元'), msg('明'), msg('清'), msg('民国'),
];
