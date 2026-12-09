export {};

document.addEventListener(
  "submit",
  (e: SubmitEvent) => {
    const f = e.target as HTMLFormElement | null;
    if (!(f && f.tagName === "FORM" && f.dataset && f.dataset.bextForm)) return;
    e.preventDefault();
    const fd = new FormData(f);
    const sb = f.querySelector('[type="submit"]') as HTMLButtonElement | HTMLInputElement | null;
    if (sb) sb.disabled = true;
    f.dispatchEvent(new CustomEvent("bext:pending", { bubbles: true }));
    fetch(f.action, {
      method: f.method || "POST",
      body: fd,
      headers: { "x-bext-form": "1" },
      credentials: "same-origin",
    })
      .then((r) =>
        r.json().then(
          (j: unknown) => ({ ok: r.ok, status: r.status, result: j }),
          () => ({ ok: r.ok, status: r.status, result: null }),
        ),
      )
      .then((d) => {
        f.dispatchEvent(new CustomEvent("bext:result", { detail: d, bubbles: true }));
        if (d.ok) f.reset();
      })
      .catch((err: unknown) => {
        f.dispatchEvent(
          new CustomEvent("bext:result", {
            detail: { ok: false, status: 0, error: String(err) },
            bubbles: true,
          }),
        );
      })
      .finally(() => {
        if (sb) sb.disabled = false;
      });
  },
  true,
);
