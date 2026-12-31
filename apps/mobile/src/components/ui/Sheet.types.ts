import type { ReactNode } from "react";

export interface SheetProps {
  readonly title: string;
  readonly children: ReactNode;
  /** The sheet is gone, so another one can open. */
  readonly onClose: () => void;
  /** Starts closing. `onClose` follows after the animation. */
  readonly leaving?: boolean;
  /** Blocks the close button and the swipe, such as while a submit is in flight. */
  readonly dismissDisabled?: boolean;
  /** Opens at almost full height, for a form whose button would be out of sight at half. */
  readonly tall?: boolean;
}
