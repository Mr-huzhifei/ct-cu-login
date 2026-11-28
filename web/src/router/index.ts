import { createRouter, createWebHashHistory } from 'vue-router'
import { auth } from '@/stores/auth'

const Login = () => import('@/views/LoginView.vue')
const MainLayout = () => import('@/layouts/MainLayout.vue')
const Users = () => import('@/views/UsersView.vue')
const Telecom = () => import('@/views/TelecomLoginView.vue')
const Unicom = () => import('@/views/UnicomLoginView.vue')

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/login', component: Login, meta: { public: true } },
    {
      path: '/',
      component: MainLayout,
      children: [
        // 根路径默认进入高频的电信登录页
        { path: '', redirect: '/telecom' },
        { path: 'telecom', component: Telecom, meta: { title: '电信登录', key: 'telecom', adminOnly: true } },
        { path: 'unicom', component: Unicom, meta: { title: '联通登录', key: 'unicom', adminOnly: true } },
        { path: 'users', component: Users, meta: { title: '账户管理', key: 'users', adminOnly: true } },
        { path: ':pathMatch(.*)*', redirect: '/telecom' },
      ],
    },
  ],
})

router.beforeEach(async (to) => {
  if (to.meta.public) return true
  if (!auth.user) await auth.load()
  if (!auth.user) return { path: '/login' }
  if (to.meta.adminOnly && auth.user.role !== 'admin') return { path: '/login' }
  return true
})

export default router
