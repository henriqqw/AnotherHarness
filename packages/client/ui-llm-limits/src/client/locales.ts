/** Copy for the resume-at-reset mode and the failure-row resume action. */
export const en = {
  title: 'Resume after a provider limit',
  description: 'When a provider reports when its rate limit or quota resets, continue the conversation at that time.',
  modeLabel: 'Resume mode',
  'mode.off': 'Off',
  'mode.ask': 'Ask',
  'mode.auto': 'Automatic',
  'modeHint.off': 'Never schedule a resume.',
  'modeHint.ask': 'Offer a resume button on the failed turn.',
  'modeHint.auto': 'Schedule the resume without a click, up to {count} times between your messages.',
  saveFailed: 'Could not save the resume mode',
  resumeAt: 'Resume at {time}',
  scheduledFor: 'Resume scheduled for {time}',
  cancel: 'Cancel',
  scheduleFailed: 'Could not schedule the resume',
  cancelFailed: 'Could not cancel the resume',
}

/** Chinese copy. */
export const zh: Record<keyof typeof en, string> = {
  title: '提供方限额后继续',
  description: '当提供方报告速率限制或配额的重置时间时，在该时间继续对话。',
  modeLabel: '继续方式',
  'mode.off': '关闭',
  'mode.ask': '询问',
  'mode.auto': '自动',
  'modeHint.off': '从不安排继续。',
  'modeHint.ask': '在失败的轮次上提供继续按钮。',
  'modeHint.auto': '无需点击即安排继续，在你的两条消息之间最多 {count} 次。',
  saveFailed: '无法保存继续方式',
  resumeAt: '在 {time} 继续',
  scheduledFor: '已安排在 {time} 继续',
  cancel: '取消',
  scheduleFailed: '无法安排继续',
  cancelFailed: '无法取消继续',
}
