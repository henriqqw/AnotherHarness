/**
 * The glyph of one model provider: a stored site icon, else the provider's
 * bundled mark, else a monogram. Bundled marks come from the pinned
 * `simple-icons` set (CC0-1.0) and take `currentColor`. A stored icon is a
 * base64 data URI and renders only through `<img>`, so an SVG icon can run
 * no script and load nothing; any other `icon` value is ignored. Rendering
 * never sends a request.
 */
import type { ReactElement } from 'react'
import clsx from 'clsx'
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

/** Route ids with a bundled mark; an exact id wins over {@link ROUTE_PREFIX_MARKS}. */
const ROUTE_MARKS: Readonly<Record<string, SimpleIcon>> = {
  'anthropic': siAnthropic,
  'deepseek': siDeepseek,
  'deepseek-official': siDeepseek,
  'deepseek-account': siDeepseek,
  'mistral': siMistralai,
  'google': siGooglegemini,
  'google-gemini-cli': siGooglegemini,
  'google-antigravity': siGooglegemini,
  'google-vertex': siGooglecloud,
  'openrouter': siOpenrouter,
  'ollama': siOllama,
  'moonshotai': siMoonshotai,
  'moonshotai-cn': siMoonshotai,
  'kimi-coding': siKimi,
  'huggingface': siHuggingface,
  'nvidia': siNvidia,
  'minimax': siMinimax,
  'minimax-cn': siMinimax,
  'github-copilot': siGithubcopilot,
  'vercel-ai-gateway': siVercel,
  'meta': siMeta,
  'xiaomi': siXiaomi,
  'perplexity': siPerplexity,
  'lmstudio': siLmstudio,
  'lm-studio': siLmstudio,
  'alibaba': siAlibabacloud,
  'alibaba-cloud': siAlibabacloud,
}

/** Route-id prefixes of provider families with several routes, such as `qwen-token-plan-cn`. */
const ROUTE_PREFIX_MARKS: readonly (readonly [string, SimpleIcon])[] = [
  ['cloudflare-', siCloudflare],
  ['deepseek-', siDeepseek],
  ['minimax-', siMinimax],
  ['moonshotai-', siMoonshotai],
  ['qwen', siQwen],
  ['xiaomi-', siXiaomi],
]

/**
 * API host suffixes with a bundled mark. A host matches a suffix it equals or
 * is a subdomain of, and the longest match wins, so `dashscope.aliyuncs.com`
 * keeps Qwen while other `aliyuncs.com` hosts show Alibaba Cloud.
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
  'dashscope-intl.aliyuncs.com': siQwen,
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

/** Data-URI prefixes a stored icon may carry; the Host stores no other kind. */
const ICON_PREFIXES = ['data:image/png;base64,', 'data:image/x-icon;base64,', 'data:image/svg+xml;base64,'] as const

/** Number of monogram swatches in the module stylesheet (`swatch0`…`swatch7`). */
const SWATCHES = 8

function hostOf(baseURL: string | undefined): string | undefined {
  if (baseURL === undefined || !URL.canParse(baseURL)) return undefined
  return new URL(baseURL).hostname.toLowerCase()
}

/**
 * The bundled mark of a provider route.
 * @param provider - route id.
 * @param baseURL - the route's base URL, whose host may name a mark.
 * @returns the mark, or undefined when neither the id nor the host has one.
 */
function bundledMark(provider: string, baseURL: string | undefined): SimpleIcon | undefined {
  const exact = ROUTE_MARKS[provider]
  if (exact !== undefined) return exact
  const prefixed = ROUTE_PREFIX_MARKS.find(([prefix]) => provider.startsWith(prefix))
  if (prefixed !== undefined) return prefixed[1]
  const host = hostOf(baseURL)
  if (host === undefined) return undefined
  let match: SimpleIcon | undefined
  let matched = 0
  for (const [suffix, icon] of Object.entries(HOST_MARKS)) {
    if ((host === suffix || host.endsWith(`.${suffix}`)) && suffix.length > matched) {
      match = icon
      matched = suffix.length
    }
  }
  return match
}

/**
 * The monogram letters of a route id: the id splits at every run of
 * characters other than ASCII letters and digits, a part that is exactly
 * `ai` is dropped, and the first character of each of the first two
 * remaining parts is uppercased. `openai` gives `O`, `x-ai` gives `X`, and
 * `zai-coding-cn` gives `ZC`. An id with no such part gives its first
 * character, or `?` when it is empty.
 * @param provider - route id.
 * @returns one or two characters.
 */
export function providerMonogram(provider: string): string {
  const parts = provider.toLowerCase().split(/[^a-z0-9]+/u).filter(part => part !== '' && part !== 'ai')
  if (parts.length === 0) return (provider[0] ?? '?').toUpperCase()
  return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase()
}

/**
 * The monogram swatch of a route id: its 32-bit FNV-1a hash modulo the
 * palette size, so one id keeps one color everywhere it renders.
 * @param provider - route id.
 * @returns a swatch index from 0 through 7.
 */
export function providerSwatch(provider: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < provider.length; index++) {
    hash ^= provider.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash % SWATCHES
}

/** Props of {@link ProviderGlyph}. */
export interface ProviderGlyphProps {
  /** Provider route id, e.g. `anthropic`, `deepseek-official`, `moonshotai`. */
  provider: string
  /** The route's base URL; its host also selects a bundled mark (well-known API hosts). */
  baseURL?: string | undefined
  /** A stored site icon: a `data:image/png|x-icon|svg+xml;base64,` URI, rendered only through `<img>`. */
  icon?: string | undefined
  /** Square edge in px; default 20. */
  size?: number | undefined
  /** Extra class for layout placement. */
  className?: string | undefined
}

/**
 * Render a provider's glyph: its stored site icon, its bundled mark in
 * `currentColor`, or its monogram. The glyph is decorative and hidden from
 * assistive technology; pair it with the provider's name.
 * @param props - the route, its base URL and stored icon, and the sizing seat.
 * @returns the glyph element.
 */
export function ProviderGlyph({ provider, baseURL, icon, size = 20, className }: ProviderGlyphProps): ReactElement {
  if (icon !== undefined && ICON_PREFIXES.some(prefix => icon.startsWith(prefix))) {
    return (
      <img
        className={clsx(css.glyph, css.image, className)}
        src={icon}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
        data-provider-glyph="icon"
      />
    )
  }
  const mark = bundledMark(provider, baseURL)
  if (mark !== undefined) {
    return (
      // Simple Icons fill their 24-unit box edge to edge; the -2 inset matches SiteGlyph.
      <svg
        className={clsx(css.glyph, className)}
        width={size}
        height={size}
        viewBox="-2 -2 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        data-provider-glyph="mark"
      >
        <path d={mark.path} fill="currentColor" />
      </svg>
    )
  }
  const letters = providerMonogram(provider)
  return (
    <span
      className={clsx(css.glyph, css.monogram, css[`swatch${String(providerSwatch(provider))}`], className)}
      style={{ width: size, height: size, fontSize: Math.round(size * (letters.length > 1 ? 0.42 : 0.55)) }}
      aria-hidden="true"
      data-provider-glyph="monogram"
    >
      {letters}
    </span>
  )
}
