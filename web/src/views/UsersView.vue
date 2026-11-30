<template>
  <div class="page">
    <PageHeader title="账户管理" sub="管理端多账户：admin 全权限，viewer 只读" />

    <a-alert type="info" show-icon class="mb-3">
      <template #message>角色权限</template>
      <template #description>
        <b>admin</b>：可使用电信登录、联通登录与账户管理全部功能。<b>viewer</b>：只读角色——
        当前控制台的三个功能页仅对管理员开放，viewer 登录后会被提示无权限并退出。
        至少保留一个 admin；不能删除当前登录的账户。
      </template>
    </a-alert>

    <a-card :bordered="false" title="账户">
      <template #extra>
        <a-button type="primary" size="small" @click="openCreate">新建账户</a-button>
      </template>
      <a-table
        size="small"
        :pagination="false"
        :columns="columns"
        :data-source="users"
        row-key="username"
        :loading="loading"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'username'">
            <span>{{ record.username }}</span>
            <a-tag v-if="record.username === me" color="blue" class="ml-2">当前登录</a-tag>
          </template>
          <template v-else-if="column.key === 'role'">
            <a-tag :color="record.role === 'admin' ? 'gold' : 'default'">
              {{ record.role === 'admin' ? '管理员' : '只读' }}
            </a-tag>
          </template>
          <template v-else-if="column.key === 'created_at'">
            <span class="num">{{ fmtTime(record.created_at) }}</span>
          </template>
          <template v-else-if="column.key === 'ops'">
            <a-button type="link" size="small" @click="openPassword(record)">改密码</a-button>
            <a-button
              v-if="record.role === 'viewer'"
              type="link" size="small"
              :disabled="record.username === me"
              @click="setRole(record, 'admin')"
            >提升为管理员</a-button>
            <a-button
              v-else
              type="link" size="small"
              :disabled="record.username === me"
              title="不能降级最后一个管理员"
              @click="setRole(record, 'viewer')"
            >降为只读</a-button>
            <a-popconfirm title="删除后该账户立即无法登录，确定？" @confirm="removeUser(record)">
              <a-button type="link" size="small" danger :disabled="record.username === me">删除</a-button>
            </a-popconfirm>
          </template>
        </template>
      </a-table>
    </a-card>

    <!-- 审计日志（admin-only，viewer 会 403）：auth.audit 在 15+ 处埋点，
         此前只有落盘没有读取口。倒序展示 + 动作/操作人筛选。 -->
    <a-card v-if="isAdmin" :bordered="false" title="审计日志" class="mt-4">
      <template #extra>
        <a-space class="audit-tools">
          <a-select
            v-model:value="auditAction"
            size="small"
            allow-clear
            placeholder="全部动作"
            class="audit-action-select"
            :options="auditActions.map((a) => ({ label: a, value: a }))"
          />
          <a-input v-model:value="auditActor" size="small" placeholder="操作人" class="audit-actor-input" allow-clear />
          <a-button size="small" :loading="auditLoading" @click="loadAudit">刷新</a-button>
          <a-popconfirm
            title="确定清空全部审计日志？此操作不可恢复。"
            ok-text="清空"
            cancel-text="取消"
            :ok-button-props="{ danger: true }"
            @confirm="clearAudit"
          >
            <a-button size="small" danger :loading="auditClearing" :disabled="auditTotal === 0">清空</a-button>
          </a-popconfirm>
        </a-space>
      </template>
      <a-table
        size="small"
        :columns="auditColumns"
        :data-source="auditRows"
        row-key="__i"
        :loading="auditLoading"
        :pagination="{ pageSize: 15, showSizeChanger: false }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'ts'">
            <span class="num">{{ fmtTime(record.ts) }}</span>
          </template>
          <template v-else-if="column.key === 'action'">
            <a-tag :color="auditTagColor(record.action)">{{ record.action }}</a-tag>
          </template>
          <template v-else-if="column.key === 'detail'">
            <span class="text-xs break-all">{{ record.detail || '—' }}</span>
          </template>
        </template>
      </a-table>
      <div class="text-xs text-slate-400 mt-2">共 {{ auditTotal }} 条 · 展示最近 {{ auditRows.length }} 条</div>
    </a-card>

    <!-- 新建账户 -->
    <a-modal v-model:open="createOpen" title="新建账户" :confirm-loading="saving" @ok="submitCreate">
      <a-form layout="vertical">
        <a-form-item label="用户名" required extra="2-32 位字母/数字/下划线/连字符">
          <a-input v-model:value="createForm.username" placeholder="如 ops-01" />
        </a-form-item>
        <a-form-item label="密码" required extra="至少 8 位">
          <a-input-password v-model:value="createForm.password" />
        </a-form-item>
        <a-form-item label="角色" required>
          <a-select v-model:value="createForm.role" :options="[{ label: '管理员（admin）', value: 'admin' }, { label: '只读（viewer）', value: 'viewer' }]" />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 改密码 -->
    <a-modal v-model:open="pwdOpen" :title="`改密码：${pwdTarget?.username || ''}`" :confirm-loading="saving" @ok="submitPassword">
      <a-form layout="vertical">
        <a-form-item label="新密码" required extra="至少 8 位；保存后该账户的现有登录会立即失效">
          <a-input-password v-model:value="pwdForm.password" />
        </a-form-item>
      </a-form>
    </a-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { App as AntApp } from 'ant-design-vue'
