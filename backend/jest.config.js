module.exports = {
  rootDir: '.',
  roots: ['<rootDir>/../tests'],
  testRegex: '.*\\.spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json', isolatedModules: true }] },
  modulePaths: ['<rootDir>/node_modules'],
  testEnvironment: 'node',
  testTimeout: 60000,
  reporters: ['default', ['<rootDir>/../tests/report-reporter.js', {}]],
};
