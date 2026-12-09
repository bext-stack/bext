import legacyCss from "./native-login-legacy.css";

interface NativeLoginFormElement extends HTMLFormElement {
  __nativeLoginReady?: boolean;
}

interface TenantChoice {
  id?: string | number;
  name?: string;
  domain?: string;
  host?: string;
  slug?: string;
}

interface LegacyLoginPayload {
  ok?: boolean;
  next?: string;
  status?: string;
  tenant_selection_required?: boolean;
  tenants?: TenantChoice[];
  message?: string;
  error?: string;
}

export function bootLegacyNativeLogin(): void {
  function ready(): void {
    const form = document.querySelector(
      'form[data-native-login],form[action="/api/auth/password-login"]',
    ) as NativeLoginFormElement | null;
    if (!form || form.__nativeLoginReady) return;
    form.__nativeLoginReady = true;

    const email = form.querySelector('input[name="email"]') as HTMLInputElement | null;
    const password = form.querySelector('input[name="password"]') as HTMLInputElement | null;
    const submit = form.querySelector('button[type="submit"],input[type="submit"]') as
      | HTMLButtonElement
      | HTMLInputElement
      | null;
    if (!email || !password || !submit) return;

    const langInput = form.querySelector('input[name="lang"],input[name="locale"]') as HTMLInputElement | null;
    const lang = ((langInput && langInput.value) || document.documentElement.lang || "fr").toLowerCase();
    const en = lang.indexOf("en") === 0;
    const copy = en
      ? {
          show: "Show",
          hide: "Hide",
          showAria: "Show password",
          hideAria: "Hide password",
          missing: "Enter your email and password.",
          busy: "Signing in\u2026",
          done: "Signed in",
          choose: "Several workspaces use this address. Choose one to continue.",
          chooseTitle: "Choose a workspace",
          other: "Use another address",
          opening: "Opening\u2026",
          fallback: "Unable to sign in. Try again.",
          network: "Network unavailable. Try again shortly.",
          space: "Workspace",
        }
      : {
          show: "Afficher",
          hide: "Masquer",
          showAria: "Afficher le mot de passe",
          hideAria: "Masquer le mot de passe",
          missing: "Renseignez votre email et votre mot de passe.",
          busy: "Connexion en cours\u2026",
          done: "Connexion réussie",
          choose: "Plusieurs espaces sont associés à cette adresse. Choisissez celui à ouvrir.",
          chooseTitle: "Choisissez un espace",
          other: "Utiliser une autre adresse",
          opening: "Ouverture\u2026",
          fallback: "Connexion impossible. Réessayez.",
          network: "Réseau indisponible. Réessayez dans un instant.",
          space: "Espace",
        };

    const style = document.createElement("style");
    style.textContent = legacyCss;
    document.head.appendChild(style);

    const error = document.createElement("div");
    error.className = "native-login-error";
    error.hidden = true;
    error.setAttribute("role", "alert");
    error.setAttribute("tabindex", "-1");
    form.insertBefore(error, form.firstChild);

    const picker = document.createElement("div");
    picker.className = "native-login-picker";
    picker.hidden = true;
    picker.setAttribute("aria-live", "polite");
    form.insertBefore(picker, error.nextSibling);

    const wrap = document.createElement("div");
    wrap.className = "native-login-password";
    password.parentNode!.insertBefore(wrap, password);
    wrap.appendChild(password);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "native-login-toggle";
    toggle.textContent = copy.show;
    toggle.setAttribute("aria-label", copy.showAria);
    toggle.setAttribute("aria-pressed", "false");
    wrap.appendChild(toggle);
    toggle.addEventListener("click", () => {
      const reveal = password.type === "password";
      password.type = reveal ? "text" : "password";
      toggle.textContent = reveal ? copy.hide : copy.show;
      toggle.setAttribute("aria-label", reveal ? copy.hideAria : copy.showAria);
      toggle.setAttribute("aria-pressed", reveal ? "true" : "false");
      password.focus();
    });

    const submitHtml = submit.innerHTML;
    function busy(on: boolean): void {
      form!.setAttribute("aria-busy", on ? "true" : "false");
      submit!.disabled = on;
      submit!.innerHTML = on
        ? '<span class="native-login-spin" aria-hidden="true"></span>' + copy.busy
        : submitHtml;
    }

    let lastPick: [TenantChoice[], string | undefined] | null = null;
    function fail(message?: string): void {
      if (!picker.hidden && lastPick) showPicker(lastPick[0], lastPick[1]);
      error.textContent = message || copy.fallback;
      error.hidden = false;
      try {
        error.focus({ preventScroll: true });
      } catch {
        error.focus();
      }
    }

    function clearChoice(): void {
      const h = form!.querySelector('input[name="tenant_id"]');
      if (h) h.remove();
      picker.textContent = "";
      picker.hidden = true;
      submit!.hidden = false;
    }
    email.addEventListener("input", clearChoice);

    function choose(id: string): void {
      let h = form!.querySelector('input[name="tenant_id"]') as HTMLInputElement | null;
      if (!h) {
        h = document.createElement("input");
        h.type = "hidden";
        h.name = "tenant_id";
        form!.appendChild(h);
      }
      h.value = id;
      if (typeof form!.requestSubmit === "function") form!.requestSubmit(submit);
      else form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }

    function monogram(name: string): string {
      const w = String(name || "?")
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      return ((w[0] || "?").charAt(0) + (w.length > 1 ? w[1].charAt(0) : (w[0] || "").charAt(1) || "")).toUpperCase();
    }

    function hue(name: string): number {
      let x = 0;
      const str = String(name || "");
      for (let i = 0; i < str.length; i++) x = (x * 31 + str.charCodeAt(i)) >>> 0;
      return x % 360;
    }

    function svg(d: string): SVGSVGElement {
      const ns = "http://www.w3.org/2000/svg";
      const el = document.createElementNS(ns, "svg");
      const pa = document.createElementNS(ns, "path");
      el.setAttribute("viewBox", "0 0 16 16");
      el.setAttribute("fill", "none");
      el.setAttribute("stroke", "currentColor");
      el.setAttribute("stroke-width", "1.8");
      el.setAttribute("stroke-linecap", "round");
      el.setAttribute("stroke-linejoin", "round");
      el.setAttribute("aria-hidden", "true");
      el.setAttribute("class", "native-login-chev");
      pa.setAttribute("d", d);
      el.appendChild(pa);
      return el;
    }

    function showPicker(tenants: TenantChoice[], message?: string): void {
      lastPick = [tenants, message];
      picker.textContent = "";
      const t = document.createElement("h2");
      t.textContent = copy.chooseTitle;
      t.id = "native-login-picker-title";
      picker.appendChild(t);
      const p = document.createElement("p");
      p.textContent = message || copy.choose;
      picker.appendChild(p);
      const list = document.createElement("ul");
      list.className = "native-login-list";
      list.setAttribute("aria-labelledby", "native-login-picker-title");

      tenants.forEach((tn, i) => {
        if (!tn || !tn.id) return;
        const full = String(tn.name || copy.space + " " + (i + 1));
        const parts = full.split(/\s+[-\u2013\u2014·]\s+/);
        const main = parts.shift() || full;
        const sub = parts.join(" · ") || String(tn.domain || tn.host || tn.slug || "");
        const li = document.createElement("li");
        const b = document.createElement("button");
        b.type = "button";
        b.className = "native-login-choice";
        b.setAttribute("aria-label", full);
        const h = hue(full);
        const m = document.createElement("span");
        m.className = "native-login-mono";
        m.setAttribute("aria-hidden", "true");
        m.textContent = monogram(main);
        m.style.background = "hsl(" + h + " 60% 90%)";
        m.style.color = "hsl(" + h + " 50% 28%)";
        const n = document.createElement("span");
        n.className = "native-login-name";
        const nb = document.createElement("b");
        nb.textContent = main;
        n.appendChild(nb);
        if (sub) {
          const nsEl = document.createElement("small");
          nsEl.textContent = sub;
          n.appendChild(nsEl);
        }
        b.appendChild(m);
        b.appendChild(n);
        b.appendChild(svg("M6 3.5 10.5 8 6 12.5"));
        b.addEventListener("click", () => {
          list.querySelectorAll("button").forEach((o) => {
            o.disabled = o !== b;
          });
          b.setAttribute("aria-busy", "true");
          const sp = document.createElement("span");
          sp.className = "native-login-spin";
          sp.setAttribute("aria-hidden", "true");
          const ch = b.querySelector(".native-login-chev");
          if (ch) b.replaceChild(sp, ch);
          if (sub && n.lastChild) {
            n.lastChild.textContent = copy.opening;
          } else {
            const o = document.createElement("small");
            o.textContent = copy.opening;
            n.appendChild(o);
          }
          choose(String(tn.id));
        });
        li.appendChild(b);
        list.appendChild(li);
      });

      list.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const bs = Array.prototype.slice.call(list.querySelectorAll("button:not([disabled])")) as HTMLButtonElement[];
        const k = bs.indexOf(document.activeElement as HTMLButtonElement);
        if (k < 0) return;
        e.preventDefault();
        const nx = bs[(k + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length];
        if (nx) nx.focus();
      });
      picker.appendChild(list);

      const back = document.createElement("button");
      back.type = "button";
      back.className = "native-login-back";
      back.textContent = copy.other;
      back.addEventListener("click", () => {
        clearChoice();
        email!.focus();
        if (typeof email!.select === "function") email!.select();
      });
      picker.appendChild(back);
      picker.hidden = false;
      submit!.hidden = true;
      const first = list.querySelector("button");
      if (first) first.focus();
    }

    form.addEventListener("submit", (event: SubmitEvent) => {
      event.preventDefault();
      error.hidden = true;
      if (!String(email.value || "").trim() || !String(password.value || "")) {
        fail(copy.missing);
        return;
      }
      const params = new URLSearchParams();
      new FormData(form).forEach((v, k) => {
        params.append(k, String(v));
      });
      busy(true);
      fetch(form.action, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        },
        body: params.toString(),
        credentials: "same-origin",
      })
        .then((r) =>
          r.text().then((t) => {
            let p: LegacyLoginPayload = {};
            try {
              p = JSON.parse(t) as LegacyLoginPayload;
            } catch {
              // Non-JSON error body
            }
            return { ok: r.ok, p };
          }),
        )
        .then((r) => {
          if (r.ok && r.p && r.p.ok) {
            submit.textContent = copy.done;
            const from = form.querySelector('input[name="from"],input[name="next"]') as HTMLInputElement | null;
            window.location.replace(r.p.next || (from && from.value) || "/");
            return;
          }
          busy(false);
          if (
            r.p &&
            (r.p.status === "tenant_selection_required" || r.p.tenant_selection_required === true) &&
            Array.isArray(r.p.tenants)
          ) {
            showPicker(r.p.tenants, r.p.message || r.p.error);
            return;
          }
          fail(r.p && r.p.error);
        })
        .catch(() => {
          busy(false);
          fail(copy.network);
        });
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ready);
  } else {
    ready();
  }
}
