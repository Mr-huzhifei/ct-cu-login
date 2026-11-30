<template>
  <div class="page">
    <!-- 顶部运营商横幅 -->
    <div class="carrier-banner">
      <div class="carrier-banner-left">
        <div class="carrier-brand-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M16.5 4.8a8 8 0 1 0 0 14.4" />
            <path d="M13.8 8.2a4.4 4.4 0 1 0 0 7.6" />
            <circle cx="17.5" cy="12" r="1.8" fill="currentColor" stroke="none" />
          </svg>
        </div>
        <div class="carrier-banner-titles">
          <div class="carrier-banner-title-row">
            <h2 class="carrier-banner-title">中国电信 · 设备绑定通道</h2>
            <span class="carrier-banner-badge" :class="{ 'is-warn': !status.configured }">
              <span class="carrier-banner-dot" />
              {{ status.configured ? '通道就绪' : '未配置密钥' }}
            </span>
          </div>
          <p class="carrier-banner-sub">获取图片验证码 → 发送短信 → 登录绑定虚拟设备，产出 16 位 androidId</p>
        </div>
      </div>
      <div class="carrier-banner-pills">
        <span class="carrier-pill"><ClockCircleOutlined />会话 {{ Math.round(status.flowTtlSeconds / 60) }} 分钟</span>
        <span class="carrier-pill"><PictureOutlined />图形码 {{ status.captchaPerMin }} 次/分</span>
        <span class="carrier-pill"><MessageOutlined />短信 {{ status.smsPerMin }} 次/分</span>
      </div>
    </div>

    <a-alert v-if="!status.configured" type="warning" show-icon>
      <template #message>服务未配置</template>
      <template #description>
        管理端进程缺少 <b>DUMATE_TELECOM_FLOW_SECRET</b> 环境变量（至少 32 字符）。
        推荐使用托盘启动器启动，或先执行 <code>npm run gen-secrets</code> 生成密钥。
      </template>
    </a-alert>

    <div class="carrier-grid">
      <a-card :bordered="false">
        <template #title>
          <span class="carrier-card-title">
            <span class="carrier-card-title-icon"><MobileOutlined /></span>
            <span>绑定新的登录设备</span>
          </span>
        </template>
        <template #extra>
          <span class="carrier-card-extra">
            <SafetyCertificateOutlined />
            AES-GCM 加密会话 · 状态不落盘
          </span>
        </template>

        <div class="carrier-steps">
          <!-- 1. 手机号 + 可选密码（仅本页拼接用） -->
          <section class="carrier-step" :data-state="step1State">
            <div class="carrier-step-no">
              <CheckOutlined v-if="step1State === 'done'" />
              <span v-else>1</span>
            </div>
            <div class="carrier-step-main">
              <div class="carrier-step-head">
                <MobileOutlined class="carrier-step-icon" />
                <span class="carrier-step-title">电信手机号</span>
                <span class="carrier-step-state">
                  {{ step1State === 'done' ? '已就绪' : '必填' }}
                </span>
              </div>
              <a-input
                v-model:value="phone"
                size="large"
                allow-clear
                :disabled="flow !== ''"
                inputmode="numeric"
                maxlength="11"
                placeholder="请输入 11 位中国电信手机号"
                @press-enter="getCaptcha"
              >
                <template #prefix><MobileOutlined class="carrier-input-icon" /></template>
              </a-input>
              <a-input
                v-model:value="password"
                class="mt-2"
                allow-clear
                placeholder="服务密码（选填，仅用于本地自动拼接 手机号#密码#androidId，不上传）"
              >
                <template #prefix><LockOutlined class="carrier-input-icon" /></template>
              </a-input>
            </div>
          </section>

          <!-- 2. 图片验证码 -->
          <section class="carrier-step" :data-state="step2State">
            <div class="carrier-step-no">
              <CheckOutlined v-if="step2State === 'done'" />
              <span v-else>2</span>
            </div>
            <div class="carrier-step-main">
              <div class="carrier-step-head">
                <SafetyOutlined class="carrier-step-icon" />
                <span class="carrier-step-title">图片验证码</span>
                <span v-if="smsSent" class="carrier-step-state">已通过</span>
                <span v-else-if="image" class="carrier-step-state">点图片可刷新</span>
                <span v-else class="carrier-step-state">待获取</span>
              </div>
              <div class="carrier-row">
                <a-input
                  v-model:value="captcha"
                  size="large"
                  allow-clear
                  :disabled="!image || smsSent"
                  maxlength="4"
                  placeholder="输入 4 位图形字符"
                  @press-enter="sendCode"
                >
                  <template #prefix><SafetyOutlined class="carrier-input-icon" /></template>
                </a-input>
                <a-button
                  class="cap-btn"
                  :disabled="cooldown > 0"
                  :loading="captchaLoading"
                  title="点击获取或刷新图片验证码"
                  @click="getCaptcha"
                >
                  <img v-if="image" :src="image" class="cap-img" alt="图片验证码，点击刷新" />
                  <span v-else class="carrier-cap-empty">
                    <PictureOutlined />
                    获取验证码
                  </span>
                </a-button>
              </div>
              <!-- 文案不写「右侧/左侧」：手机端按钮改为纵向堆叠，方向描述会失效 -->
              <div v-if="!image" class="carrier-hint">填写 11 位手机号后，点击「获取验证码」</div>
              <div v-else-if="!smsSent" class="carrier-hint">
                输入图片中的 <strong>4 位字符</strong>（不区分大小写），看不清可点击图片换一张
              </div>
              <div v-else-if="cooldown === 0" class="carrier-hint">
                未收到短信？点击验证码图片刷新图形码即可重新发送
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
                <span v-else-if="smsSent" class="carrier-step-state">短信已下发</span>
                <span v-else class="carrier-step-state">待发送</span>
              </div>
              <div class="carrier-row">
                <a-input
                  v-model:value="code"
                  size="large"
                  allow-clear
                  :disabled="!smsSent"
                  inputmode="numeric"
                  maxlength="6"
                  placeholder="输入 6 位短信验证码"
                  @press-enter="doLogin"
                >
                  <template #prefix><MailOutlined class="carrier-input-icon" /></template>
                </a-input>
                <a-button
                  size="large"
                  :disabled="!image || cooldown > 0"
                  :loading="smsLoading"
                  @click="onSmsBtnClick"
                >
                  <template #icon><SendOutlined /></template>
                  <template v-if="cooldown > 0">重新发送 ({{ cooldown }}s)</template>
                  <template v-else-if="smsSent">刷新并重发</template>
                  <template v-else>发送短信</template>
                </a-button>
              </div>
              <div v-if="smsSent" class="carrier-hint">短信已发出，请在 {{ Math.round(status.flowTtlSeconds / 60) }} 分钟内输入验证码完成设备绑定</div>
            </div>
          </section>
        </div>

        <div class="carrier-actions">
          <span class="carrier-action-note">
            <InfoCircleOutlined />
            <span>{{ smsSent ? '短信已发出，填写 6 位验证码后点击下方按钮完成绑定。' : '依次完成上面 3 步以生成并绑定虚拟设备。' }}</span>
          </span>
          <a-button v-if="image || flow" :disabled="loginLoading" @click="resetFlow">
            <template #icon><ReloadOutlined /></template>
            换号 / 重新开始
          </a-button>
          <a-button type="primary" :disabled="!smsSent" :loading="loginLoading" @click="doLogin">
            <template #icon><SafetyCertificateOutlined /></template>
            验证并绑定设备
          </a-button>
        </div>

        <a-alert v-if="message" :type="messageType" show-icon class="carrier-message" :message="message" />
      </a-card>

      <aside class="carrier-aside">
        <!-- 绑定结果卡 -->
        <a-card :bordered="false">
          <template #title>
            <span class="carrier-card-title">
              <span class="carrier-card-title-icon"><KeyOutlined /></span>
              <span>{{ androidId ? '当前绑定凭证' : '产物预览' }}</span>
            </span>
          </template>
          <template v-if="androidId">
            <div class="carrier-success">
              <CheckCircleFilled />
              <span>设备绑定成功</span>
              <span class="carrier-result-note" style="margin-left: auto">16 位 hex</span>
            </div>
            <div class="carrier-idbox">{{ androidId }}</div>
            <div class="carrier-result-block mt-3">
              <div class="carrier-result-label">
                <span>脚本完整格式</span>
                <span class="carrier-result-note">手机号#密码#androidId</span>
              </div>
              <div class="carrier-code">{{ currentFullLine }}</div>
            </div>
            <a-space direction="vertical" class="w-full">
              <a-button type="primary" block @click="doCopy(androidId, '已复制 androidId')">
                <template #icon><CopyOutlined /></template>
                复制 androidId
              </a-button>
              <a-button block @click="doCopy(currentFullLine, '已复制 手机号#密码#androidId')">
                <template #icon><CopyOutlined /></template>
                复制 手机号#密码#androidId
              </a-button>
            </a-space>
          </template>
          <div v-else class="carrier-empty">
            <div class="carrier-empty-icon">
              <KeyOutlined />
            </div>
            <div class="carrier-empty-title">绑定成功后在此展示 androidId</div>
            <ul class="carrier-empty-list">
              <li>自动随机生成 16 位十六进制设备标识</li>
              <li>短信验证通过后与手机号完成绑定</li>
              <li>多账号连续绑定时自动汇总到下方暂存列表</li>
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
            <div v-for="(item, idx) in history" :key="item.phone + item.androidId" class="carrier-batch-item">
              <div class="carrier-batch-head">
                <span class="carrier-batch-phone">{{ item.phone }}</span>
                <span class="carrier-batch-time">{{ item.time }}</span>
                <a-space :size="4" style="margin-left: auto">
                  <a-button type="link" size="small" @click="doCopy(formatItem(item), `已复制 ${item.phone}`)">复制</a-button>
                  <a-button type="link" size="small" danger @click="history.splice(idx, 1)">移除</a-button>
                </a-space>
              </div>
              <a-input
                v-model:value="item.password"
                size="small"
                placeholder="补充密码（选填）"
              >
                <template #prefix><LockOutlined class="carrier-input-icon" /></template>
              </a-input>
              <div class="carrier-batch-val" :title="formatItem(item)">{{ formatItem(item) }}</div>
            </div>
          </div>

          <div class="carrier-batch-actions">
            <a-button type="primary" block @click="copyAllJoined">
              <template #icon><CopyOutlined /></template>
              一键复制全部账号串（&amp; 分隔，共 {{ history.length }} 个）
            </a-button>
            <a-button block @click="copyAllIds">
              <template #icon><CopyOutlined /></template>
              仅复制全部 androidId（&amp; 分隔）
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
                <div class="carrier-usage-title">绑定成功后复制 androidId</div>
                <div class="carrier-hint">一键复制 16 位设备 ID，避免手抄出错导致脚本登录失败。</div>
              </div>
            </div>
            <div class="carrier-usage-item">
              <span class="carrier-usage-no">2</span>
              <div>
                <div class="carrier-usage-title">任务脚本单账号格式</div>
                <pre class="carrier-code">手机号#密码#androidId</pre>
              </div>
            </div>
            <div class="carrier-usage-item">
              <span class="carrier-usage-no">3</span>
              <div>
                <div class="carrier-usage-title">多账号用 &amp; 分隔</div>
                <pre class="carrier-code">手机号1#密码1#androidId1&amp;手机号2#密码2#androidId2</pre>
              </div>
            </div>
          </div>
        </a-card>
      </aside>
    </div>

    <a-modal v-model:open="resultOpen" :footer="null" :mask-closable="false" :title="null" width="440px">
      <div class="carrier-result-hero">
        <CheckCircleFilled class="carrier-result-icon" />
        <div>
          <div class="carrier-result-title">设备绑定成功</div>
          <div class="carrier-result-sub">已加入暂存列表，可直接复制或继续绑下一个号</div>
        </div>
      </div>
      <div class="carrier-idbox">{{ androidId }}</div>
      <div class="carrier-hint" style="margin-top: 10px">
        完整账号串：<code>{{ currentFullLine }}</code>
      </div>
      <div class="carrier-result-actions">
        <a-button type="primary" @click="doCopy(androidId, '已复制 androidId')">
          <template #icon><CopyOutlined /></template>
          一键复制 androidId
        </a-button>
        <a-button @click="doCopy(currentFullLine, '已复制 手机号#密码#androidId')">
          <template #icon><CopyOutlined /></template>
          复制 手机号#密码#androidId
        </a-button>
        <a-button @click="nextAccount">继续绑定下一个手机号</a-button>
      </div>
    </a-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { message as antdMessage } from 'ant-design-vue'
