import client from './client'

export interface UnicomStatus {
  configured: boolean
  flowTtlSeconds: number
  defaultAppidTail: string
}

export interface UnicomSendResult {
  status: 'success' | 'need_captcha' | 'fail'
  msg?: string
  mobile?: string
  url?: string
  flow?: string
}

export interface UnicomValidateResult {
  status: 'success' | 'fail'
  msg?: string
  resultToken?: string
  flow?: string
}

export interface UnicomLoginResult {
  status: 'success' | 'fail'
  msg?: string
  full?: string
}

export async function fetchUnicomStatus(): Promise<UnicomStatus> {
  const { data } = await client.get<UnicomStatus>('/unicom/status')
  return data
}

export async function unicomSendCode(phone: string, appid: string, flow: string, resultToken: string): Promise<UnicomSendResult> {
  const { data } = await client.post('/unicom/send-code', { phone, appid, flow, resultToken })
  return data
}

export async function unicomValidate(ticket: string, randstr: string, mobile: string, flow: string, phone: string, appid: string): Promise<UnicomValidateResult> {
  const { data } = await client.post('/unicom/validate', { ticket, randstr, mobile, flow, phone, appid })
  return data
}

export async function unicomLogin(phone: string, code: string, appid: string, flow: string): Promise<UnicomLoginResult> {
  const { data } = await client.post('/unicom/login', { phone, code, appid, flow })
  return data
}
