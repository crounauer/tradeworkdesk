import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import cors from "cors";
import express from "express";
import { varyByAccount } from "./vary-by-account";

const accountHeaders = ["authorization", "x-superadmin-tenant-id"];
const parse = (value: string | null | undefined) => (value ?? "").toLowerCase().split(",").map((part) => part.trim());

test("cached API responses are never reused for a different account", async (t) => {
  const app = express();
  app.use(cors({ origin: "https://www.tradeworkdesk.co.uk" }), varyByAccount);
  app.get("/", (_req, res) => { res.set("Cache-Control", "private, max-age=30").json({}); });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
  const vary = parse(response.headers.get("vary"));
  for (const header of ["origin", ...accountHeaders]) assert.ok(vary.includes(header), header);
});

test("Vercel's replacement Vary header still separates accounts", async () => {
  const config = JSON.parse(await readFile(new URL("../../../business-app/vercel.json", import.meta.url), "utf8")) as {
    headers: { headers: { key: string; value: string }[] }[];
  };
  const values = config.headers.flatMap(({ headers }) => headers).filter(({ key }) => key.toLowerCase() === "vary");
  assert.ok(values.length > 0);
  for (const { value } of values) for (const header of accountHeaders) assert.ok(parse(value).includes(header), value);
});
