import client from './client'

export interface TelecomStatus {
  configured: boolean
  captchaPerMin: number
  smsPerMin: number
  flowTtlSeconds: number
}

export async function fetchTelecomStatus(): Promise<TelecomStatus> {
  const { data } = await client.get<TelecomStatus>('/telecom/status')
  return data
}

export async function telecomCaptcha(phone: string): Promise<{ ok: boolean; flow: string; image: string; expiresIn: number; message?: string; code?: string }> {
  const { data } = await client.post('/telecom/captcha', { phone })
  return data
}

export async function telecomSendCode(flow: string, captcha: string): Promise<{ ok: boolean; flow: string; expiresIn: number; message?: string; code?: string }> {
  const { data } = await client.post('/telecom/send-code', { flow, captcha })
  return data
}

export async function telecomLogin(flow: string, code: string): Promise<{ ok: boolean; androidId: string; message?: string; code?: string }> {
  const { data } = await client.post('/telecom/login', { flow, code })
  return data
}
