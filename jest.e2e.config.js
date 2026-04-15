module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testRegex: 'test/integration/.*\\.e2e-spec\\.ts$',
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  testEnvironment: 'node',
  moduleDirectories: ['node_modules', '<rootDir>'],
  testTimeout: 30000,
  moduleNameMapper: {
    '^@balance/(.*)$': '<rootDir>/src/balance/$1',
    '^@request/(.*)$': '<rootDir>/src/request/$1',
    '^@hcm/(.*)$': '<rootDir>/src/hcm/$1',
    '^@sync/(.*)$': '<rootDir>/src/sync/$1',
    '^@admin/(.*)$': '<rootDir>/src/admin/$1',
    '^@idempotency/(.*)$': '<rootDir>/src/idempotency/$1',
    '^@common/(.*)$': '<rootDir>/src/common/$1',
  },
};
