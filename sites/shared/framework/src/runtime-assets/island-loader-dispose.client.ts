interface DisposableLoaderWindow extends Window {
  __bextDisposeIslandLoader?: () => void;
}

type ListenerRecord = [
  string,
  EventListenerOrEventListenerObject,
  boolean | AddEventListenerOptions | undefined,
];

export default function runDisposableIslandLoader(
  run: (listen: typeof document.addEventListener) => void,
): void {
  const win = window as unknown as DisposableLoaderWindow;
  if (win.__bextDisposeIslandLoader) win.__bextDisposeIslandLoader();
  const listeners: ListenerRecord[] = [];
  const listen = ((
    type: string,
    handler: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void => {
    document.addEventListener(type, handler, options);
    listeners.push([type, handler, options]);
  }) as typeof document.addEventListener;
  win.__bextDisposeIslandLoader = () => {
    listeners.forEach((l) => {
      document.removeEventListener(l[0], l[1], l[2]);
    });
    listeners.length = 0;
  };
  run(listen);
}
