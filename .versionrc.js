module.exports = {
  types: [
    { type: 'feat', section: 'Features' },
    { type: 'fix', section: 'Bug Fixes' },
    { type: 'test', section: 'Tests' },
    { type: 'docs', section: 'Documentation' },
    { type: 'refactor', section: 'Code Refactoring' },
    { type: 'perf', section: 'Performance' },
    { type: 'chore', hidden: true },
    { type: 'style', hidden: true },
    { type: 'ci', hidden: true },
  ],
  commitUrlFormat: 'https://github.com/YOURUSERNAME/timeoff-microservice/commit/{{hash}}',
  compareUrlFormat: 'https://github.com/YOURUSERNAME/timeoff-microservice/compare/{{previousTag}}...{{currentTag}}',
};