import PageHeader from '@/components/PageHeader.vue'
import client from '@/api/client'
import { auth } from '@/stores/auth'

// message 走 App.useApp() 的上下文实例（App.vue 已包 <a-app>）。
// 不能解构 App 组件对象本身——那是 undefined，调用 message.success()
// 会 TypeError，把成功路径（关弹窗、刷新列表）整个打断
const { message } = AntApp.useApp()

interface AdminUser {
  username: string
  role: 'admin' | 'viewer'
  created_at?: number
}

const users = ref<AdminUser[]>([])
const me = ref('')
const loading = ref(false)
const saving = ref(false)

// **必须显式给 columns**：a-table 靠 dataSource 非空时自动生成列，
// loading 阶段 users=[] 时列不存在，bodyCell 里读 column.key 直接
// TypeError——整个渲染树崩掉，之后数据到了也不再渲染（页面永远空表）
const columns = [
  { title: '用户名', key: 'username' },
  { title: '角色', key: 'role', width: 100 },
  { title: '创建时间', key: 'created_at', width: 170 },
  { title: '操作', key: 'ops', width: 280 },
]

const createOpen = ref(false)
const createForm = reactive({ username: '', password: '', role: 'viewer' })
const pwdOpen = ref(false)
const pwdTarget = ref<AdminUser | null>(null)
const pwdForm = reactive({ password: '' })

