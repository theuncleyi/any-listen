import type { Component, ComponentProps } from 'svelte'

// import Vue from 'vue'
import Loading from '@/components/layout/Loading.svelte'
import type Router from '@/plugins/svelte-spa-router/Router.svelte'

// 首屏代码分割：路由组件按需懒加载，缩小入口包体积（各页面只在进入时下载）
const lazy = (loader: () => Promise<{ default: Component }>) => ({
  component: loader,
  loadingComponent: Loading,
})

const routes: ComponentProps<typeof Router>['routes'] = {
  '/': lazy(() => import('@/views/Home/index.svelte')),
  '/online': lazy(() => import('@/views/Online/index.svelte')),
  '/online/songlist': lazy(() => import('@/views/Online/Songlist/detail/Detail.svelte')),
  '/online/topSongs': lazy(() => import('@/views/Online/TopSongs/detail/Detail.svelte')),
  '/library': lazy(() => import('@/views/Library/index.svelte')),
  '/artist': lazy(() => import('@/views/Artist/index.svelte')),
  '/rating': lazy(() => import('@/views/Rating/index.svelte')),
  '/songList/list': lazy(() => import('@/views/Search/index.svelte')),
  '/songList/detail': lazy(() => import('@/views/Search/index.svelte')),
  '/topSongs': lazy(() => import('@/views/Search/index.svelte')),
  '/list': lazy(() => import('@/views/Search/index.svelte')),
  '/download': lazy(() => import('@/views/Download/index.svelte')),
  '/stats': lazy(() => import('@/views/Stats/index.svelte')),
  '/settings': lazy(() => import('@/views/Setting/index.svelte')),
  '/extenstion': lazy(() => import('@/views/Extenstion/index.svelte')),
  '*': lazy(() => import('@/views/Library/index.svelte')),
}

// export const query = derived(
//   querystring,
//   (_querystring = '') => {
//     return parseUrlParams(_querystring)
//   },
// )

export default routes

export {
  getLocation,
  link,
  location,
  push,
  query,
  replace,
  buildQueryParams,
  type Params,
} from '@/plugins/svelte-spa-router/navigator'
