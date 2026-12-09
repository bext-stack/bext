export {};

interface EditorialTextApi {
  htmlWithLinks: (before: string, text: string) => string;
  replaceRange: (range: Range, text: string) => void;
  plain: (html: string) => string;
}

interface EditorialWindow extends Window {
  InkluraEditorialText?: EditorialTextApi;
}

interface LinkSegment {
  start: number;
  end: number;
  node: HTMLAnchorElement;
}

const win = window as unknown as EditorialWindow;

if (!win.InkluraEditorialText) {
  function htmlWithLinks(before: string, text: string): string {
    const old = document.createElement("template");
    old.innerHTML = String(before || "");
    const anchors = Array.from(old.content.querySelectorAll("a"));
    const segments: LinkSegment[] = [];
    const labels = new Set<string>();
    anchors.forEach((anchor) => {
      const label = anchor.textContent || "";
      const href = anchor.getAttribute("href") || "";
      if (
        !label ||
        labels.has(label) ||
        /[\u0000-\u001f]/.test(href) ||
        !/^(?:https?:|mailto:|tel:|#|\/(?!\/))/i.test(href)
      ) {
        throw Error(
          "Ce passage contient un lien ambigu. Sélectionnez un passage plus court pour conserver ses destinations.",
        );
      }
      labels.add(label);
      const index = text.indexOf(label);
      if (index < 0 || text.indexOf(label, index + label.length) >= 0) {
        throw Error(
          "Conservez le libellé du lien « " + label + " » dans la proposition avant de l’appliquer.",
        );
      }
      if (segments.some((s) => index < s.end && index + label.length > s.start)) {
        throw Error("Les libellés des liens se recouvrent. Sélectionnez un passage plus court.");
      }
      const safe = document.createElement("a");
      safe.href = href;
      safe.textContent = label;
      if (anchor.title) safe.title = anchor.title;
      if (anchor.target === "_blank") {
        safe.target = "_blank";
        safe.rel = "noopener noreferrer";
      }
      segments.push({ start: index, end: index + label.length, node: safe });
    });
    segments.sort((a, b) => a.start - b.start);
    const out = document.createElement("div");
    let at = 0;
    segments.forEach((s) => {
      out.append(document.createTextNode(text.slice(at, s.start)), s.node);
      at = s.end;
    });
    out.append(document.createTextNode(text.slice(at)));
    return out.innerHTML.replace(/\n/g, "<br>");
  }

  function replaceRange(range: Range, text: string): void {
    const old = document.createElement("template");
    old.content.append(range.cloneContents());
    const html = htmlWithLinks(old.innerHTML, text);
    const fragment = range.createContextualFragment(html);
    range.deleteContents();
    range.insertNode(fragment);
  }

  function plain(html: string): string {
    const t = document.createElement("template");
    t.innerHTML = String(html || "");
    t.content.querySelectorAll("script,style").forEach((n) => {
      n.remove();
    });
    t.content.querySelectorAll("p,br,h1,h2,h3,h4,li,blockquote").forEach((n) => {
      n.append(document.createTextNode("\n"));
    });
    return (t.content.textContent || "").trim();
  }

  win.InkluraEditorialText = { htmlWithLinks, replaceRange, plain };
}
