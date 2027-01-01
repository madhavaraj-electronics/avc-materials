export type Row = Record<string, any>;
export function api(
  action: string,
  body: Row = {},
  progress?: (n: number) => void,
): Promise<Row> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", "/api/" + action);
    x.responseType = "json";
    if (progress)
      x.upload.onprogress = (e) =>
        progress(Math.round((e.loaded * 100) / e.total));
    x.onload = () =>
      x.status === 200
        ? resolve(x.response)
        : reject(new Error(x.response?.error || "Request failed. Try again."));
    x.onerror = () => reject(new Error("Check your connection."));
    if (body instanceof FormData) x.send(body);
    else {
      x.setRequestHeader("Content-Type", "application/json");
      x.send(JSON.stringify(body));
    }
  });
}
