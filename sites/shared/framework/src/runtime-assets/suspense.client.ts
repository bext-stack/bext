export {};

interface SuspenseWindow extends Window {
  __bextSuspense?: {
    swap: (id: string | number) => void;
  };
}

(window as unknown as SuspenseWindow).__bextSuspense = {
  swap(id: string | number): void {
    const placeholder = document.querySelector('bext-suspense[data-id="' + id + '"]');
    const template = document.querySelector('template[data-suspense-real="' + id + '"]') as HTMLTemplateElement | null;
    if (placeholder && template) {
      placeholder.replaceWith(template.content.cloneNode(true));
    }
  },
};
