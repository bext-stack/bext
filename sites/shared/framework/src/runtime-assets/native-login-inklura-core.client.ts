import inkluraCss from "./native-login-inklura.css";
import busyCss from "./native-login-busy.css";

interface InkluraLoginWindow extends Window {
  __inkluraNativeLogin?: boolean;
  [key: string]: unknown;
}

interface NativeLoginFormElement extends HTMLFormElement {
  __nativeLoginReady?: boolean;
}

interface LockableElement extends HTMLElement {
  disabled?: boolean;
  __nativeLoginLocked?: boolean;
}

interface HttpError extends Error {
  status?: number;
}

interface PasskeyClient {
  authenticate: (endpoint: string, email: string) => Promise<unknown>;
}

interface VerificationPayload {
  ok?: boolean;
  next?: string;
  status?: string;
  error?: string;
  challenge?: string;
  mfa_required?: boolean;
  methods?: string[];
  tenant_selection_required?: boolean;
  tenants?: Array<{ id?: string; name?: string }>;
}

export function bootInkluraNativeLogin(): void {
  const win = window as unknown as InkluraLoginWindow;
  if (win.__inkluraNativeLogin) return;
  win.__inkluraNativeLogin = true;

  const styles = document.createElement("style");
  styles.textContent = inkluraCss;
  document.head.appendChild(styles);

  function ready(): void {
    document
      .querySelectorAll(
        'form[data-native-login],form[action="/api/auth/password-login"],form[data-login-form],form[data-form="login"]',
      )
      .forEach((node) => {
        enhance(node as NativeLoginFormElement);
      });
  }

  function enhance(form: NativeLoginFormElement): void {
    if (form.__nativeLoginReady) return;
    const email = form.querySelector('input[name="email"]') as HTMLInputElement | null;
    const password = form.querySelector('input[name="password"]') as HTMLInputElement | null;
    const submit = form.querySelector('button[type="submit"],input[type="submit"]') as
      | HTMLButtonElement
      | HTMLInputElement
      | null;
    if (!email || !password || !submit) return;
    form.__nativeLoginReady = true;

    const langInput = form.querySelector('input[name="lang"],input[name="locale"]') as HTMLInputElement | null;
    const en = ((langInput && langInput.value) || document.documentElement.lang || "fr").toLowerCase().indexOf("en") === 0;
    function tr(fr: string, english: string): string {
      return en ? english : fr;
    }

    const custom =
      form.getAttribute("action") !== "/api/auth/password-login" &&
      form.matches('[data-login-form],[data-form="login"]');
    const endpoint = custom ? "/auth/login-form" : form.getAttribute("action") || "/api/auth/password-login";

    const error = document.createElement("div");
    error.className = "native-login-error";
    error.hidden = true;
    error.setAttribute("role", "alert");
    error.tabIndex = -1;
    form.prepend(error);

    const modal = form.hasAttribute("data-native-login-modal") ? document.createElement("dialog") : null;
    const panel = document.createElement("div");
    panel.className = "native-login-panel";
    panel.hidden = true;
    panel.setAttribute("aria-label", tr("Vérifier votre connexion", "Verify your sign-in"));
    form.appendChild(panel);
    panel.style.setProperty("--native-login-accent", getComputedStyle(submit).backgroundColor);
    panel.style.setProperty("--native-login-accent-text", getComputedStyle(submit).color);

    let close: HTMLButtonElement | null = null;
    if (modal) {
      modal.className = "native-login-modal";
      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("aria-labelledby", "native-login-title");
      close = document.createElement("button");
      close.type = "button";
      close.className = "native-login-close";
      close.textContent = tr("Fermer", "Close");
      close.onclick = () => {
        if (!active) {
          reset();
          password.value = "";
          email.focus();
        }
      };
      modal.appendChild(close);
      modal.appendChild(panel);
      document.body.appendChild(modal);
      modal.addEventListener("cancel", (e) => {
        e.preventDefault();
        close!.click();
      });
      modal.addEventListener("close", () => {
        if (pending) reset();
      });
    }

    const actions = document.createElement("div");
    actions.className = "native-login-actions";
    const passkeyEndpoint = form.getAttribute("data-native-passkey");
    const passkey = (passkeyEndpoint ? document.createElement("button") : document.createElement("a")) as
      | HTMLButtonElement
      | HTMLAnchorElement;
    if (passkeyEndpoint) (passkey as HTMLButtonElement).type = "button";
    passkey.textContent = tr("Se connecter avec une clé d\u2019accès", "Sign in with a passkey");

    const sso = new URL(custom ? "/auth/login?key=1" : "/auth/sso?key=1", location.origin);
    let fd = new FormData(form);
    ["return", "next", "from", "lang", "locale"].forEach((k) => {
      const v = fd.get(k) || new URL(location.href).searchParams.get(k);
      if (v) sso.searchParams.set(k, String(v));
    });
    if (!passkeyEndpoint) {
      (passkey as HTMLAnchorElement).href = sso.pathname + sso.search;
    } else {
      passkey.onclick = () => {
        void run(async () => {
          if (!email.value.trim() || !email.validity.valid) {
            fail(
              tr(
                "Saisissez votre adresse e-mail pour utiliser votre clé.",
                "Enter your email address to use your passkey.",
              ),
            );
            return;
          }
          const client = win[form.getAttribute("data-native-passkey-client") || "CaissePasskey"] as
            | PasskeyClient
            | undefined;
          if (!client) {
            throw new Error(
              tr("Rechargez la page pour utiliser une clé d\u2019accès.", "Reload the page to use a passkey."),
            );
          }
          await client.authenticate(passkeyEndpoint, email.value.trim());
          password.value = "";
          await verified();
        }, passkey);
      };
    }
    actions.appendChild(passkey);

    const note = document.createElement("p");
    note.className = "native-login-note";
    note.textContent = tr(
      "Clé d\u2019accès sur votre appareil ou clé de sécurité.",
      "Use a passkey on your device or a security key.",
    );
    actions.appendChild(note);

    const settings = document.createElement("p");
    settings.className = "native-login-note";
    const settingsLink = document.createElement("a");
    settingsLink.href = form.getAttribute("data-native-security") || "https://auth.inklura.fr/auth/factors";
    settingsLink.textContent = form.hasAttribute("data-native-security")
      ? tr("Gérer mes clés d\u2019accès sur ce site", "Manage passkeys on this site")
      : tr("Gérer mes clés et la double authentification", "Manage passkeys and two-factor authentication");
    settings.appendChild(settingsLink);
    actions.appendChild(settings);
    form.after(actions);

    if (!form.querySelector("[data-password-toggle],.auth-password-toggle,.am-password-toggle")) {
      const wrap = document.createElement("div");
      wrap.className = "native-login-password";
      password.before(wrap);
      wrap.appendChild(password);
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "native-login-toggle";
      toggle.textContent = tr("Afficher", "Show");
      toggle.setAttribute("aria-label", tr("Afficher le mot de passe", "Show password"));
      toggle.setAttribute("aria-pressed", "false");
      wrap.appendChild(toggle);
      toggle.onclick = () => {
        const show = password.type === "password";
        password.type = show ? "text" : "password";
        toggle.textContent = show ? tr("Masquer", "Hide") : tr("Afficher", "Show");
        toggle.setAttribute(
          "aria-label",
          show ? tr("Masquer le mot de passe", "Hide password") : tr("Afficher le mot de passe", "Show password"),
        );
        toggle.setAttribute("aria-pressed", String(show));
        password.focus();
      };
    }

    let active = false;
    let pending = false;
    let method = "";
    let challenge = "";
    let nextFocus: HTMLElement | null = null;
    const submitHtml = submit.innerHTML;
    let hiddenFields: HTMLElement[] = [];

    function fail(message?: string): void {
      error.textContent = message || tr("Connexion impossible. Réessayez.", "Unable to sign in. Try again.");
      error.hidden = false;
      nextFocus = error;
    }

    if (!document.getElementById("native-login-busy-style")) {
      const bs = document.createElement("style");
      bs.id = "native-login-busy-style";
      bs.textContent = busyCss;
      document.head.appendChild(bs);
    }

    let runId = 0;
    let leaving = false;
    let shown: HTMLElement | null = null;
    let shownHtml = "";
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    let leaveTimer: ReturnType<typeof setTimeout> | null = null;

    function showBusy(el: HTMLElement | undefined, label: string): void {
      if (!el || el.tagName === "A") return;
      shown = el;
      shownHtml = el.innerHTML;
      el.setAttribute("data-native-busy", "");
      el.setAttribute("aria-busy", "true");
      const sp = document.createElement("span");
      sp.className = "native-login-busy-spin";
      sp.setAttribute("aria-hidden", "true");
      el.replaceChildren(sp, document.createTextNode(label));
    }

    function hideBusy(): void {
      if (shown) {
        if (shown.isConnected) shown.innerHTML = shownHtml;
        shown.removeAttribute("data-native-busy");
        shown.removeAttribute("aria-busy");
      }
      shown = null;
    }

    const PROVIDERS = "[data-sso-provider],[data-seo-provider],[data-auth-provider],[data-sso-url]";
    let lockedOthers: LockableElement[] = [];

    document.addEventListener(
      "click",
      (e: MouseEvent) => {
        if (!(active || leaving)) return;
        const target = e.target as Element | null;
        const t = target && target.closest ? target.closest(PROVIDERS) : null;
        if (t && !form.contains(t)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    );

    function lockOthers(): void {
      document.querySelectorAll(PROVIDERS).forEach((node) => {
        const el = node as LockableElement;
        if (form.contains(el) || lockedOthers.indexOf(el) >= 0) return;
        lockedOthers.push(el);
        el.classList.add("native-login-locked");
        el.setAttribute("aria-disabled", "true");
        if (el.tagName === "BUTTON" && !el.disabled) {
          el.disabled = true;
          el.__nativeLoginLocked = true;
        }
      });
    }

    function unlockOthers(): void {
      lockedOthers.forEach((el) => {
        el.classList.remove("native-login-locked");
        el.removeAttribute("aria-disabled");
        if (el.__nativeLoginLocked) {
          el.disabled = false;
          el.__nativeLoginLocked = false;
        }
      });
      lockedOthers = [];
    }

    function lock(): void {
      lockOthers();
      if (passkey.tagName === "BUTTON") passkey.classList.add("native-login-locked");
      form.setAttribute("aria-busy", "true");
      email!.readOnly = password!.readOnly = true;
      submit!.disabled = true;
      (passkey as HTMLButtonElement).disabled = true;
      if (close) close.disabled = true;
      panel.querySelectorAll("button,input,select").forEach((el) => {
        (el as HTMLButtonElement | HTMLInputElement | HTMLSelectElement).disabled = true;
      });
    }

    function unlock(): void {
      if (watchdog !== null) clearTimeout(watchdog);
      if (leaveTimer !== null) clearTimeout(leaveTimer);
      watchdog = leaveTimer = null;
      leaving = false;
      active = false;
      hideBusy();
      unlockOthers();
      passkey.classList.remove("native-login-locked");
      form.setAttribute("aria-busy", "false");
      email!.readOnly = password!.readOnly = false;
      submit!.disabled = false;
      (passkey as HTMLButtonElement).disabled = false;
      if (close) close.disabled = false;
      panel.querySelectorAll("button,input,select").forEach((el) => {
        (el as HTMLButtonElement | HTMLInputElement | HTMLSelectElement).disabled = false;
      });
      if (nextFocus && nextFocus.isConnected) {
        nextFocus.focus();
        nextFocus = null;
      }
    }

    window.addEventListener("pageshow", (e: PageTransitionEvent) => {
      if (e.persisted && (active || leaving)) unlock();
    });

    async function run(fn: () => Promise<void>, trigger?: HTMLElement): Promise<void> {
      if (active || leaving) return;
      active = true;
      const id = ++runId;
      error.hidden = true;
      lock();
      showBusy(
        trigger,
        trigger === submit ? tr("Connexion en cours\u2026", "Signing in\u2026") : tr("Patientez\u2026", "Please wait\u2026"),
      );
      watchdog = setTimeout(() => {
        if (id !== runId || !active) return;
        runId++;
        unlock();
        fail(
          tr(
            "La connexion prend plus de temps que prévu. Réessayez.",
            "Signing in is taking longer than expected. Try again.",
          ),
        );
        if (nextFocus) {
          nextFocus.focus();
          nextFocus = null;
        }
      }, 90000);
      try {
        await fn();
      } catch (err: unknown) {
        if (id !== runId) return;
        const e = err as HttpError;
        if (e.status === 401) {
          reset();
          password!.value = "";
        }
        fail(
          e.name === "AbortError"
            ? tr("Le service met trop de temps à répondre. Réessayez.", "The service took too long. Try again.")
            : e.message || tr("Réseau indisponible. Réessayez.", "Network unavailable. Try again."),
        );
      } finally {
        if (id === runId) {
          if (leaving) {
            if (watchdog !== null) clearTimeout(watchdog);
            watchdog = null;
            if (shown && shown.isConnected) {
              shown.replaceChildren(
                shown.firstChild || "",
                document.createTextNode(tr("Connexion réussie\u2026", "Signed in\u2026")),
              );
            }
            leaveTimer = setTimeout(() => {
              if (leaving) unlock();
            }, 15000);
          } else {
            unlock();
          }
        }
      }
    }

    async function request(url: string, data: URLSearchParams | Record<string, unknown>, json: boolean): Promise<VerificationPayload> {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, 20000);
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": json ? "application/json" : "application/x-www-form-urlencoded;charset=UTF-8",
          },
          body: json ? JSON.stringify(data) : data.toString(),
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
          signal: controller.signal,
        });
        let p: VerificationPayload;
        try {
          p = (await r.json()) as VerificationPayload;
        } catch {
          throw new Error(tr("Réponse invalide du service. Réessayez.", "Invalid service response. Try again."));
        }
        if (!p || typeof p !== "object") {
          throw new Error(tr("Réponse invalide du service.", "Invalid service response."));
        }
        if (!r.ok) {
          const e = new Error(p.error || tr("Vérification refusée. Réessayez.", "Verification failed. Try again.")) as HttpError;
          e.status = r.status;
          throw e;
        }
        return p;
      } finally {
        clearTimeout(timer);
      }
    }

    function localNext(value: unknown): string {
      if (typeof value !== "string" || value[0] !== "/" || value[1] === "/" || /[\\\u0000-\u0020]/.test(value)) {
        return "/";
      }
      return value;
    }

    function finish(p: VerificationPayload): void {
      if (p.ok !== true) throw new Error(p.error || tr("Connexion refusée.", "Sign-in refused."));
      leaving = true;
      location.replace(localNext(p.next || fd.get("return") || fd.get("next") || fd.get("from") || "/"));
    }

    function hideCredentials(): void {
      if (hiddenFields.length) return;
      Array.from(form.children).forEach((node) => {
        const el = node as HTMLElement;
        if (el === panel || el === error || el.hidden) return;
        hiddenFields.push(el);
        el.hidden = true;
      });
      actions.hidden = true;
    }

    function reset(): void {
      pending = false;
      method = "";
      challenge = "";
      panel.hidden = true;
      panel.replaceChildren();
      if (modal) {
        form.prepend(error);
        if (modal.open) modal.close();
      }
      hiddenFields.forEach((el) => {
        el.hidden = false;
      });
      hiddenFields = [];
      submit!.hidden = false;
      submit!.innerHTML = submitHtml;
      actions.hidden = false;
      const tenant = form.querySelector('input[name="tenant_id"]');
      if (tenant) tenant.remove();
    }

    function button(label: string, fn: () => Promise<void>): HTMLButtonElement {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.onclick = () => {
        void run(fn, b);
      };
      return b;
    }

    function heading(title: string, description?: string): void {
      panel.replaceChildren();
      const h = document.createElement("h2");
      h.textContent = title;
      h.id = "native-login-title";
      panel.appendChild(h);
      if (description) {
        const p = document.createElement("p");
        p.textContent = description;
        panel.appendChild(p);
      }
      panel.hidden = false;
      if (modal) {
        modal.insertBefore(error, panel);
        if (!modal.open) modal.showModal();
      }
    }

    function backButton(): void {
      panel.appendChild(
        button(tr("Recommencer la connexion", "Start again"), async () => {
          reset();
          password!.value = "";
          nextFocus = email;
        }),
      );
    }

    async function clearProof(): Promise<void> {
      try {
        await request("/api/auth/verification", { action: "clear" }, true);
      } catch {
        // The app session is already issued; the proof also expires after five minutes.
      }
    }

    async function complete(): Promise<void> {
      const params = new URLSearchParams();
      params.set("identity", "1");
      ["return", "next", "from", "lang", "locale"].forEach((k) => {
        if (fd.get(k)) params.set(k, String(fd.get(k)));
      });
      const result = await request(endpoint, params, false);
      if (result.ok === true) await clearProof();
      finish(result);
    }

    function retryComplete(): void {
      heading(
        tr("Vérification réussie", "Verification successful"),
        tr("Terminez la connexion pour ouvrir votre espace.", "Finish signing in to open your workspace."),
      );
      panel.appendChild(button(tr("Ouvrir mon espace", "Open my workspace"), complete));
      backButton();
    }

    async function verified(): Promise<void> {
      retryComplete();
      await complete();
    }

    function codeView(): void {
      heading(
        tr("Vérifier votre connexion", "Verify your sign-in"),
        method === "totp"
          ? tr(
              "Saisissez le code de votre application d\u2019authentification.",
              "Enter the code from your authenticator app.",
            )
          : tr(
              "Un code a été envoyé. Il est valable cinq minutes.",
              "A code was sent. It is valid for five minutes.",
            ),
      );
      const codeBox = document.createElement("div");
      codeBox.className = "native-login-code";
      const label = document.createElement("label");
      label.textContent = tr("Code à 6 chiffres", "6-digit code");
      const input = document.createElement("input");
      input.inputMode = "numeric";
      input.autocomplete = "one-time-code";
      input.maxLength = 6;
      input.pattern = "[0-9]{6}";
      input.setAttribute("aria-label", label.textContent);
      label.appendChild(input);
      codeBox.appendChild(label);

      const validate = button(tr("Vérifier et se connecter", "Verify and sign in"), async () => {
        if (!/^\d{6}$/.test(input.value.trim())) {
          input.setAttribute("aria-invalid", "true");
          fail(tr("Saisissez les 6 chiffres du code.", "Enter all 6 digits."));
          return;
        }
        try {
          const p = await request(
            "/api/auth/verification",
            { action: "verify", method, challenge, code: input.value.trim() },
            true,
          );
          if (p.ok !== true) throw new Error(tr("Réponse de vérification invalide.", "Invalid verification response."));
          input.value = "";
          await verified();
        } catch (e) {
          if (input.isConnected) input.setAttribute("aria-invalid", "true");
          throw e;
        }
      });
      codeBox.appendChild(validate);
      input.oninput = () => {
        input.removeAttribute("aria-invalid");
        error.hidden = true;
      };
      input.onkeydown = (e: KeyboardEvent) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (!active) validate.click();
        }
      };
      panel.appendChild(codeBox);
      if (method !== "totp") {
        panel.appendChild(
          button(tr("Renvoyer un code", "Send a new code"), async () => {
            const p = await request("/api/auth/verification", { action: "send", method }, true);
            if (typeof p.challenge !== "string") throw new Error(tr("Envoi impossible. Réessayez.", "Unable to send. Try again."));
            challenge = p.challenge;
            codeView();
          }),
        );
      }
      panel.appendChild(button(tr("Choisir une autre méthode", "Choose another method"), showMethods));
      backButton();
      nextFocus = input;
    }

    async function choose(value: string): Promise<void> {
      method = value;
      challenge = "";
      if (method !== "totp") {
        const p = await request("/api/auth/verification", { action: "send", method }, true);
        if (typeof p.challenge !== "string") throw new Error(tr("Envoi impossible. Réessayez.", "Unable to send. Try again."));
        challenge = p.challenge;
      }
      codeView();
    }

    async function showMethods(): Promise<void> {
      pending = true;
      password!.value = "";
      heading(tr("Vérifier votre connexion", "Verify your sign-in"));
      hideCredentials();
      panel.appendChild(button(tr("Reprendre la vérification", "Resume verification"), showMethods));
      backButton();
      const data = await request("/api/auth/verification", { action: "status" }, true);
      if (typeof data.mfa_required !== "boolean" || !Array.isArray(data.methods)) {
        throw new Error(tr("Réponse de vérification invalide.", "Invalid verification response."));
      }
      if (!data.mfa_required) {
        await verified();
        return;
      }
      heading(
        tr("Vérifier votre connexion", "Verify your sign-in"),
        tr("Choisissez comment recevoir ou générer votre code.", "Choose how to receive or generate your code."),
      );
      const list = document.createElement("div");
      list.className = "native-login-methods";
      const names: Record<string, string> = {
        email: tr("Recevoir un code par e-mail", "Email me a code"),
        sms: tr("Recevoir un code par SMS", "Text me a code"),
        totp: tr("Application d\u2019authentification", "Authenticator app"),
      };
      data.methods.forEach((m) => {
        if (names[m]) list.appendChild(button(names[m], () => choose(m)));
      });
      panel.appendChild(list);
      if (!list.children.length) {
        const p = document.createElement("p");
        p.textContent = tr(
          "Aucune méthode disponible. Recommencez avec une clé d\u2019accès.",
          "No method available. Start again with a passkey.",
        );
        panel.appendChild(p);
      }
      backButton();
      nextFocus = list.querySelector("button");
    }

    function showTenants(tenants: Array<{ id?: string; name?: string }>): void {
      heading(tr("Choisissez un espace", "Choose a workspace"));
      const list = document.createElement("div");
      list.className = "native-login-methods";
      tenants.forEach((t) => {
        if (!t || typeof t.id !== "string") return;
        const tenantId = t.id;
        list.appendChild(
          button(t.name || tr("Espace", "Workspace"), async () => {
            const params = new URLSearchParams();
            new FormData(form).forEach((v, k) => {
              params.append(k, String(v));
            });
            params.set("tenant_id", tenantId);
            await login(params);
          }),
        );
      });
      panel.appendChild(list);
      submit!.hidden = true;
      panel.appendChild(
        button(tr("Utiliser une autre adresse", "Use another address"), async () => {
          reset();
          nextFocus = email;
        }),
      );
      nextFocus = list.querySelector("button");
    }

    async function login(params: URLSearchParams): Promise<void> {
      const p = await request(endpoint, params, false);
      if (p.status === "mfa_required") {
        pending = true;
        heading(tr("Vérifier votre connexion", "Verify your sign-in"));
        hideCredentials();
        panel.appendChild(button(tr("Reprendre la vérification", "Resume verification"), showMethods));
        backButton();
        await showMethods();
        return;
      }
      if ((p.status === "tenant_selection_required" || p.tenant_selection_required === true) && Array.isArray(p.tenants)) {
        showTenants(p.tenants);
        return;
      }
      if (p.ok === true) await clearProof();
      finish(p);
    }

    form.addEventListener(
      "submit",
      (event: SubmitEvent) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (pending) return;
        if (!email.value.trim() || !password.value) {
          fail(tr("Renseignez votre email et votre mot de passe.", "Enter your email and password."));
          if (nextFocus) {
            nextFocus.focus();
            nextFocus = null;
          }
          return;
        }
        fd = new FormData(form);
        const params = new URLSearchParams();
        fd.forEach((v, k) => {
          params.append(k, String(v));
        });
        void run(() => login(params), submit);
      },
      true,
    );

    email.addEventListener("input", () => {
      if (!pending) {
        panel.hidden = true;
        submit.hidden = false;
      }
    });

    if (new URL(location.href).searchParams.get("verification") === "required") {
      void run(showMethods);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ready);
  } else {
    ready();
  }

  new MutationObserver((changes) => {
    if (
      changes.some((c) =>
        Array.from(c.addedNodes).some(
          (n) => n.nodeType === 1 && ((n as Element).matches("form,dialog") || !!(n as Element).querySelector("form")),
        ),
      )
    ) {
      ready();
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
}
