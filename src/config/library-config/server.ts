import "server-only";

import { cache } from "react";
import { loadLibraryConfig } from "./source";

// Use one configuration snapshot throughout a page render. A new request still
// checks the file, so a publication takes effect on the very next page.
export const getLibraryConfig = cache(loadLibraryConfig);
