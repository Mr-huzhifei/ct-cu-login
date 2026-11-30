<template>
  <a-layout class="min-h-screen lab-shell">
    <!-- 手机端：侧栏变成抽屉浮层，点遮罩收起 -->
    <div v-if="isMobile && !collapsed" class="mobile-sider-mask" @click="collapsed = true" />
    <a-layout-sider
      v-model:collapsed="collapsed"
      collapsible
      :width="216"
      :collapsed-width="isMobile ? 0 : 80"
      :trigger="isMobile ? null : undefined"
      breakpoint="md"
      class="lab-sider"
      :class="{ 'is-mobile': isMobile }"
      @breakpoint="onBreakpoint"
    >
      <div class="lab-logo">
        <span class="logo-mark"><AppLogo :size="19" /></span>
        <span v-if="!collapsed" class="logo-text">飞星阁<span class="logo-accent">控制台</span></span>
      </div>
      <a-menu theme="light" mode="inline" :selected-keys="selectedKeys" @click="onMenu">
        <!-- 电信登录：双弧信号与终端标识 -->
        <a-menu-item v-if="isAdmin" key="telecom">
          <template #icon>
            <span role="img" aria-label="telecom" class="anticon">
              <svg viewBox="0 0 20 20" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                <path d="M13.8 4.2a6.5 6.5 0 1 0 0 11.6" />
                <path d="M11.6 7a3.5 3.5 0 1 0 0 6" />
                <circle cx="14.5" cy="10" r="1.4" fill="currentColor" stroke="none" />
              </svg>
            </span>
          </template>
          <span>电信登录</span>
        </a-menu-item>
        <!-- 联通登录：无限联结双环标识 -->
        <a-menu-item v-if="isAdmin" key="unicom">
          <template #icon>
            <span role="img" aria-label="unicom" class="anticon">
              <svg viewBox="0 0 20 20" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                <path d="M7.5 7A3 3 0 1 0 7.5 13C9.5 13 10.5 7 12.5 7a3 3 0 1 1 0 6c-2 0-3-6-5-6Z" />
              </svg>
            </span>
          </template>
          <span>联通登录</span>
        </a-menu-item>
        <!-- 账户管理 -->
        <a-menu-item v-if="isAdmin" key="users">
          <template #icon><SafetyCertificateOutlined /></template>
          <span>账户管理</span>
        </a-menu-item>
      </a-menu>
    </a-layout-sider>
    <a-layout class="lab-main">
      <a-layout-header class="lab-header">
        <div class="lab-left">
          <!-- 手机端侧栏收起后唯一入口：汉堡按钮 -->
          <button
            v-if="isMobile"
            type="button"
            class="mobile-menu-btn"
            aria-label="切换菜单"
            @click="collapsed = !collapsed"
          >
            <MenuUnfoldOutlined v-if="collapsed" />
            <MenuFoldOutlined v-else />
          </button>
          <div class="lab-crumb">
            <span class="crumb-root">控制台</span>
            <span class="crumb-sep">/</span>
            <span class="crumb-cur">{{ currentTitle }}</span>
          </div>
        </div>
        <a-space :size="10">
          <a-tag class="user-tag">
            <UserOutlined class="mr-1" />{{ auth.user?.username }}
          </a-tag>
          <a-button size="small" class="ghost-btn" @click="onLogout">
            <template #icon><LogoutOutlined /></template>
            退出
          </a-button>
        </a-space>
      </a-layout-header>
      <a-layout-content class="lab-content">
        <router-view />
      </a-layout-content>
    </a-layout>
  </a-layout>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  SafetyCertificateOutlined,
  UserOutlined,
  LogoutOutlined,
  MenuUnfoldOutlined,
  MenuFoldOutlined,
} from '@ant-design/icons-vue'
import AppLogo from '@/components/AppLogo.vue'
import { auth, isAdmin } from '@/stores/auth'

const collapsed = ref(false)
const isMobile = ref(false)
const router = useRouter()
const route = useRoute()

// AntD Sider 的 breakpoint 在跨过 md（768px）时回调。
// 手机端强制收起成 0 宽抽屉（见模板 :collapsed-width），桌面端恢复图标条。
function onBreakpoint(broken: boolean) {
  isMobile.value = broken
  if (broken) collapsed.value = true
}

const selectedKeys = computed(() => [String(route.meta.key || 'users')])
const currentTitle = computed(() => String(route.meta.title || '账户管理'))

function onMenu({ key }: { key: string }) {
  router.push(`/${key}`)
  // 手机端选完菜单直接收起抽屉，不然遮罩挡住内容还得再点一次
  if (isMobile.value) collapsed.value = true
}

