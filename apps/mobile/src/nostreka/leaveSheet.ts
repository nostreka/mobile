import { createContext } from "react";

/** Closes the sheet a link sits in, since the page it opens comes up underneath. */
export const LeaveSheetContext = createContext<(() => void) | null>(null);
