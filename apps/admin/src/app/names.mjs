const clean = value => String(value ?? '').trim();
/** Where a branch's own name repeats the shop's («سوبر ماركت الهدى - الفرع الرئيسي»), the shop is not said twice. */
export function placeName(shop, branch) {
  const [name, label] = [clean(shop), clean(branch)];
  if (!label || label === name) return name;
  return !name || label.startsWith(name) ? label : `${name} • ${label}`;
}
/** The same, where the service already joined them: «المخبز • المخبز» is said once. */
export function placeLine(text) {
  const [shop, ...branch] = clean(text).split(' • ');
  return placeName(shop, branch.join(' • '));
}
/** The branch alone, beside a place that already shows the shop's name; empty when it adds nothing. */
export function branchName(shop, branch) {
  const [name, label] = [clean(shop), clean(branch)];
  if (!name || !label.startsWith(name)) return label;
  return label.slice(name.length).replace(/^[\s\-–—•،,:]+/, '');
}
