const { transformSync } = require("esbuild");

module.exports = {
  process(source, filename) {
    const result = transformSync(source, {
      loader: "ts",
      format: "esm",
      sourcefile: filename,
      target: "es2022",
    });
    return { code: result.code };
  },
};
