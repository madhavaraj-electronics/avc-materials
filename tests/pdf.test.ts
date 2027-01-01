import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePdf, raster, permission } from "../lib/pdf";
import { requireAdmin } from "../lib/admin";
import { PDFDocument } from "@napi-rs/canvas";
test("admin approval and MFA gate", () => {
  for (const [admin, approved, mfa] of [
    [true, false, true],
    [false, true, true],
    [true, true, false],
  ])
    assert.throws(() => requireAdmin({ admin, approved }, mfa));
  requireAdmin({ admin: true, approved: true }, true);
});
test("premium originals are restricted", () => {
  for (const a of ["premium", "preview", "download"])
    assert.deepEqual(permission(a, false, true, 10), {
      pages: 2,
      preview: true,
      download: false,
    });
  assert.equal(permission("premium", true, true, 10).download, false);
  assert.equal(permission("download", true, true, 10).download, true);
  assert.equal(permission("preview", true, true, 10).pages, 2);
});
test("PDF validation and personalized raster output", async () => {
  await assert.rejects(parsePdf(new Uint8Array(5)));
  await assert.rejects(parsePdf(new Uint8Array(4000001)));
  const pdf = new PDFDocument();
  const page = pdf.beginPage(300, 400);
  page.fillRect(20, 10, 100, 30);
  pdf.endPage();
  const bytes = pdf.close();
  const a = await raster(new Uint8Array(bytes), 1, "Student A", true);
  const b = await raster(new Uint8Array(bytes), 1, "Student B", true);
  assert.equal(a[0], 255);
  assert.notDeepEqual(a, b);
});
import { verify } from "../lib/payment";
import { createHmac } from "node:crypto";
test("forged payment signatures rejected", () => {
  const key = crypto.randomUUID();
  const signature = createHmac("sha256", key).update("event").digest("hex");
  verify("event", signature, key);
  assert.throws(() => verify("altered", signature, key));
  assert.throws(() => verify("event", "", key));
});
import { upload } from "../lib/pdf";
import { type Context } from "../lib/server";
test("upload rejects wrong media types before storage", async () => {
  await assert.rejects(
    upload(
      {} as Context["db"],
      "id",
      new File(["not a PDF"], "x.pdf", { type: "text/html" }),
    ),
    /Only PDFs/,
  );
});
