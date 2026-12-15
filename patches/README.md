# Dependency patches

## PDF processing

Public downloads set the title, and the publication worker reads and writes
PDF properties. On Node, pdf-lib 1.17.1 waits at least a millisecond for each
zero-delay timer during these operations. Use `setImmediate` to give other
requests a turn without the timer delay. Keep the timer where that API is
unavailable.

The writer counts entire groups of compressed objects at once. A group can
cross a batch boundary without landing on it, so yield at the crossing and
carry the remainder forward. This shortens the pauses other readers see
during a large download. Copy each stream into the output with a single
typed-array write.

Both the CommonJS and ES modules need the patch. When upgrading pdf-lib,
recheck the long-document yield in `tests/unit/pdf-properties.test.ts`,
the saved metadata and simultaneous downloads. Drop the changes as upstream
provides the same behaviour and performance.

## Citation.js export fixes

The BibTeX 0.9.0 patch keeps Unicode text, escapes TeX characters in literal
names, and includes abstracts, languages, keywords and translators through the
package's existing field converters. The RIS 0.9.0 patch preserves report
editors and translators and removes hard line wrapping that split words during
reimport. Both installed module builds are patched. Citation formatting and
export tests exercise the generated files and reimport their metadata.

## Next.js route handler compression

`next start` gzips pages but skipped every route handler: `sendResponse()`
copied single-value headers with `appendHeader()`, so `Content-Type` became an
array and the compression filter treated JSON as incompressible. The 16.3.5
patch backports [vercel/next.js#98044](https://github.com/vercel/next.js/pull/98044),
which sets single-value headers with `setHeader()`, in both the CommonJS and ESM
builds. Streamed responses still flush after every chunk. The smoke test
"gzips JSON from route handlers" fails if an upgrade drops the fix; remove the
patch once a Next release includes it.

## NextUI

These patches backport HeroUI v2 fixes to the locked NextUI packages. They keep
the current component styles and application wrappers. `npm ci` applies them
through the existing `patch-package` postinstall command.

| Packages | Upstream fix |
| --- | --- |
| Tooltip | [#4482](https://github.com/heroui-inc/heroui/pull/4482), released in `@heroui/tooltip@2.2.14`. Keep LazyMotion outside AnimatePresence and use stable animation keys. Includes that release's React 19 trigger-ref fix. |
| aria-utils, Popover, Tooltip, Modal, Select, Autocomplete, Dropdown, DatePicker, use-aria-modal-overlay, use-aria-multiselect, use-aria-button | [#5100](https://github.com/heroui-inc/heroui/pull/5100). Replace the global focus-scope count with the shared overlay stack and upstream pointer handling. The hook is the published `@heroui/use-aria-overlay@2.0.6` implementation, including [#5529](https://github.com/heroui-inc/heroui/pull/5529) and [#5624](https://github.com/heroui-inc/heroui/pull/5624). |
| Select | [#4849](https://github.com/heroui-inc/heroui/pull/4849), released in `@heroui/select@2.4.11`. Prevent page scrolling while the select is open. |
| Tabs, theme | [#5705](https://github.com/heroui-inc/heroui/pull/5705), [#5816](https://github.com/heroui-inc/heroui/pull/5816), and [#5846](https://github.com/heroui-inc/heroui/pull/5846). Replace the shared Framer Motion cursor with the upstream measured cursor, including resize handling. Theme changes are limited to cursor positioning, visibility and transitions. |

The shared overlay hook lives in the existing aria-utils package so all callers
use one stack. Its added dependencies already exist at the specified versions
in the lockfile. Both ESM and CommonJS entry points are patched, along with
their type declarations.

On touch screens, NextUI could start a ripple on pointer release before
WebKit sent the click, leaving a link on the same page. The React Aria
overrides give NextUI the press handler that waits for the click. Menus
need the matching focus and selection hooks to return focus on Escape.
The multiselect patch gives the menu trigger NextUI's toggle action so
a second press closes the list.

Most of these packages re-export the implementations the app ships with
React Aria Components. Updating `react-aria` also changes their behaviour.
Keeping the associated list, button and form packages together also
keeps the old copies of those hooks out of the browser bundle.

React Aria's `usePress` adds a layer to the document after the first
paint. On Statistics that made Chromium lay out the whole page again.
Its touch rule now ships in `src/styles/globals.css`. The React Aria
patch removes the code that installs the rule. When updating it,
check that `data-react-aria-pressable` and the touch action still match
upstream, including Safari's handling of a scroll during a press.

Statistics tables have no row selection. They used to render again on the
first press anywhere on the page to update a long-press hint they never
show. The grid now listens for input changes only when it can show that
hint. When updating React Aria, check this on a table with row actions
and replace selection as well as on Statistics.

React Aria handles spaces within a typed search during capture and
letters on keydown. NextUI's Select forwards only keydown to its button.
The multiselect patch runs the two handlers in order and skips keys
already consumed in capture. This lets readers choose an option by
typing without opening the list. The Accordion and Table patches use
`disallowTypeAhead` to keep typing from moving focus there.

NextUI's modal hook pins `@react-aria/overlays` to 3.24.0. Its `ariaHideOutside`
observer leaves newly opened `data-dialog-overlay` portals readable while the
dialog is open. Keeping them visible separately from React Aria's top layer
lets a click back in a parent popover close its nested menu. This matters for
the citation style picker in a screening result. The modal hook also ignores
clicks inside those portals while they fade out, so a second tap on a choice
cannot dismiss the whole dialog. NextUI has its own visibility observer for
modal popovers. Our popovers are non-modal. Check all three builds on
upgrade and remove the patch when the modal and popover share React Aria's
`keepVisible` support.

The existing Select disabled-button fix and FreeSoloPopover exit cleanup remain.
The old Popover accessibility-hiding workaround is superseded by upstream's
removal of the redundant effect.
Autocomplete keeps focus on the selected option as hierarchical filters expand,
and falls back to the first enabled option only when the active option is gone.
This retains first-match selection while searching. Tab picks the active
option only when the reader typed or moved to it with the arrow keys since the
list opened or since their last pick, so tabbing through a box leaves its value
alone instead of choosing the first option the list highlights when it opens,
and tabbing on from a pick doesn't pick it again. The regression check is
`tests/unit/autocomplete-focus.test.tsx`.
Non-virtualized lists also use their actual scroll container for keyboard focus,
so moving through long results scrolls the dropdown instead of the page.

Listbox brings the highlighted row into view in a virtualized list, one over 50
options. React Aria only scrolls to a row that is drawn, so End, PageDown and a
held value far down the list left the highlight out of sight, and Enter picked a
row nobody could see. A mouse hover doesn't scroll. Rows are placed with `top`
instead of a transform: inside a modal React Aria reads `offsetTop`, which was 0
for every row, so each arrow key scrolled the list back to its start.

`tests/e2e/admin.spec.ts` covers tooltip cleanup, nested selects, adjacent
popovers, dropdown-to-dialog transitions, Tabs inside dialogs, and touch input
under `overlay lifecycle`. These tests use the real admin components and mock
only their API data, following the existing admin browser fixtures.

Input takes `clearButtonLabel`, the clear button's accessible name. NextUI
writes `"clear input"` after the caller's props, and HeroUI 2.4.33 still does, so
the button was English on every page in every language. Callers pass the
site's translated "Clear search".