async function onLogout() {
  await auth.logout()
  router.push('/login')
}
</script>

<style scoped>
.lab-shell {
  background: transparent;
}
/* 侧栏变 fixed 后脱离文档流，主区需要自己撑满并禁止横向溢出 */
.lab-main {
  min-width: 0;
  flex: 1;
  overflow-x: hidden;
}

/* 手机端：遮罩 + 侧栏抽屉浮层 */
.mobile-sider-mask {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.42);
  backdrop-filter: blur(2px);
  z-index: 95;
}
.lab-sider.is-mobile {
  position: fixed !important;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 100;
  height: 100vh;
  overflow-y: auto;
  box-shadow: 0 12px 36px rgba(15, 23, 42, 0.18);
}
/* 收起后宽度是 0，但 1px 右边框还会在屏幕左缘留一条竖线——手机端去掉边框 */
.lab-sider.is-mobile.ant-layout-sider-collapsed {
  border-right: none;
}
.mobile-menu-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  border: 1px solid var(--lab-border-strong);
  background: var(--lab-surface);
  color: var(--lab-text);
  font-size: 15px;
  flex: none;
  cursor: pointer;
}

.lab-sider {
  background: #edf1f6 !important;
  border-right: 1px solid var(--lab-border);
}
.lab-sider :deep(.ant-layout-sider-trigger) {
  background: #e4e9f0;
  border-top: 1px solid var(--lab-border);
  color: var(--lab-text-mute);
}
.lab-logo {
  height: 60px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 18px;
  border-bottom: 1px solid var(--lab-border);
}
.lab-sider.ant-layout-sider-collapsed .lab-logo {
  padding: 0;
  justify-content: center;
}
.logo-mark {
  width: 30px;
  height: 30px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
}
.logo-mark:hover {
  transform: translateY(-1px);
}
.logo-text {
  font-family: var(--lab-display);
  color: var(--lab-text);
  font-weight: 600;
  font-size: 14px;
  letter-spacing: 0.6px;
  white-space: nowrap;
}
.logo-accent {
  color: var(--lab-primary);
  margin-left: 3px;
}
.lab-sider :deep(.ant-menu) {
  background: transparent;
  border-inline-end: none !important;
  padding: 10px 10px 0;
}
.lab-sider :deep(.ant-menu-item) {
  border-radius: 9px;
  margin: 3px 0;
  height: 40px;
  line-height: 40px;
  font-size: 13px;
  position: relative;
}
.lab-sider :deep(.ant-menu-item-selected) {
  background: var(--lab-primary-dim) !important;
  color: var(--lab-primary) !important;
  font-weight: 600;
}
.lab-sider :deep(.ant-menu-item-selected)::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 18px;
  border-radius: 0 3px 3px 0;
  background: var(--lab-primary);
  box-shadow: 0 0 8px rgba(61, 95, 224, 0.5);
}
.lab-sider :deep(.ant-menu-item-selected .anticon) {
  color: var(--lab-primary);
}

.lab-left {
  display: flex;
  align-items: center;
  gap: 18px;
  min-width: 0;
}

.lab-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
  height: 58px;
  line-height: 58px;
  background: rgba(255, 255, 255, 0.82);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--lab-border);
  position: sticky;
  top: 0;
  z-index: 10;
}
.lab-crumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.crumb-root {
  color: var(--lab-text-mute);
}
.crumb-sep {
  color: #b6c0cd;
}
.crumb-cur {
  color: var(--lab-text);
  font-weight: 600;
  font-family: var(--lab-display);
  letter-spacing: 0.3px;
}
.user-tag {
  border-radius: 999px;
  padding: 2px 12px;
  background: var(--lab-primary-dim);
  border-color: var(--lab-primary-line);
  color: var(--lab-primary);
  font-family: var(--lab-mono);
  font-size: 11.5px;
}

.lab-content {
  margin: 20px;
}
@media (min-width: 1440px) {
  .lab-content {
    margin: 24px 28px 28px;
  }
}

/* 窄屏顶栏：允许折行而不是横向滚动——滚动条在 sticky 顶栏上会切掉退出按钮 */
@media (max-width: 900px) {
  .lab-header {
    height: auto;
    min-height: 52px;
    line-height: 1.4;
    padding: 8px 12px;
    flex-wrap: wrap;
    gap: 8px;
  }
  .lab-left {
    flex-wrap: wrap;
    gap: 8px;
    flex: 1 1 auto;
    max-width: 100%;
  }
  .crumb-root,
  .crumb-sep {
    display: none;
  }
}

@media (max-width: 640px) {
  .lab-content {
    margin: 10px;
  }
  .user-tag {
    display: none;
  }
}
</style>
