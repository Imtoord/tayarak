/** What the branch adds to the shop's own name: null when it is the same name, and only «الفرع الرئيسي» when the label
 * starts with the shop's name. The apps keep the same rule (packages/tayarak_api/lib/counts.dart, branchNote). */
export function branchNote(shop: string, label: string): string | null {
  const name = shop.trim(), branch = label.trim();
  if (!branch || branch === name) return null;
  if (!name || !branch.startsWith(name)) return branch;
  const rest = branch.slice(name.length), note = rest.replace(/^\s*[-–—•|،,:]\s*/, '').trim();
  // «أبو علي» is a part of «أبو عليوة»: without a sign or a space between them it is another name.
  return !note ? null : note === rest ? branch : note;
}

/** The shop as people say it: its name, and its branch when that says something more. */
export const shopPlace = (branch: { label: string; vendor: { name: string } }, sign = ' • ') =>
  [branch.vendor.name.trim(), branchNote(branch.vendor.name, branch.label)].filter(Boolean).join(sign) || branch.label;
