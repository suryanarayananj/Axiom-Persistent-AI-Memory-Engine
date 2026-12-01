/** @type {import("jest").Config} */
module.exports = {
  testEnvironment: "node",
  extensionsToTreatAsEsm: [".ts"],
  transform: {
    "^.+\\.ts$": "<rootDir>/tests/jest-transformer.cjs",
  },
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
    "^@huggingface/transformers$": "<rootDir>/tests/mocks/transformers.ts",
    "^@modelcontextprotocol/sdk/server/mcp\\.js$": "<rootDir>/tests/mocks/mcpServer.ts",
    "^@modelcontextprotocol/sdk/server/streamableHttp\\.js$": "<rootDir>/tests/mocks/mcpTransport.ts",
  },
  testMatch: ["<rootDir>/tests/**/*.test.ts"],
};
