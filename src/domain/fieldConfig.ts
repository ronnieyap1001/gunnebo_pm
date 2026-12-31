/** The extra settings of a field definition (FieldConfig), in their stored form. */
import { CHARTER_SECTIONS, type FieldConfig } from "./types";

/** Only the settings that say something: blank units, `optional: false` and unknown headings are left out. */
export function cleanConfig(config: FieldConfig | null | undefined): FieldConfig {
  const out: FieldConfig = {};
  const unit = config?.unit?.trim();
  if (unit) out.unit = unit;
  if (config?.optional === true) out.optional = true;
  if (config?.charter && (CHARTER_SECTIONS as readonly string[]).includes(config.charter)) out.charter = config.charter;
  return out;
}
