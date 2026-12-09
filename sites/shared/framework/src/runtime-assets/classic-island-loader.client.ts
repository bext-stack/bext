export {};

const seen: Record<string, 1> = {};

function load(name: string | undefined): void {
  if (!name || seen[name]) return;
  seen[name] = 1;
  const s = document.createElement("script");
  s.src = "/islands/" + name + ".js";
  document.head.appendChild(s);
}

document.querySelectorAll("bext-island[data-component]").forEach((el) => {
  load((el as HTMLElement).dataset.component);
});
