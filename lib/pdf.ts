import { createCanvas } from "@napi-rs/canvas";
import { createHash } from "node:crypto";
import { check, result, type Context, type Input } from "./server";
import { accessible } from "./library";
import { paymentsConfigured } from "./payment";
import { z } from "zod";

export async function parsePdf(data: Uint8Array) {
  check(
    data.length <= 4000000 &&
      Buffer.from(data.slice(0, 5)).toString() === "%PDF-",
    "Invalid PDF file or exceeds 4 MB limit.",
  );
  const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdf.getDocument({
    data,
    useSystemFonts: true,
    maxImageSize: 16000000,
    stopAtErrors: true,
    verbosity: 0,
  }).promise;
}

export async function upload(db: Context["db"], id: string, file: File) {
  check(
    file.type === "application/pdf" && file.size > 0 && file.size <= 4000000,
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
      "Unsupported PDF. Remove scripts/attachments and limit to 500 pages.",
    );
    await doc.getPage(1);
  } finally {
    await doc.destroy();
  }
  const bucket = db.storage.from("materials");
  const path = crypto.randomUUID() + ".pdf";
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
  if (old.data) await bucket.remove([old.data.path]).catch(() => {});
  return { pages, size_bytes: file.size };
}

// Preserved for legacy permission logic checks.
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

export async function downloadRights(ctx: Context, materialId: string) {
  const { db, profile } = ctx;
  const material = result(
    await db
      .from("materials")
      .select("id, title, subject_id, access, download_price_paise, allow_download, published")
      .eq("id", materialId)
      .single(),
  );
  const offerings = result(
    await db
      .from("subject_offerings")
      .select("semester")
      .eq("subject_id", material.subject_id),
  );
  const pricePaise = Number(material.download_price_paise || 0);
  const allowDownload = material.allow_download !== false;
  const requiresPayment = pricePaise > 0 || material.access === "download";

  const grants = result(
    await db
      .from("entitlements")
      .select("expires_at, material_id, can_download, access_plans(material_id, subject_id, semester, download)")
      .eq("user_id", profile.id),
  );

  const hasEntitlement = grants.some((g) => {
    if (g.expires_at && Date.parse(g.expires_at) <= Date.now()) return false;
    if (g.can_download === false) return false;
    if (g.material_id && g.material_id === material.id) return true;
    const plan = g.access_plans as unknown as {
      material_id?: string | null;
      subject_id?: string | null;
      semester?: number | null;
      download?: boolean;
    } | null;
    if (!plan || !plan.download) return false;
    if (plan.material_id) return plan.material_id === material.id;
    if (plan.subject_id) return plan.subject_id === material.subject_id;
    if (plan.semester) return offerings.some((o) => o.semester === plan.semester);
    return true;
  });

  if (profile.admin && ctx.mfa) {
    return {
      canDownload: true,
      needsPayment: false,
      price_paise: pricePaise,
      hasEntitlement: true,
      paymentsActive: paymentsConfigured(),
    };
  }

  if (!allowDownload) {
    return {
      canDownload: false,
      needsPayment: false,
      price_paise: 0,
      hasEntitlement: false,
      paymentsActive: paymentsConfigured(),
    };
  }

  if (hasEntitlement) {
    return {
      canDownload: true,
      needsPayment: false,
      price_paise: pricePaise,
      hasEntitlement: true,
      paymentsActive: paymentsConfigured(),
    };
  }

  if (requiresPayment) {
    return {
      canDownload: false,
      needsPayment: pricePaise > 0,
      price_paise: pricePaise,
      hasEntitlement: false,
      paymentsActive: paymentsConfigured(),
    };
  }

  return {
    canDownload: true,
    needsPayment: false,
    price_paise: 0,
    hasEntitlement: false,
    paymentsActive: paymentsConfigured(),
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
      scale: (preview ? 1100 : 1650) / Math.max(v.width, v.height),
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
    // Restore a predictable canvas state after PDF.js rendering; never rely on the page transform.
    c.resetTransform();
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";
    c.fillStyle = "rgba(35,70,125,0.22)";
    // A visible per-student fingerprint remains distinct even if a host lacks fonts.
    const fingerprint = createHash("sha256").update(mark).digest();
    const cell = Math.max(3, Math.floor(canvas.width / 250));
    c.font =
      "bold " + Math.max(13, Math.floor(canvas.width / 46)) + "px sans-serif";
    for (let y = 70; y < canvas.height + 100; y += canvas.height / 5)
      for (let x = 10; x < canvas.width; x += canvas.width / 2) {
        c.save();
        c.translate(x, y);
        c.rotate(-0.35);
        c.fillText(mark, 0, 0, canvas.width * 0.46);
        // 32-bit visible fingerprint (not a security token) supplements the readable watermark.
        for (let i = 0; i < 32; i++) {
          if ((fingerprint[i >> 3] >> (i & 7)) & 1) {
            c.fillRect((i % 8) * cell, 4 + Math.floor(i / 8) * cell, cell - 1, cell - 1);
          }
        }
        c.restore();
      }
    return canvas.toBuffer("image/jpeg", 84);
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
  const rights = await downloadRights(ctx, item.id);

  if (download) {
    check(
      rights.canDownload,
      rights.needsPayment
        ? "Payment is required before downloading this PDF."
        : "Download is not authorized for this material.",
      402,
    );
    result(
      await db
        .from("access_logs")
        .insert({
          user_id: profile.id,
          material_id: item.id,
          page: 1,
          action: "download",
        })
        .select("id"),
    );
    const safeName =
      item.title
        .replace(/[^A-Za-z0-9-_ ]+/g, "")
        .trim()
        .slice(0, 80) || "material";

    if (b.mode === "url") {
      const signed = result(
        await db.storage
          .from("materials")
          .createSignedUrl(f.path, 60, { download: safeName + ".pdf" }),
      );
      return {
        url: signed.signedUrl,
        filename: safeName + ".pdf",
        expiresIn: 60,
      };
    }

    const file = result(await db.storage.from("materials").download(f.path));
    return new Response(file, {
      headers: {
        "Content-Disposition": `attachment; filename="${safeName}.pdf"`,
        "Content-Type": "application/pdf",
        "Cache-Control": "private,no-store",
      },
    });
  }

  // Free online reading for all authenticated, non-suspended students!
  const totalPages = f.pages;
  const page = b.number
    ? z.coerce.number().int().min(1).max(totalPages).parse(b.number)
    : Math.min(item.last_page || 1, totalPages);

  result(
    await db
      .from("access_logs")
      .insert({
        user_id: profile.id,
        material_id: item.id,
        page,
        action: "read",
      })
      .select("id"),
  );

  const file = result(await db.storage.from("materials").download(f.path));
  const mark = [profile.full_name, profile.register_number || profile.email]
    .filter(Boolean)
    .join(" · ");
  const bytes = await raster(
    new Uint8Array(await file.arrayBuffer()),
    page,
    mark,
    !rights.hasEntitlement && rights.price_paise > 0,
  );

  return {
    id: item.id,
    title: item.title,
    description: item.description || "",
    page,
    pages: totalPages,
    download: rights.canDownload,
    needsPayment: rights.needsPayment,
    price_paise: rights.price_paise,
    hasEntitlement: rights.hasEntitlement,
    paymentsActive: rights.paymentsActive,
    watermark: mark,
    image: "data:image/jpeg;base64," + bytes.toString("base64"),
  };
}
