// Two languages don't justify an i18n library (research R10). Missing Luganda strings fall back
// to English until the product owner supplies translations (tasks T050).
import en from './en.json'
import lg from './lg.json'

export type Lang = 'en' | 'lg'
const dicts: Record<Lang, Record<string, string>> = { en, lg }
const KEY = 'groupsave.lang'

let lang: Lang = (typeof localStorage !== 'undefined' && (localStorage.getItem(KEY) as Lang)) || 'en'

export const getLanguage = () => lang
export function setLanguage(l: Lang) {
  lang = l
  if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, l)
}

export function t(key: string, vars: Record<string, string | number> = {}, l: Lang = lang): string {
  const s = dicts[l][key] ?? dicts.en[key] ?? key
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''))
}

export const missingKeys = (l: Lang) => Object.keys(en).filter((k) => !(k in dicts[l]))

const ugx = new Intl.NumberFormat('en-UG', { maximumFractionDigits: 0 })
export const formatUGX = (n: number) => `UGX ${ugx.format(n)}`

export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat('en-UG', { timeZone: 'Africa/Kampala', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

export const formatDay = (iso: string) =>
  new Intl.DateTimeFormat('en-UG', { timeZone: 'Africa/Kampala', dateStyle: 'medium' }).format(new Date(iso))

const tz = 'Africa/Kampala'
/** "March 2026" (long) or "Mar" (short). */
export const formatMonth = (iso: string, short = false) =>
  new Intl.DateTimeFormat('en-UG', { timeZone: tz, month: short ? 'short' : 'long', ...(short ? {} : { year: 'numeric' }) }).format(new Date(iso))
/** A cycle's name on a chart axis: the month for monthly groups, the day for weekly ones. */
export const cycleLabel = (iso: string, frequency: string) =>
  frequency === 'MONTHLY' ? formatMonth(iso, true) : new Intl.DateTimeFormat('en-UG', { timeZone: tz, day: 'numeric', month: 'short' }).format(new Date(iso))
const compact = new Intl.NumberFormat('en-UG', { notation: 'compact', maximumFractionDigits: 1 })
/** "UGX 1.2M": for tight spaces (chart targets), never for the record itself. */
export const formatUGXShort = (n: number) => `UGX ${compact.format(n)}`
