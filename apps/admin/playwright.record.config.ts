import base from './playwright.config';
export default {
  ...base,
  outputDir: './test-results-record',
  reporter: [['list']] as const,
  use: { ...base.use, video: 'on' as const, trace: 'off' as const },
};
