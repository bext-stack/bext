export const PAGE_LIFECYCLE_ARGUMENTS =
  "window,globalThis,self,document,fetch,setTimeout,setInterval,clearTimeout,clearInterval,requestAnimationFrame,cancelAnimationFrame,MutationObserver,IntersectionObserver,location";

export const PAGE_LIFECYCLE_FALLBACK_ARGS =
  "window,window,window,document,fetch,setTimeout,setInterval,clearTimeout,clearInterval,window.requestAnimationFrame.bind(window),window.cancelAnimationFrame.bind(window),window.MutationObserver,window.IntersectionObserver,location";