import {
  BookOutlined,
  CheckCircleFilled,
  CheckOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  LockOutlined,
  MailOutlined,
  MessageOutlined,
  MobileOutlined,
  PictureOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SafetyOutlined,
  SendOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons-vue'
import { fetchTelecomStatus, telecomCaptcha, telecomSendCode, telecomLogin } from '@/api/telecom'
import { copyText } from '@/utils/clipboard'

interface TelecomRecord {
  phone: string
  password: string
  androidId: string
  time: string
}

const status = reactive({ configured: false, captchaPerMin: 10, smsPerMin: 3, flowTtlSeconds: 600 })

const phone = ref('')
const password = ref('')
const captcha = ref('')
const code = ref('')
const image = ref('')
const flow = ref('')
const smsSent = ref(false)
const cooldown = ref(0)
let cooldownTimer: ReturnType<typeof setInterval> | null = null

const captchaLoading = ref(false)
const smsLoading = ref(false)
const loginLoading = ref(false)
const message = ref('')
const messageType = ref<'info' | 'success' | 'warning' | 'error'>('info')
const resultOpen = ref(false)
const androidId = ref('')
const history = ref<TelecomRecord[]>([])

const phoneValid = computed(() => /^1\d{10}$/.test(phone.value.trim()))
const currentFullLine = computed(() => `${phone.value.trim()}#${password.value.trim() || '密码'}#${androidId.value}`)

const step1State = computed(() => (phoneValid.value ? 'done' : 'active'))
const step2State = computed(() => {
  if (!phoneValid.value) return 'idle'
  return smsSent.value ? 'done' : 'active'
})
const step3State = computed(() => {
  if (!smsSent.value) return 'idle'
  return /^\d{6}$/.test(code.value.trim()) ? 'done' : 'active'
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
    Object.assign(status, await fetchTelecomStatus())
  } catch {
    // 状态探针失败不影响页面主体
  }
})

