import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
const result = await build({
  entryPoints: ["demo/play.js"],
  loader: { ".csv": "text" },
  bundle: true,
  minify: true,
  write: false,
  legalComments: "inline",
});
const html =
  readFileSync("demo/index.html", "utf8")
    .replace(
      "<!--movement-controls-->",
      readFileSync("ui/controls.html", "utf8"),
    )
    .replace("/*gate-css*/", readFileSync("demo/gate-view.css", "utf8"))
    .replace("/*movement-css*/", readFileSync("ui/controls.css", "utf8")) +
  "\n<!--\n" +
  readFileSync("demo/THREE-LICENSE.txt", "utf8") +
  "\n-->";
writeFileSync(
  "Play.html",
  html.replace("/*game*/", () =>
    result.outputFiles[0].text.replaceAll("</script", "<\\/script"),
  ),
);