function fmtTime(t?: number) {
  if (!t) return '—'
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function load() {
  loading.value = true
  try {
    const { data } = await client.get('/auth/users')
    users.value = data.users || []
    me.value = data.me || auth.user?.username || ''
  } catch (e: any) {
    message.error(e?.response?.data?.error || '加载失败')
  } finally {
    loading.value = false
  }
}

function openCreate() {
  createForm.username = ''
  createForm.password = ''
  createForm.role = 'viewer'
  createOpen.value = true
}

async function submitCreate() {
  saving.value = true
  try {
    await client.post('/auth/users', { ...createForm })
    message.success(`已创建 ${createForm.username}`)
    createOpen.value = false
    await load()
  } catch (e: any) {
    message.error(e?.response?.data?.error || '创建失败')
  } finally {
    saving.value = false
  }
}

function openPassword(u: AdminUser) {
  pwdTarget.value = u
  pwdForm.password = ''
  pwdOpen.value = true
}

async function submitPassword() {
  if (!pwdTarget.value) return
  saving.value = true
  try {
    await client.patch(`/auth/users/${encodeURIComponent(pwdTarget.value.username)}`, { password: pwdForm.password })
    message.success('密码已更新，该账户旧会话已失效')
    pwdOpen.value = false
    await load()
  } catch (e: any) {
    message.error(e?.response?.data?.error || '修改失败')
  } finally {
    saving.value = false
  }
}

async function setRole(u: AdminUser, role: 'admin' | 'viewer') {
  try {
    await client.patch(`/auth/users/${encodeURIComponent(u.username)}`, { role })
    message.success(`已将 ${u.username} 设为 ${role === 'admin' ? '管理员' : '只读'}`)
    await load()
  } catch (e: any) {
    message.error(e?.response?.data?.error || '修改失败')
  }
}

async function removeUser(u: AdminUser) {
  try {
    await client.delete(`/auth/users/${encodeURIComponent(u.username)}`)
    message.success(`已删除 ${u.username}`)
    await load()
  } catch (e: any) {
    message.error(e?.response?.data?.error || '删除失败')
  }
}

// ── 审计日志（admin-only）──
const isAdmin = computed(() => auth.user?.role === 'admin')
const auditRows = ref<Array<{ ts: number; actor: string; action: string; target: string; detail: string; __i: number }>>([])
const auditActions = ref<string[]>([])
const auditTotal = ref(0)
const auditLoading = ref(false)
const auditClearing = ref(false)
const auditAction = ref<string | undefined>(undefined)
const auditActor = ref('')
let auditRequestId = 0
let auditDebounceTimer: ReturnType<typeof setTimeout> | null = null

const auditColumns = [
  { title: '时间', key: 'ts', width: 150 },
  { title: '操作人', dataIndex: 'actor', width: 110 },
  { title: '动作', key: 'action', width: 150 },
  { title: '对象', dataIndex: 'target', width: 150 },
  { title: '详情', key: 'detail', ellipsis: true },
]

function auditTagColor(action: string) {
  if (/delete|revoke|disable/i.test(action)) return 'red'
  if (/create|save|enable|login/i.test(action)) return 'green'
  return 'blue'
}

async function loadAudit() {
  const requestId = ++auditRequestId
  auditLoading.value = true
  try {
    const params = new URLSearchParams({ limit: '500' })
    if (auditAction.value) params.set('action', auditAction.value)
    if (auditActor.value.trim()) params.set('actor', auditActor.value.trim())
    const { data } = await client.get(`/auth/audit?${params}`)
    if (requestId !== auditRequestId) return
    auditRows.value = (data.rows || []).map((r: any, i: number) => ({ ...r, __i: i }))
    auditActions.value = data.actions || []
    auditTotal.value = data.total || 0
  } catch (e: any) {
    if (requestId !== auditRequestId) return
    if (e?.response?.status === 403) {
      auditRows.value = []
      auditActions.value = []
      auditTotal.value = 0
    } else {
      message.error(e?.response?.data?.error || '审计加载失败')
    }
  } finally {
    if (requestId === auditRequestId) auditLoading.value = false
  }
}

async function clearAudit() {
  // 作废清空前已经发出的查询，避免慢响应在清空完成后把旧日志写回表格。
  auditRequestId += 1
  auditLoading.value = false
  auditClearing.value = true
  try {
    await client.delete('/auth/audit')
    // 清空期间新发起的查询也一并作废，防止它们在清空成功后回填旧数据。
    auditRequestId += 1
    auditLoading.value = false
    auditAction.value = undefined
    auditActor.value = ''
    auditRows.value = []
    auditActions.value = []
    auditTotal.value = 0
    message.success('审计日志已清空')
  } catch (e: any) {
    message.error(e?.response?.data?.error || '清空失败')
  } finally {
    auditClearing.value = false
  }
}

onMounted(() => {
  load()
  if (isAdmin.value) {
    loadAudit()
  }
})

// 操作人按键输入做短 debounce；每个请求仍有序号保护，筛选变动立即作废旧响应。
watch([auditAction, auditActor], () => {
  if (!isAdmin.value) return
  auditRequestId += 1
  auditLoading.value = false
  if (auditDebounceTimer) clearTimeout(auditDebounceTimer)
  auditDebounceTimer = setTimeout(() => {
    auditDebounceTimer = null
    loadAudit()
  }, 180)
})

onBeforeUnmount(() => {
  if (auditDebounceTimer) clearTimeout(auditDebounceTimer)
  auditRequestId += 1
})
</script>

<style scoped>
/* 桌面端筛选器宽度写在这里而不是行内 style：手机端要整体改成两列网格，
   行内 style 的固定像素宽会顶穿视口 */
.audit-action-select {
  width: 180px;
}
.audit-actor-input {
  width: 120px;
}

/* 手机端：审计筛选器改为等宽两列 */
@media (max-width: 640px) {
  .audit-tools {
    display: grid !important;
    grid-template-columns: 1fr 1fr;
    gap: 8px !important;
    width: 100%;
  }
  .audit-tools :deep(.ant-space-item) {
    min-width: 0;
  }
  .audit-tools :deep(.ant-select),
  .audit-tools :deep(.ant-input-affix-wrapper),
  .audit-tools :deep(.ant-input) {
    width: 100% !important;
  }
  .audit-tools :deep(.ant-btn) {
    width: 100%;
  }
}
</style>