function show(text: string, type: 'info' | 'success' | 'warning' | 'error' = 'info') {
  message.value = text
  messageType.value = type
}

function resetFlow() {
  stopCooldown()
  androidId.value = ''
  flow.value = ''
  image.value = ''
  captcha.value = ''
  code.value = ''
  smsSent.value = false
  message.value = ''
}

function nextAccount() {
  resultOpen.value = false
  phone.value = ''
  password.value = ''
  resetFlow()
}

async function getCaptcha() {
  const value = phone.value.trim()
  if (!/^1\d{10}$/.test(value)) {
    show('请输入正确的 11 位手机号', 'error')
    return
  }
  captchaLoading.value = true
  show('正在获取图片验证码...')
  try {
    const r = await telecomCaptcha(value)
    flow.value = r.flow
    image.value = r.image
    captcha.value = ''
    smsSent.value = false
    code.value = ''
    show('请输入图片中的 4 位字符；点击图片可刷新', 'success')
  } catch (e: any) {
    show(e?.response?.data?.message || '获取失败', 'error')
  } finally {
    captchaLoading.value = false
  }
}

async function onSmsBtnClick() {
  if (smsSent.value) {
    await getCaptcha()
    return
  }
  await sendCode()
}

async function sendCode() {
  const value = captcha.value.trim()
  if (!/^[A-Za-z0-9]{4}$/.test(value)) {
    show('请输入图片中的 4 位字符', 'error')
    return
  }
  smsLoading.value = true
  show('正在校验图片并发送短信验证码...')
  try {
    const r = await telecomSendCode(flow.value, value)
    flow.value = r.flow
    smsSent.value = true
    startCooldown(60)
    show('短信验证码已发送，请在 10 分钟内完成登录', 'success')
  } catch (e: any) {
    show(`${e?.response?.data?.message || '发送失败'}，请点击图片刷新后重试`, 'error')
  } finally {
    smsLoading.value = false
  }
}

