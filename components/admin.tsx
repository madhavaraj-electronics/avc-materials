import { useState } from "react";
import { forms, label } from "@/lib/forms";
import { Button } from "./ui/button";
import { api, type Row } from "./api";
function describe(r: Row) {
  return (
    [r.register_number, r.full_name, r.code, r.name, r.regulation, r.title]
      .filter(Boolean)
      .join(" · ") || r.id
  );
}
export function Admin({
  table,
  data,
  offset,
}: {
  table: string;
  data: Row;
  offset: number;
}) {
  const [edit, set] = useState<Row | null>(null),
    [message, show] = useState(""),
    [busy, wait] = useState(false),
    [percent, progress] = useState(0);
  const fields = forms[table],
    locked = ["profiles", "semesters"].includes(table);
  async function run(operation: string, id?: string, form = new FormData()) {
    if (
      (operation !== "save" || id || table === "entitlements") &&
      !confirm("Confirm " + operation + " for " + label(table) + "?")
    )
      return;
    wait(true);
    show("");
    form.set("operation", operation);
    form.set("table", table);
    if (id) form.set("id", id);
    try {
      await api("admin", form, progress);
      location.reload();
    } catch (e) {
      show((e as Error).message);
      wait(false);
    }
  }
  return (
    <div className="stack">
      <h2>Administration</h2>
      <div className="row flex-wrap text-sm">
        {Object.keys(forms).map((t) => (
          <a
            key={t}
            className={t === table ? "accent font-bold" : ""}
            href={"/admin/" + t}
          >
            {label(t)}
          </a>
        ))}
      </div>
      <h3>{label(table)}</h3>
      {table === "materials" && (
        <p>
          Save a draft first. Upload a permitted PDF up to 4 MB, then edit the
          draft to publish. Video links must be free.
        </p>
      )}
      {table === "access_plans" && (
        <p>
          Choose one scope or leave all three empty for library access with a
          duration in days. Prices are in paise.
        </p>
      )}
      {message && <p role="alert">{message}</p>}
      {busy && <progress value={percent} max={100} />}
      {edit ? (
        <form
          className="stack panel max-w-xl"
          onSubmit={(e) => {
            e.preventDefault();
            run("save", edit.id, new FormData(e.currentTarget));
          }}
        >
          {Object.entries(fields).map(([key, raw]) => {
            const t = raw.replace("?", ""),
              ref = data.options[t],
              props = {
                name: key,
                required: !raw.endsWith("?") && t !== "checkbox",
                defaultValue: edit[key] ?? "",
                className: "field",
              };
            return (
              <label key={key}>
                {label(key)}
                {ref || t.includes("|") ? (
                  <select {...props}>
                    <option value="">Select…</option>
                    {(ref || t.split("|").map((id) => ({ id }))).map(
                      (r: Row) => (
                        <option key={r.id} value={r.id}>
                          {describe(r)}
                        </option>
                      ),
                    )}
                  </select>
                ) : t === "textarea" ? (
                  <textarea {...props} />
                ) : t === "checkbox" ? (
                  <input
                    className="size-5"
                    type="checkbox"
                    name={key}
                    defaultChecked={!!edit[key]}
                  />
                ) : (
                  <input {...props} type={t} />
                )}
              </label>
            );
          })}
          <Button disabled={busy}>Save</Button>
          <Button type="button" variant="outline" onClick={() => set(null)}>
            Cancel
          </Button>
        </form>
      ) : (
        <>
          {!locked && !!Object.keys(fields).length && (
            <Button className="w-fit" onClick={() => set({})}>
              Add record
            </Button>
          )}
          {!data.rows.length && <p>No records yet.</p>}
          {data.rows.map((r: Row) => (
            <div className="panel stack" key={r.id}>
              <h3>{describe(r)}</h3>
              <div className="grid md:grid-cols-2 gap-2 text-sm">
                {Object.entries(r)
                  .filter(([, v]) => v != null)
                  .map(([k, v]) => (
                    <p key={k}>
                      <strong>{label(k)}</strong>{" "}
                      {typeof v === "object" ? JSON.stringify(v) : String(v)}
                    </p>
                  ))}
              </div>
              {Object.keys(fields).length > 0 && !r.admin && (
                <div className="row flex-wrap">
                  {table !== "entitlements" && (
                    <Button
                      onClick={() => {
                        set(r);
                        window.scrollTo(0, 0);
                      }}
                    >
                      Edit
                    </Button>
                  )}
                  {!locked && (
                    <Button
                      disabled={busy}
                      variant="outline"
                      onClick={() => run("delete", r.id)}
                    >
                      Delete
                    </Button>
                  )}
                  {table === "materials" && !r.video && (
                    <form
                      className="row flex-wrap min-w-0"
                      onSubmit={(e) => {
                        e.preventDefault();
                        run("upload", r.id, new FormData(e.currentTarget));
                      }}
                    >
                      <input
                        type="file"
                        className="field"
                        required
                        name="file"
                        accept="application/pdf"
                      />
                      <Button disabled={busy}>
                        {r.material_files ? "Replace" : "Upload"} PDF
                      </Button>
                    </form>
                  )}
                </div>
              )}
            </div>
          ))}
          <div className="row">
            {offset > 0 && (
              <a href={"?offset=" + Math.max(0, offset - 25)}>Previous</a>
            )}
            {data.rows.length === 25 && (
              <a href={"?offset=" + (offset + 25)}>Next</a>
            )}
          </div>
        </>
      )}
    </div>
  );
}
