if (typeof window !== "undefined") {
  // why: must precede react-dom, else it listens for webkitAnimationEnd and fireEvent.animationEnd misses
  window.AnimationEvent ??=
    class extends Event {} as unknown as typeof AnimationEvent;
}
