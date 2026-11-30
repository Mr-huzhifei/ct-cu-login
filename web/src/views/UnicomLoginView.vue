<template>
  <div class="page">
    <!-- 顶部运营商横幅 -->
    <div class="carrier-banner carrier-banner--unicom">
      <div class="carrier-banner-left">
        <div class="carrier-brand-icon carrier-brand-icon--unicom" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M8.8 8.4A3.6 3.6 0 1 0 8.8 15.6C11.2 15.6 12.8 8.4 15.2 8.4a3.6 3.6 0 1 1 0 7.2c-2.4 0-4-7.2-6.4-7.2Z" />
          </svg>
        </div>
        <div class="carrier-banner-titles">
          <div class="carrier-banner-title-row">
            <h2 class="carrier-banner-title">中国联通 · Token 在线获取通道</h2>
            <span class="carrier-banner-badge" :class="{ 'is-warn': !status.configured }">
              <span class="carrier-banner-dot" />
              {{ status.configured ? '通道就绪' : '未配置密钥' }}
            </span>
          </div>
          <p class="carrier-banner-sub">短信验证码登录，自动衔接腾讯防水墙校验，产出 token_online 与 ecs_token</p>
        </div>
      </div>
      <div class="carrier-banner-pills">
        <span class="carrier-pill"><ClockCircleOutlined />会话 {{ Math.round(status.flowTtlSeconds / 60) }} 分钟</span>
        <span class="carrier-pill"><SafetyCertificateOutlined />RSA-1024 + AES-GCM</span>
        <span class="carrier-pill"><ApiOutlined />默认尾号 {{ status.defaultAppidTail || '—' }}</span>
      </div>
    </div>

    <a-alert v-if="!status.configured" type="warning" show-icon>
      <template #message>服务未配置</template>
      <template #description>
        管理端进程缺少 <b>DUMATE_UNICOM_FLOW_SECRET</b> 环境变量（至少 32 字符）。
        推荐使用托盘启动器启动，或先执行 <code>npm run gen-secrets</code> 生成密钥。
      </template>
    </a-alert>

    <div class="carrier-grid">
      <a-card :bordered="false">
        <template #title>
          <span class="carrier-card-title">
            <span class="carrier-card-title-icon"><ThunderboltOutlined /></span>
            <span>联通 Token 在线获取助手</span>
          </span>
        </template>
        <template #extra>
          <span class="carrier-card-extra">
            <SafetyCertificateOutlined />
            同设备 ID 跨步保持 · 状态不落盘
          </span>
        </template>

        <div class="carrier-steps">
          <!-- 1. 手机号 -->
          <section class="carrier-step" :data-state="step1State">
            <div class="carrier-step-no">
              <CheckOutlined v-if="step1State === 'done'" />
              <span v-else>1</span>
            </div>
            <div class="carrier-step-main">
              <div class="carrier-step-head">
                <MobileOutlined class="carrier-step-icon" />
                <span class="carrier-step-title">联通手机号</span>
                <span class="carrier-step-state">
                  {{ step1State === 'done' ? '已就绪' : '必填' }}
                </span>
              </div>
              <a-input
                v-model:value="phone"
                :disabled="appidLocked"
                size="large"
                allow-clear
                inputmode="numeric"
                maxlength="11"
                placeholder="请输入 11 位中国联通手机号"
              >
                <template #prefix><MobileOutlined class="carrier-input-icon" /></template>
              </a-input>
            </div>
          </section>

          <!-- 2. appid -->
          <section class="carrier-step" :data-state="step2State">
            <div class="carrier-step-no">
              <CheckOutlined v-if="step2State === 'done'" />
              <span v-else>2</span>
            </div>
            <div class="carrier-step-main">
              <div class="carrier-step-head">
                <ApiOutlined class="carrier-step-icon" />
                <span class="carrier-step-title">客户端标识（appid）</span>
                <span class="carrier-step-state">{{ appidMode === 'random' ? '随机生成' : '自定义模式' }}</span>
              </div>
              <a-radio-group v-model:value="appidMode" size="small" :disabled="appidLocked">
                <a-radio-button value="random">随机 appid</a-radio-button>
                <a-radio-button value="custom">自定义 appid</a-radio-button>
              </a-radio-group>

              <div v-if="appidMode === 'random'" class="carrier-appid mt-2">
                <span class="carrier-appid-label">
                  <KeyOutlined />
                  随机
                </span>
                <span class="carrier-appid-tail" :title="appid">{{ appidHead }}…{{ appidTail }}</span>
                <a-button type="link" size="small" :disabled="appidLocked" @click="regenAppId">
                  <template #icon><SyncOutlined /></template>
                  换一个
                </a-button>
                <a-button type="link" size="small" @click="copyAppId">
                  <template #icon><CopyOutlined /></template>
                  复制
                </a-button>
              </div>
              <a-input
                v-else
                v-model:value="appid"
                :disabled="appidLocked"
                class="mt-2"
                size="large"
                allow-clear
                placeholder="粘贴自定义 appid（超过 20 字符才会生效）"
              >
                <template #prefix><KeyOutlined class="carrier-input-icon" /></template>
              </a-input>

              <div v-if="appidMode === 'random'" class="carrier-hint">
                采用标准随机骨架生成 162 位客户端标识，发送与登录全程保持一致。
              </div>
              <div v-else class="carrier-hint">
                留空或长度 ≤ 20 字符时，后端将自动回落到内置默认 appid（尾部 <code>{{ status.defaultAppidTail }}</code>）。
              </div>
            </div>
          </section>

          <!-- 3. 短信验证码 -->
          <section class="carrier-step" :data-state="step3State">
            <div class="carrier-step-no">
              <CheckOutlined v-if="step3State === 'done'" />
              <span v-else>3</span>
            </div>
            <div class="carrier-step-main">
              <div class="carrier-step-head">
                <MessageOutlined class="carrier-step-icon" />
                <span class="carrier-step-title">短信验证码</span>
                <span v-if="step3State === 'done'" class="carrier-step-state">已输入</span>
                <span v-else-if="codeSent" class="carrier-step-state">短信已下发</span>
                <span v-else class="carrier-step-state">待发送</span>
              </div>
              <div class="carrier-row">
                <a-input
                  v-model:value="code"
                  size="large"
                  allow-clear
                  inputmode="numeric"
                  maxlength="6"
                  placeholder="输入 6 位短信验证码"
                  @press-enter="doLogin"
                >
                  <template #prefix><MailOutlined class="carrier-input-icon" /></template>
                </a-input>
                <a-button
                  size="large"
                  :disabled="cooldown > 0 || sendLoading"
                  :loading="sendLoading"
                  @click="sendCode"
                >
                  <template #icon><SendOutlined /></template>
                  <template v-if="cooldown > 0">重新发送 ({{ cooldown }}s)</template>
                  <template v-else>{{ codeSent ? '重新发送' : '发送验证码' }}</template>
                </a-button>
              </div>
              <div class="carrier-hint">
                首次发送若触发 <strong>腾讯防水墙安全验证</strong>，完成滑块后将自动重发短信。
              </div>
            </div>
          </section>
        </div>

        <div class="carrier-actions">
          <span class="carrier-action-note">
            <InfoCircleOutlined />
            <span>{{ actionNote }}</span>
          </span>
          <a-button v-if="flow || result || appidLocked" :disabled="sendLoading || loginLoading" @click="resetFlow">
            <template #icon><ReloadOutlined /></template>
            换号 / 重新开始
          </a-button>
          <a-button
            type="primary"
            :disabled="!phoneValid || !codeValid"
            :loading="loginLoading"
            @click="doLogin"
          >
            <template #icon><ThunderboltOutlined /></template>
            {{ result ? '再登录一次' : '立即登录获取凭证' }}
          </a-button>
        </div>

        <a-alert v-if="message" :type="messageType" show-icon class="carrier-message" :message="message" />
      </a-card>

      <aside class="carrier-aside">
        <a-card :bordered="false">
          <template #title>
            <span class="carrier-card-title">
              <span class="carrier-card-title-icon"><KeyOutlined /></span>
              <span>{{ result ? '当前登录凭证' : '产物预览' }}</span>
            </span>
          </template>
          <template v-if="result">
            <div class="carrier-success">
              <CheckCircleFilled />
              <span>登录成功</span>
              <span class="carrier-result-note" style="margin-left: auto">已加入下方暂存列表</span>
            </div>

            <div class="carrier-result-block">
              <div class="carrier-result-label">
                <span>完整数据（5 段）</span>
                <span class="carrier-result-note">手机号#验证码#token_online#ecs_token#appid</span>
              </div>
              <div class="carrier-code">{{ result.full }}</div>
              <a-button type="primary" block @click="copyResult">
                <template #icon><CopyOutlined /></template>
                复制完整数据
              </a-button>
            </div>

            <div class="carrier-result-block">
              <div class="carrier-result-label">
                <span>精简格式（2 段）</span>
                <span class="carrier-result-note">token_online#appid</span>
              </div>
              <div class="carrier-code">{{ simple }}</div>
              <a-button block @click="copySimple">
                <template #icon><CopyOutlined /></template>
                复制 token_online#appid
              </a-button>
            </div>

            <div class="carrier-result-block">
              <div class="carrier-result-label">
                <span>字段拆解核对</span>
                <span class="carrier-result-note">仅供核对，请勿分段复制</span>
              </div>
              <div class="carrier-segments">
                <div v-for="seg in segments" :key="seg.key" class="carrier-segment">
                  <span class="carrier-segment-key">{{ seg.key }}</span>
                  <span class="carrier-segment-val" :title="seg.val">{{ seg.val || '（空）' }}</span>
                </div>
              </div>
            </div>
          </template>

          <div v-else class="carrier-empty">
            <div class="carrier-empty-icon">
              <KeyOutlined />
            </div>
            <div class="carrier-empty-title">登录成功后在此展示 Token 凭证</div>
            <ul class="carrier-empty-list">
              <li>完整 5 段：手机号#验证码#token_online#ecs_token#appid</li>
              <li>精简 2 段：token_online#appid（多数脚本使用）</li>
              <li>多账号连续获取时自动汇总到下方暂存列表</li>
            </ul>
          </div>
        </a-card>

        <!-- 批量暂存列表（仅保存在当前页面内存） -->
        <a-card v-if="history.length > 0" :bordered="false">
          <template #title>
            <span class="carrier-card-title">
              <span class="carrier-card-title-icon"><UnorderedListOutlined /></span>
              <span>本次已获取记录（{{ history.length }}）</span>
            </span>
          </template>
          <template #extra>
            <a-button type="link" size="small" danger @click="history = []">
              <template #icon><DeleteOutlined /></template>
              清空
            </a-button>
          </template>

          <div class="carrier-batch-list">
            <div v-for="(item, idx) in history" :key="item.phone + item.time" class="carrier-batch-item">
              <div class="carrier-batch-head">
                <span class="carrier-batch-phone">{{ item.phone }}</span>
                <span class="carrier-batch-time">{{ item.time }}</span>
                <a-space :size="2" style="margin-left: auto">
                  <a-button type="link" size="small" @click="doCopy(item.simple, `已复制 ${item.phone} 精简格式`)">精简</a-button>
                  <a-button type="link" size="small" @click="doCopy(item.full, `已复制 ${item.phone} 完整数据`)">完整</a-button>
                  <a-button type="link" size="small" danger @click="history.splice(idx, 1)">移除</a-button>
                </a-space>
              </div>
              <div class="carrier-batch-val" :title="item.simple">{{ item.simple }}</div>
            </div>
          </div>

          <div class="carrier-batch-actions">
            <a-button type="primary" block @click="copyAllSimple">
              <template #icon><CopyOutlined /></template>
              一键复制全部 token_online#appid（&amp; 分隔，共 {{ history.length }} 个）
            </a-button>
            <a-button block @click="copyAllFull">
              <template #icon><CopyOutlined /></template>
              一键复制全部完整数据（&amp; 分隔）
            </a-button>
          </div>
        </a-card>

        <a-card :bordered="false">
          <template #title>
            <span class="carrier-card-title">
              <span class="carrier-card-title-icon"><BookOutlined /></span>
              <span>使用说明</span>
            </span>
          </template>
          <div class="carrier-usage">
            <div class="carrier-usage-item">
              <span class="carrier-usage-no">1</span>
              <div>
                <div class="carrier-usage-title">完整 5 段格式</div>
                <pre class="carrier-code">手机号#验证码#token_online#ecs_token#appid</pre>
              </div>
            </div>
            <div class="carrier-usage-item">
              <span class="carrier-usage-no">2</span>
              <div>
                <div class="carrier-usage-title">精简 2 段格式</div>
                <pre class="carrier-code">token_online#appid</pre>
              </div>
            </div>
          </div>
        </a-card>
      </aside>
    </div>

    <div id="unicom-captcha" class="captcha-holder"></div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { message as antdMessage } from 'ant-design-vue'
