import { useRef, type FocusEvent } from "react";

// why: a closing menu hands focus back to its trigger, which would open the trigger's tooltip and leave it up
export function useMenuTriggerTooltip() {
  const menuJustClosed = useRef(false);
  return {
    trigger: {
      onFocus: (event: FocusEvent) => {
        if (!menuJustClosed.current) return;
        menuJustClosed.current = false;
        event.preventDefault();
      },
    },
    content: {
      onCloseAutoFocus: () => {
        menuJustClosed.current = true;
      },
    },
  };
}
