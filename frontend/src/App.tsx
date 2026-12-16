import { lazy, Suspense } from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { GlobalSearch } from './components/Header';
import { Layout } from './components/Layout';
import { PageSkeleton } from './components/Skeleton';
import { BiliPlayerProvider } from './contexts/BiliPlayer';
import { ThemeProvider } from './contexts/ThemeContext';
import { CONTACT_EMAIL, mailto } from './lib/contact';
import { useTitle } from './lib/useTitle';
import { LangProvider, tn, useT } from './i18n';

// 各页面按路由拆包（首页也拆：每日一段、历日与圣诞的数据只有首页用，不压在每页都要下的主包里）
const Home = lazy(() => import('./pages/Home'));
const Daozang = lazy(() => import('./pages/Daozang'));
const Huizi = lazy(() => import('./pages/Huizi'));
const Audio = lazy(() => import('./pages/Audio'));
const Daoli = lazy(() => import('./pages/Daoli'));
const Daoshi = lazy(() => import('./pages/Daoshi'));
const About = lazy(() => import('./pages/About'));
const TextInfo = lazy(() => import('./pages/TextInfo'));
const HuiziInfo = lazy(() => import('./pages/HuiziInfo'));
// 书影校字：只在开发服务器上有（读写 docs/gaps 的清单），生产构建里整个去掉
const Proof = import.meta.env.DEV ? lazy(() => import('./pages/Proof')) : null;

function NotFound() {
  const t = useT();
  useTitle(t('页面不存在'));
  return (
    <div className="mx-auto max-w-xl py-16 text-center sm:py-24">
      <p className="font-kai text-6xl text-cinnabar">{t('无')}</p>
      <h1 className="mt-5 font-kai text-2xl tracking-title">{t('此页不存在')}</h1>
      <p className="mt-2 text-sm text-ink-soft">{t('网址可能有误，或者这一页已经移走。可以检索经文，或从下面回到常用的地方。')}</p>
      <GlobalSearch className="mx-auto mt-6 max-w-sm" />
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link to="/" className="btn btn-accent">
          {t('返回首页')}
        </Link>
        <Link to="/daozang" className="btn">
          {t('道藏')}
        </Link>
        <Link to="/huizi" className="btn">
          {t('讳字')}
        </Link>
        <Link to="/about" className="btn">
          {t('关于本站')}
        </Link>
      </div>
      <p className="mt-8 text-xs text-ink-soft">
        {tn('若是从本站某处点进来的，烦请来信告知：{mail}', {
          mail: (
            <a href={mailto(`【页面不存在】${location.pathname}`)} className="underline underline-offset-2 hover:text-cinnabar">
              {CONTACT_EMAIL}
            </a>
          ),
        })}
      </p>
    </div>
  );
}

export default function App() {
  return (
    <LangProvider>
    <ThemeProvider>
      <BrowserRouter>
        {/* 道韵播放器在路由外层：换页时不卸载，边听边读 */}
        <BiliPlayerProvider>
          <Suspense fallback={<PageSkeleton />}>
            <Routes>
              <Route element={<Layout />}>
                <Route index element={<Home />} />
                <Route path="daozang" element={<Daozang />} />
                {/* 稳定网址：/daozang/{编号}/{卷序}，如 /daozang/dz0001/3；省略卷序时打开第一卷 */}
                <Route path="daozang/:tid" element={<Daozang />} />
                <Route path="daozang/:tid/:juan" element={<Daozang />} />
                {/* 经目信息：静态段 info 优先于 :juan 匹配 */}
                <Route path="daozang/:tid/info" element={<TextInfo />} />
                <Route path="huizi" element={<Huizi />} />
                {/* 讳字信息：码位、结构、字形、出处、说明 */}
                <Route path="huizi/:id" element={<HuiziInfo />} />
                <Route path="daoli" element={<Daoli />} />
                <Route path="daoshi" element={<Daoshi />} />
                <Route path="audio" element={<Audio />} />
                <Route path="about" element={<About />} />
                {Proof && <Route path="proof" element={<Proof />} />}
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </Suspense>
        </BiliPlayerProvider>
      </BrowserRouter>
    </ThemeProvider>
    </LangProvider>
  );
}