import {
  ApiOutlined,
  BookOutlined,
  CheckCircleFilled,
  CheckOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  MailOutlined,
  MessageOutlined,
  MobileOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  SyncOutlined,
  ThunderboltOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons-vue'
import { fetchUnicomStatus, unicomSendCode, unicomValidate, unicomLogin } from '@/api/unicom'
import type { UnicomSendResult } from '@/api/unicom'
import { copyText } from '@/utils/clipboard'

const CAPTCHA_APPID = '195809716'

declare global {
  interface Window {
    TencentCaptcha?: any
  }
}

interface UnicomRecord {
  phone: string
  full: string
  simple: string
  time: string
}

const status = reactive({ configured: false, flowTtlSeconds: 600, defaultAppidTail: '' })

const phone = ref('')
const appidMode = ref<'random' | 'custom'>('random')
const appid = ref('')
// 请求发出后固定该流程的 appid；响应丢失时也不允许悄悄换值重试。
const appidLocked = ref(false)
const code = ref('')
const flow = ref('')
const codeSent = ref(false)
const cooldown = ref(0)
let cooldownTimer: ReturnType<typeof setInterval> | null = null

const result = ref<{ full: string } | null>(null)
const history = ref<UnicomRecord[]>([])
const sendLoading = ref(false)
const loginLoading = ref(false)
const message = ref('')
const messageType = ref<'info' | 'success' | 'warning' | 'error'>('info')

function toSimple(full: string) {
  const parts = full.split('#')
  return parts.length >= 5 ? `${parts[2]}#${parts[4]}` : full
}

const simple = computed(() => (result.value ? toSimple(result.value.full) : ''))

const segments = computed(() => {
  if (!result.value) return []
  const parts = result.value.full.split('#')
  const keys = ['手机号', '验证码', 'token_online', 'ecs_token', 'appid']
  return keys.map((key, i) => ({ key, val: parts[i] || '' }))
})

const appidHead = computed(() => appid.value.slice(0, 10))
const appidTail = computed(() => appid.value.slice(-6))

const phoneValid = computed(() => /^1\d{10}$/.test(phone.value.trim()))
const codeValid = computed(() => /^\d{4,8}$/.test(code.value.trim()))

const actionNote = computed(() => {
  // 不写「右侧」：手机端按钮在下方纵向排列，方向词会误导
  if (result.value) return '凭证已生成并加入下方暂存列表；换号请点「换号 / 重新开始」。'
  if (codeSent.value) return '短信已发出，填写验证码后点击下方按钮完成登录。'
  return '填写手机号并发送短信验证码。'
})

const step1State = computed(() => (phoneValid.value ? 'done' : 'active'))
const step2State = computed(() => {
  if (!phoneValid.value) return 'idle'
  if (appidMode.value === 'random') return 'done'
  return appid.value.trim() ? 'done' : 'active'
})
const step3State = computed(() => {
  if (!phoneValid.value) return 'idle'
  if (codeValid.value) return 'done'
  return 'active'
})

function startCooldown(seconds = 60) {
  stopCooldown()
  cooldown.value = seconds
  cooldownTimer = setInterval(() => {
    if (cooldown.value <= 1) {
      stopCooldown()
    } else {
      cooldown.value -= 1
    }
  }, 1000)
}

function stopCooldown() {
  if (cooldownTimer) {
    clearInterval(cooldownTimer)
    cooldownTimer = null
  }
  cooldown.value = 0
}

onBeforeUnmount(() => {
  stopCooldown()
})

onMounted(async () => {
  try {
    Object.assign(status, await fetchUnicomStatus())
  } catch {
    // 状态探针失败不影响页面主体
  }
  if (appidMode.value === 'random') appid.value = generateAppId()
})

function show(text: string, type: 'info' | 'success' | 'warning' | 'error' = 'info') {
  message.value = text
  messageType.value = type
}

function generateAppId(): string {
  const rnd = () => String(Math.floor(Math.random() * 10))
  return (
    rnd() + 'f' + rnd() + 'af' +
    rnd() + rnd() + 'ad' +
    rnd() + '912d306b5053abf90c7ebbb695887bc' +
    '870ae0706d573c348539c26c5c0a878641fcc0d3e90acb9be1e6ef858a' +
    '59af546f3c826988332376b7d18c8ea2398ee3a9c3db947e2471d32a49612'
  )
}

watch(appidMode, (mode) => {
  if (mode === 'random') appid.value = generateAppId()
  else appid.value = ''
})

function regenAppId() {
  appid.value = generateAppId()
  show('已生成新的随机 appid', 'info')
}

function getAppId(): string {
  if (appidMode.value === 'random' && !appid.value) {
    appid.value = generateAppId()
  }
  return appid.value || ''
}

function resetFlow() {
  stopCooldown()
  phone.value = ''
  flow.value = ''
  code.value = ''
  codeSent.value = false
  result.value = null
  message.value = ''
  appidLocked.value = false
  if (appidMode.value === 'random') appid.value = generateAppId()
}

async function doCopy(text: string, msg: string) {
  const ok = await copyText(text)
  if (ok) antdMessage.success(msg)
  else antdMessage.error('复制失败，请手动选中复制')
}

async function copyAppId() {
  const v = getAppId()
  if (!v) return
  await doCopy(v, '已复制 appid')
}

async function sendCode() {
  const p = phone.value.trim()
  if (!/^1\d{10}$/.test(p)) {
    show('请填写正确的 11 位手机号', 'error')
    return
  }
  // 首次请求可能已经在上游成功但响应丢失；发送前锁定，避免重试换 appid。
  appidLocked.value = true
  sendLoading.value = true
  show('发送中...')
  try {
    const r: UnicomSendResult = await unicomSendCode(p, getAppId(), flow.value, '')
    if (r.status === 'success') {
      flow.value = r.flow || flow.value
      codeSent.value = true
      startCooldown(60)
      show(r.msg || '验证码已发送', 'success')
    } else if (r.status === 'need_captcha') {
      flow.value = r.flow || flow.value
      show(r.msg || '需要安全验证', 'warning')
      await startCaptcha(p, r.mobile || '')
    } else {
      show(r.msg || '发送失败', 'error')
    }
  } catch (e: any) {
    show(e?.response?.data?.msg || '网络错误', 'error')
  } finally {
    sendLoading.value = false
  }
}

function startCaptcha(phoneValue: string, mobileHex: string): Promise<void> {
  return new Promise((resolve) => {
    const TencentCaptcha = window.TencentCaptcha
    if (typeof TencentCaptcha !== 'function') {
      show('验证码组件未加载，请刷新页面重试', 'error')
      resolve()
      return
    }
    const captcha = new TencentCaptcha(CAPTCHA_APPID, async (res: any) => {
      if (res.ret === 0) {
        try {
          const v = await unicomValidate(res.ticket, res.randstr, mobileHex, flow.value, phoneValue, getAppId())
          if (v.status === 'success' && v.resultToken) {
            flow.value = v.flow || flow.value
            const sd = await unicomSendCode(phoneValue, getAppId(), flow.value, v.resultToken)
            if (sd.status === 'success') {
              flow.value = sd.flow || flow.value
              codeSent.value = true
              startCooldown(60)
              show(sd.msg || '验证码已发送', 'success')
            } else {
              show(sd.msg || '发送失败', 'error')
            }
          } else {
            show(v.msg || '安全验证失败', 'error')
          }
        } catch (e: any) {
          show(e?.response?.data?.msg || '网络错误', 'error')
        }
      } else {
        show('已取消安全验证', 'error')
      }
      resolve()
    })
    captcha.show()
  })
}

async function doLogin() {
  const p = phone.value.trim()
  const c = code.value.trim()
  if (!/^1\d{10}$/.test(p)) {
    show('请填写正确的 11 位手机号', 'error')
    return
  }
  if (!c) {
    show('请填写短信验证码', 'error')
    return
  }
  loginLoading.value = true
  show('正在登录...')
  try {
    const r = await unicomLogin(p, c, getAppId(), flow.value)
    if (r.status === 'success' && r.full) {
      result.value = { full: r.full }
      stopCooldown()
      const now = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
      const entry: UnicomRecord = {
        phone: p,
        full: r.full,
        simple: toSimple(r.full),
        time,
      }
      const existingIdx = history.value.findIndex((x) => x.phone === p)
      if (existingIdx >= 0) history.value.splice(existingIdx, 1, entry)
      else history.value.unshift(entry)
      show('登录成功', 'success')
    } else {
      show(r.msg || '登录失败', 'error')
    }
  } catch (e: any) {
    show(e?.response?.data?.msg || '网络错误', 'error')
  } finally {
    loginLoading.value = false
  }
}

async function copyResult() {
  if (!result.value) return
  await doCopy(result.value.full, '已复制完整数据')
}

async function copySimple() {
  if (!simple.value) {
    antdMessage.error('数据格式异常')
    return
  }
  await doCopy(simple.value, '已复制 token_online#appid')
}

async function copyAllSimple() {
  const joined = history.value.map((x) => x.simple).join('&')
  await doCopy(joined, `已复制 ${history.value.length} 条 token_online#appid（& 分隔）`)
}

async function copyAllFull() {
  const joined = history.value.map((x) => x.full).join('&')
  await doCopy(joined, `已复制 ${history.value.length} 条完整数据（& 分隔）`)
}
</script>

<style scoped>
.carrier-segments {
  border: 1px solid var(--lab-border);
  border-radius: 10px;
  overflow: hidden;
}
.carrier-segment {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 10px;
  padding: 7px 12px;
  font-size: 11.5px;
}
.carrier-segment + .carrier-segment {
  border-top: 1px solid var(--lab-border);
}
.carrier-segment:nth-child(even) {
  background: var(--lab-surface-2);
}
.carrier-segment-key {
  color: var(--lab-text-mute);
  font-family: var(--lab-mono);
}
.carrier-segment-val {
  font-family: var(--lab-mono);
  color: var(--lab-text-sub);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.captcha-holder {
  min-height: 0;
}
</style>
