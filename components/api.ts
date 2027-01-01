export type Row = Record<string, any>;

export function api(
  action: string,
  body: Row = {},
  progress?: (n: number) => void,
): Promise<Row> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", "/api/" + action);
    x.withCredentials = true;
    x.responseType = "json";
    if (progress)
      x.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) {
          progress(Math.round((e.loaded * 100) / e.total));
        }
      };
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) {
        if (!x.response || typeof x.response !== "object") {
          reject(new Error("The server returned an unexpected response. Confirm the portal API is running, then try again."));
          return;
        }
        resolve(x.response);
      } else {
        const msg =
          x.response?.error ||
          (x.status === 503
            ? "Server configuration or database is unavailable."
            : x.status === 403
              ? "Access denied. Refresh the page and try again."
              : "Request failed. Please try again.");
        reject(new Error(msg));
      }
    };
    x.onerror = () =>
      reject(new Error("Network error. Check your internet connection and try again."));
    x.ontimeout = () =>
      reject(new Error("Request timed out. Please try again."));
    x.timeout = 30000;
    if (body instanceof FormData) x.send(body);
    else {
      x.setRequestHeader("Content-Type", "application/json");
      x.send(JSON.stringify(body));
    }
  });
}

export async function getSession(): Promise<{ user: Row | null }> {
  const res = await fetch("/api/session", {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) return { user: null };
  return res.json().catch(() => ({ user: null }));
}
