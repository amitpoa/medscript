import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
const files = {
  "tinylid.bin.gz":
    "3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79",
  "bn.tzf.gz":
    "acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791",
  "en-ru-uk.tzf.gz":
    "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
  "silero_vad.onnx.gz":
    "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
  "tinyasr.wasm":
    "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
};
await mkdir("public/models", { recursive: true });
const bangla = process.argv[2] === "bangla";
if (bangla) console.log("Evan v2.1 — CC BY-NC 4.0, non-commercial use only");
const pack = bangla ? JSON.parse(await readFile("public/bangla.json","utf8")) : files;
for (const [file, entry] of Object.entries(pack)) {
  const hash = bangla ? entry[1] : entry;
  const path = "public/models/" + file;
  const valid = (data) =>
    createHash("sha256").update(data).digest("hex") === hash;
  if (valid(await readFile(path).catch(() => ""))) continue;
  console.log("Fetching", file);
  const res = await fetch(
    bangla ? entry[0] : "https://dkaraush.github.io/tinyasr/" +
      (file.endsWith("wasm") ? "web/" : "models/") +
      file,
  );
  const data = Buffer.from(await res.arrayBuffer());
  if (!res.ok || !valid(data))
    throw Error(
      "Unexpected upstream asset: " +
        file +
        ". Check version and checksum before updating.",
    );
  await writeFile(path, data);
}
console.log("Speech files verified");
