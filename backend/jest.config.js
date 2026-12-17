// Tests compile to CommonJS (matching tsconfig). The test script runs Node with
// --experimental-vm-modules only so dependencies that use dynamic import() — PGlite loads
// its Node file-system helpers that way — work inside Jest's sandbox.
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/*.test.ts'],
  setupFiles: ['<rootDir>/tests/setup-env.ts'],
  moduleFileExtensions: ['ts', 'js', 'json', 'node'],
  transformIgnorePatterns: ['/node_modules/(?!(jose|firebase-admin)/)'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {}],
  },
};