async function doLogin() {
  const value = code.value.trim()
  if (!/^\d{6}$/.test(value)) {
    show('请输入 6 位短信验证码', 'error')
    return
  }
  loginLoading.value = true
  show('正在完成短信登录和设备绑定...')
  try {
    const r = await telecomLogin(flow.value, value)
    androidId.value = r.androidId
    resultOpen.value = true
    stopCooldown()
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
    const p = phone.value.trim()
    const existingIdx = history.value.findIndex((x) => x.phone === p)
    const entry: TelecomRecord = {
      phone: p,
      password: password.value.trim(),
      androidId: r.androidId,
      time,
    }
    if (existingIdx >= 0) history.value.splice(existingIdx, 1, entry)
    else history.value.unshift(entry)
    show('设备绑定成功', 'success')
  } catch (e: any) {
    show(e?.response?.data?.message || '登录失败', 'error')
  } finally {
    loginLoading.value = false
  }
}

function formatItem(item: TelecomRecord) {
  return `${item.phone}#${item.password || '密码'}#${item.androidId}`
}

async function doCopy(text: string, msg: string) {
  const ok = await copyText(text)
  if (ok) antdMessage.success(msg)
  else antdMessage.error('复制失败，请手动选中复制')
}

async function copyAllJoined() {
  const joined = history.value.map(formatItem).join('&')
  await doCopy(joined, `已复制 ${history.value.length} 条完整账号串（& 分隔）`)
}

async function copyAllIds() {
  const joined = history.value.map((x) => x.androidId).join('&')
  await doCopy(joined, `已复制 ${history.value.length} 个 androidId（& 分隔）`)
}
</script>
