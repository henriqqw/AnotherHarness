/**
 * The mark of one model provider: a stored site icon, else the bundled
 * `simple-icons` mark (CC0-1.0) its route id or API host names, else a
 * monogram whose letters and color follow from the route id alone. Nothing
 * here sends a request: a stored icon renders only from a `data:image/` URI
 * through `<img>`, so an SVG icon cannot run script or load anything, and
 * bundled marks take `currentColor`.
 */

import {
  siAlibabacloud,
  siAnthropic,
  siCloudflare,
  siDeepseek,
  siGithubcopilot,
  siGooglecloud,
  siGooglegemini,
  siHuggingface,
  siKimi,
  siLmstudio,
  siMeta,
  siMinimax,
  siMistralai,
  siMoonshotai,
  siNvidia,
  siOllama,
  siOpenrouter,
  siPerplexity,
  siQwen,
  siVercel,
  siXiaomi,
} from 'simple-icons'
import type { SimpleIcon } from 'simple-icons'
import css from './ProviderGlyph.module.css'

/**
 * Route id to mark. A route matches a key when it equals it or starts with
 * the key and a hyphen (`xiaomi-token-plan-cn`), and the longest key wins.
 */
const ROUTE_MARKS: Readonly<Record<string, SimpleIcon>> = {
  anthropic: siAnthropic,
  deepseek: siDeepseek,
  mistral: siMistralai,
  google: siGooglegemini,
  gemini: siGooglegemini,
  'google-vertex': siGooglecloud,
  openrouter: siOpenrouter,
  ollama: siOllama,
  moonshotai: siMoonshotai,
  kimi: siKimi,
  qwen: siQwen,
  huggingface: siHuggingface,
  nvidia: siNvidia,
  minimax: siMinimax,
  cloudflare: siCloudflare,
  'github-copilot': siGithubcopilot,
  vercel: siVercel,
  meta: siMeta,
  xiaomi: siXiaomi,
  perplexity: siPerplexity,
  lmstudio: siLmstudio,
  alibaba: siAlibabacloud,
}

/**
 * API host suffix to mark, for a route whose id names no mark. A host matches
 * a suffix when it equals it or is a subdomain of it; the longest suffix wins.
 */
const HOST_MARKS: Readonly<Record<string, SimpleIcon>> = {
  'anthropic.com': siAnthropic,
  'deepseek.com': siDeepseek,
  'mistral.ai': siMistralai,
  'generativelanguage.googleapis.com': siGooglegemini,
  'aiplatform.googleapis.com': siGooglecloud,
  'openrouter.ai': siOpenrouter,
  'ollama.com': siOllama,
  'moonshot.ai': siMoonshotai,
  'moonshot.cn': siMoonshotai,
  'kimi.com': siKimi,
  'dashscope.aliyuncs.com': siQwen,
  'aliyuncs.com': siAlibabacloud,
  'huggingface.co': siHuggingface,
  'nvidia.com': siNvidia,
  'minimax.io': siMinimax,
  'minimaxi.com': siMinimax,
  'cloudflare.com': siCloudflare,
  'githubcopilot.com': siGithubcopilot,
  'vercel.sh': siVercel,
  'meta.ai': siMeta,
  'xiaomimimo.com': siXiaomi,
  'perplexity.ai': siPerplexity,
}

/** Monogram fills; each meets contrast against the monogram's light letters. */
const MONOGRAM_TONES = 8

function longestMatch(candidates: Readonly<Record<string, SimpleIcon>>, matches: (key: string) => boolean): SimpleIcon | undefined {
  let match: SimpleIcon | undefined
  let matched = 0
  for (const [key, icon] of Object.entries(candidates)) {
    if (key.length > matched && matches(key)) {
      match = icon
      matched = key.length
    }
  }
  return match
}

function hostOf(baseURL: string | undefined): string | undefined {
  if (baseURL === undefined || !URL.canParse(baseURL)) return undefined
  return new URL(baseURL).hostname.toLowerCase()
}

/**
 * The bundled mark one provider route shows.
 * @param provider - the route id.
 * @param baseURL - the route's API endpoint, when known.
 * @returns the mark, or undefined when neither the id nor the host names one.
 */
export function providerMark(provider: string, baseURL?: string): SimpleIcon | undefined {
  const id = provider.toLowerCase()
  const byRoute = longestMatch(ROUTE_MARKS, key => id === key || id.startsWith(`${key}-`))
  if (byRoute !== undefined) return byRoute
  const host = hostOf(baseURL)
  if (host === undefined) return undefined
  return longestMatch(HOST_MARKS, suffix => host === suffix || host.endsWith(`.${suffix}`))
}

/**
 * The monogram of a route without a mark: the initials of its first two
 * id segments, or its first two letters, and a fill indexed by a hash of the id.
 * @param provider - the route id.
 * @returns the letters and the fill index, both stable for the id.
 */
export function providerMonogram(provider: string): { letters: string; tone: number } {
  const segments = provider.split(/[^a-z0-9]+/iu).filter(segment => segment.length > 0)
  const letters = segments.length >= 2
    ? segments.slice(0, 2).map(segment => segment.slice(0, 1)).join('')
    : provider.replace(/[^a-z0-9]/giu, '').slice(0, 2)
  let hash = 0
  for (let index = 0; index < provider.length; index += 1) hash = (hash * 31 + provider.charCodeAt(index)) >>> 0
  return { letters: letters.toUpperCase(), tone: hash % MONOGRAM_TONES }
}

/** Props of {@link ProviderGlyph}. */
export interface ProviderGlyphProps {
  /** Provider route id. */
  provider: string
  /** The route's API endpoint; its host names a mark when the id does not. */
  baseURL?: string | undefined
  /** Stored site icon; only a `data:image/` URI renders. */
  icon?: string | undefined
  /** Square edge in px. */
  size?: number | undefined
}

/**
 * Render a provider's stored icon, bundled mark, or monogram. Decorative: the
 * provider's name sits beside it.
 * @param props - the route, its endpoint, its stored icon, and the size.
 * @returns the glyph.
 */
export function ProviderGlyph({ provider, baseURL, icon, size = 24 }: ProviderGlyphProps) {
  const style = { width: size, height: size }
  if (icon !== undefined && icon.startsWith('data:image/')) {
    return <img className={css.image} src={icon} alt="" aria-hidden width={size} height={size} data-provider-glyph="icon" />
  }
  const mark = providerMark(provider, baseURL)
  if (mark !== undefined) {
    return (
      <span className={css.glyph} style={style} aria-hidden data-provider-glyph="mark">
        <svg width={size} height={size} viewBox="-2 -2 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d={mark.path} fill="currentColor" />
        </svg>
      </span>
    )
  }
  const { letters, tone } = providerMonogram(provider)
  return (
    <span
      className={css.monogram}
      style={{ ...style, fontSize: Math.round(size * 0.42) }}
      aria-hidden
      data-provider-glyph="monogram"
      data-tone={tone}
      data-letters={letters}
    />
  )
}
