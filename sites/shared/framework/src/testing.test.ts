// Example tests using the bext testing-library — also its own coverage.
import { describe, expect, test } from "bun:test";
import { signal, computed } from "./signals";
import { h } from "./signals/jsx";
import { render } from "./testing";

// Components in "use signals" compiled-output form (h() + thunked reactive reads).
function Counter(props: any): string {
  const count = signal(props.start ?? 0);
  return h(
    "button",
    { "data-testid": "inc", onClick: () => count.value++ },
    "Count: ",
    () => count.value,
  ) as string;
}

function Sum(): string {
  const a = signal(2);
  const b = signal(3);
  const total = computed(() => a.value + b.value);
  return h(
    "div",
    {},
    h("button", { "data-testid": "a", onClick: () => a.value++ }, "a+"),
    h("span", { "data-testid": "out" }, "total=", () => total.value),
  ) as string;
}

function Field(): string {
  const name = signal("");
  return h(
    "div",
    {},
    h("input", { "data-testid": "in", onInput: (e: any) => (name.value = e.target.value) }),
    h("span", { "data-testid": "echo" }, "hi ", () => name.value),
  ) as string;
}

describe("@bext-stack/framework/testing", () => {
  test("render + getByTestId + click updates reactive text", () => {
    const { text, getByTestId, click } = render(Counter, { start: 5 });
    expect(text()).toContain("Count: 5");
    click(getByTestId("inc"));
    expect(text()).toContain("Count: 6");
    click(getByTestId("inc"));
    expect(text()).toContain("Count: 7");
  });

  test("computed reacts through the dependency", () => {
    const { getByTestId, click } = render(Sum);
    expect((getByTestId("out").textContent ?? "")).toContain("total=5");
    click(getByTestId("a"));
    expect((getByTestId("out").textContent ?? "")).toContain("total=6");
  });

  test("type() drives an input handler", () => {
    const { getByTestId, type } = render(Field);
    type(getByTestId("in"), "ben");
    expect((getByTestId("echo").textContent ?? "")).toContain("hi ben");
  });

  test("getByText finds the deepest matching element", () => {
    const { getByText } = render(Counter, { start: 1 });
    const el = getByText(/Count: 1/);
    expect((el.textContent ?? "").trim()).toBe("Count: 1");
  });
});
