/** Locale bundles for the Usage settings section. */

/** Locale keys the section renders. */
export type UsageSettingsLocaleKey =
  | 'nav' | 'intro' | 'loading' | 'loadFailed' | 'retry' | 'noUsage'
  | 'today' | 'week' | 'requestsOne' | 'requestsOther'
  | 'heatmap' | 'heatmapCell' | 'heatmapIdle'
  | 'currentStreak' | 'bestStreak' | 'daysOne' | 'daysOther'
  | 'efficiency' | 'cacheHit' | 'cacheHitFormula' | 'outputSpeed' | 'outputSpeedFormula'
  | 'ttft' | 'ttftFormula'
  | 'models' | 'model' | 'requests' | 'input' | 'output' | 'reasoning' | 'cacheRead' | 'cacheWrite' | 'total'
  | 'unknownModel' | 'compaction'
  | 'indexingOne' | 'indexingOther' | 'failedOne' | 'failedOther'
  | 'notMeasured' | 'percentValue' | 'speedValue' | 'msValue' | 'secondsValue' | 'groupSeparator'

/** English copy. */
export const en: Record<UsageSettingsLocaleKey, string> = {
  nav: 'Usage',
  intro: 'Tokens used by every conversation on this machine, counted from local logs. Days follow this browser\'s time zone; weeks start on Monday.',
  loading: 'Loading usage…',
  loadFailed: 'Usage could not be loaded.',
  retry: 'Retry',
  noUsage: 'No usage recorded yet.',
  today: 'Today',
  week: 'This week',
  requestsOne: '{count} request',
  requestsOther: '{count} requests',
  heatmap: 'Daily tokens, last {days} days',
  heatmapCell: '{date}: {tokens} tokens',
  heatmapIdle: '{date}: no usage',
  currentStreak: 'Current streak',
  bestStreak: 'Best streak',
  daysOne: '{count} day',
  daysOther: '{count} days',
  efficiency: 'Efficiency',
  cacheHit: 'Cache hit',
  cacheHitFormula: 'Cache read ÷ (input + cache read). The chat\'s cache pill also counts cache writes in the denominator, so it can read lower.',
  outputSpeed: 'Output speed',
  outputSpeedFormula: 'Output tokens ÷ seconds from the first token to the end of the message, over steps that reported output tokens.',
  ttft: 'Time to first token',
  ttftFormula: 'Average time from the start of a step to its first streamed token.',
  models: 'Models',
  model: 'Model',
  requests: 'Requests',
  input: 'Input',
  output: 'Output',
  reasoning: 'Reasoning',
  cacheRead: 'Cache read',
  cacheWrite: 'Cache write',
  total: 'Total',
  unknownModel: 'Unknown model',
  compaction: 'Compaction',
  indexingOne: 'Indexing {count} conversation…',
  indexingOther: 'Indexing {count} conversations…',
  failedOne: '{count} conversation could not be read and is not counted.',
  failedOther: '{count} conversations could not be read and are not counted.',
  notMeasured: '—',
  percentValue: '{value}%',
  speedValue: '{value} tok/s',
  msValue: '{value} ms',
  secondsValue: '{value} s',
  groupSeparator: ',',
}

/** Simplified Chinese copy. */
export const zh: Record<UsageSettingsLocaleKey, string> = {
  nav: '用量',
  intro: '本机所有会话使用的 token，按本地日志统计。日期按此浏览器的时区计算，每周从星期一开始。',
  loading: '正在加载用量…',
  loadFailed: '无法加载用量。',
  retry: '重试',
  noUsage: '尚无用量记录。',
  today: '今天',
  week: '本周',
  requestsOne: '{count} 次请求',
  requestsOther: '{count} 次请求',
  heatmap: '每日 token，最近 {days} 天',
  heatmapCell: '{date}：{tokens} token',
  heatmapIdle: '{date}：无用量',
  currentStreak: '当前连续天数',
  bestStreak: '最长连续天数',
  daysOne: '{count} 天',
  daysOther: '{count} 天',
  efficiency: '效率',
  cacheHit: '缓存命中率',
  cacheHitFormula: '缓存读取 ÷（输入 + 缓存读取）。聊天中的缓存指标在分母中还计入缓存写入，因此数值可能更低。',
  outputSpeed: '输出速度',
  outputSpeedFormula: '输出 token ÷ 从首个 token 到消息结束的秒数，仅统计报告了输出 token 的步骤。',
  ttft: '首 token 时间',
  ttftFormula: '从步骤开始到首个流式 token 的平均时间。',
  models: '模型',
  model: '模型',
  requests: '请求',
  input: '输入',
  output: '输出',
  reasoning: '推理',
  cacheRead: '缓存读取',
  cacheWrite: '缓存写入',
  total: '总计',
  unknownModel: '未知模型',
  compaction: '压缩',
  indexingOne: '正在为 {count} 个会话建立索引…',
  indexingOther: '正在为 {count} 个会话建立索引…',
  failedOne: '{count} 个会话无法读取，未计入。',
  failedOther: '{count} 个会话无法读取，未计入。',
  notMeasured: '—',
  percentValue: '{value}%',
  speedValue: '{value} tok/s',
  msValue: '{value} 毫秒',
  secondsValue: '{value} 秒',
  groupSeparator: ',',
}
