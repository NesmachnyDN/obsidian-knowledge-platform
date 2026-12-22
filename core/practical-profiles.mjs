import { MD_SCALE_DESCRIPTOR } from "./extraction-profile.mjs";
import { BATCHED_PDF_DESCRIPTOR } from "./evidence-locator.mjs";
import { DOCX_SCALE_DESCRIPTOR } from "./docx-scale-evidence.mjs";

export const V8_PROFILES = Object.freeze([
  MD_SCALE_DESCRIPTOR,
  BATCHED_PDF_DESCRIPTOR,
  DOCX_SCALE_DESCRIPTOR,
]);
export function descriptorForPath(path) {
  return V8_PROFILES.find(({ suffix }) => typeof path === "string" && path.endsWith(suffix));
}
