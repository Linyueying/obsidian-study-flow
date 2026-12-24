import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { compile } from "svelte/compiler";

await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian"],
  platform: "browser",
  conditions: ["production"],
  format: "cjs",
  target: "es2020",
  banner: {
    js:
      "/*! " +
      (
        await Promise.all(
          ["svelte/LICENSE.md", "ts-fsrs/LICENSE", "papaparse/LICENSE"].map(
            (path) => readFile("node_modules/" + path, "utf8"),
          ),
        )
      ).join("\n") +
      " */",
  },
  outfile: "main.js",
  minify: true,
  logLevel: "info",
  plugins: [
    {
      name: "svelte",
      setup(builder) {
        builder.onLoad({ filter: /\.svelte$/ }, async ({ path }) => {
          const { js } = compile(await readFile(path, "utf8"), {
            filename: path,
            generate: "client",
            discloseVersion: false,
          });
          return { contents: js.code, loader: "js" };
        });
      },
    },
  ],
});
