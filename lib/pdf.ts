import { createCanvas } from "@napi-rs/canvas";
import { check, result, type Context, type Input } from "./server";
import { accessible } from "./library";
import { z } from "zod";
export async function parsePdf(data: Uint8Array) {
  check(
    data.length <= 4000000 &&
      Buffer.from(data.slice(0, 5)).toString() === "%PDF-",
    "Invalid PDF or file too large.",
  );
  const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdf.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: true,
    maxImageSize: 16000000,
    stopAtErrors: true,
    verbosity: 0,
  }).promise;
}
export async function upload(db: Context["db"], id: string, file: File) {
  check(
    file.type === "application/pdf" && file.size <= 4000000,
    "Only PDFs up to 4 MB are accepted.",
  );
  const doc = await parsePdf(new Uint8Array(await file.arrayBuffer()));
  const pages = doc.numPages;
  try {
    check(
      pages > 0 &&
        pages <= 500 &&
        !(await doc.getJSActions()) &&
        !(await doc.getAttachments()) &&
        !(await doc.hasJSActions()),
      "Unsupported PDF. Remove scripts and attachments and limit to 500 pages.",
    );
    await doc.getPage(1);
  } finally {
    await doc.destroy();
  }
  const bucket = db.storage.from("materials"),
    path = crypto.randomUUID() + ".pdf";
  const old = await db
    .from("material_files")
    .select("path")
    .eq("material_id", id)
    .maybeSingle();
  check(!old.error);
  result(
    await bucket.upload(path, file, {
      contentType: "application/pdf",
      upsert: false,
    }),
  );
  const row = { path, pages, size_bytes: file.size, material_id: id };
  const table = db.from("material_files");
  const changed = await (
    old.data ? table.update(row).eq("path", old.data.path) : table.insert(row)
  )
    .select("id")
    .single();
  if (changed.error) {
    await bucket.remove([path]);
    throw changed.error;
  }
  if (old.data) result(await bucket.remove([old.data.path]));
}
export function permission(
  access: string,
  granted: boolean,
  download: boolean,
  pages: number,
) {
  const full =
    access === "free" || (granted && ["premium", "download"].includes(access));
  return {
    pages: full ? pages : Math.min(2, pages),
    preview: !full,
    download: access === "download" && granted && download,
  };
}
export async function raster(
  data: Uint8Array,
  page: number,
  mark: string,
  preview: boolean,
) {
  const doc = await parsePdf(data);
  try {
    const p = await doc.getPage(page);
    const v = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({
      scale: (preview ? 950 : 1800) / Math.max(v.width, v.height),
    });
    const canvas = createCanvas(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height),
    );
    const c = canvas.getContext("2d");
    await p.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: c as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    c.fillStyle = "rgba(35,70,125,0.19)";
    c.font =
      "bold " + Math.max(14, Math.floor(canvas.width / 45)) + "px sans-serif";
    for (let y = 80; y < canvas.height + 100; y += canvas.height / 5)
      for (let x = 10; x < canvas.width; x += canvas.width / 2) {
        c.save();
        c.translate(x, y);
        c.rotate(-0.35);
        c.fillText(mark, 0, 0, canvas.width * 0.46);
        c.restore();
      }
    return canvas.toBuffer("image/jpeg", 85);
  } finally {
    await doc.destroy();
  }
}
export async function read(ctx: Context, b: Input, download = false) {
  const { db, profile } = ctx;
  const item = await accessible(ctx, b.id);
  const f = result(
    await db
      .from("material_files")
      .select()
      .eq("material_id", item.id)
      .single(),
  );
  const material = result(
    await db.from("materials").select("subject_id").eq("id", item.id).single(),
  );
  const offerings = result(
    await db
      .from("subject_offerings")
      .select("semester")
      .eq("subject_id", material.subject_id),
  );
  const grants = result(
    await db
      .from("entitlements")
      .select("expires_at,access_plans!inner(*)")
      .eq("user_id", profile.id),
  );
  const plans = grants
    .filter((g) => !g.expires_at || Date.parse(g.expires_at) > Date.now())
    .map((g) => g.access_plans as unknown as Input)
    .filter((p) =>
      p.material_id
        ? p.material_id === item.id
        : p.subject_id
          ? p.subject_id === material.subject_id
          : p.semester
            ? offerings.some((o) => o.semester === p.semester)
            : true,
    );
  const rights = permission(
    item.access,
    !!plans.length,
    plans.some((p) => !!p.download),
    f.pages,
  );
  check(!download || rights.download);
  const page = b.number
    ? z.coerce.number().int().min(1).max(rights.pages).parse(b.number)
    : Math.min(item.last_page || 1, rights.pages);
  result(
    await db
      .from("access_logs")
      .insert({
        user_id: profile.id,
        material_id: b.id,
        page,
        action: download ? "download" : "read",
      })
      .select("id"),
  );
  const file = result(await db.storage.from("materials").download(f.path));
  if (download)
    return new Response(file, {
      headers: {
        "Content-Disposition": 'attachment; filename="material.pdf"',
        "Content-Type": "application/pdf",
        "Cache-Control": "private,no-store",
      },
    });
  const bytes = await raster(
    new Uint8Array(await file.arrayBuffer()),
    page,
    profile.full_name + " · " + profile.register_number,
    rights.preview,
  );
  return {
    ...rights,
    page,
    title: item.title,
    image: "data:image/jpeg;base64," + bytes.toString("base64"),
  };
}
