/**
 * The one door to the editor's own breakpoints (its gutter and its list, which the Studio
 * uses unchanged): everything the Studio reads of them comes through here, so that a
 * change to that list upstream shows in one file. Recorded in the fork's seam list.
 */
export { useBreakpoints } from "@/features/debugger/breakpoints/store";
