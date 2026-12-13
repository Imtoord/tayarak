'use client';

/**
 * The four figures' glyphs, drawn rather than borrowed.
 *
 * Sheet 1 draws each figure with a coloured shape and a white object inside it: a purple tag, a green bag, an amber
 * clock and red money. An emoji set cannot match that, because the colour is part of the artwork and its artist chose
 * a tan label, a pink-and-green pair of bags, a red alarm clock and a green banknote. So these four are drawn here, in
 * the sheet's colours, sampled from Tarek's 4x crop of sheet 1 (13 Dec): purple #7859C1, green #3FA85E, amber
 * #F0A93F, red #D9302F. Emoji stay for things whose colour is the object's own: a burger, a parcel, a scooter.
 */
export type GlyphName = 'tag' | 'bag' | 'clock' | 'money';

const colours: Record<GlyphName, string> = { tag: '#7859C1', bag: '#3FA85E', clock: '#F0A93F', money: '#D9302F' };

/** The shape behind the object: a rounded square, or a circle for the clock face. */
function Tile({ name, colour }: { name: GlyphName; colour: string }) {
  return name === 'clock' ? <circle cx="20" cy="20" r="17" fill={colour} /> : <rect x="3" y="3" width="34" height="34" rx="11" fill={colour} />;
}

function Object_({ name, colour }: { name: GlyphName; colour: string }) {
  if (name === 'tag') return <>
    <path d="M21.6 9.4h7.9a2.9 2.9 0 0 1 2.9 2.9v7.9L19.3 33.3a2.5 2.5 0 0 1-3.5 0l-7-7a2.5 2.5 0 0 1 0-3.5L21.6 9.4Z" fill="#fff" />
    <circle cx="27.4" cy="14.9" r="2.3" fill={colour} />
  </>;
  // A shopping bag and nothing else: a wide body with a straight top and rounded bottom, and a handle arc standing on it.
  if (name === 'bag') return <>
    <path d="M11.4 21.5h17.2l2.1 8.2a4.4 4.4 0 0 1-4.3 4.8H13.6a4.4 4.4 0 0 1-4.3-4.8z" fill="#fff" />
    <path d="M14 21.5v-3.4a6 6 0 0 1 12 0v3.4" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
  </>;
  if (name === 'clock') return <>
    <circle cx="20" cy="20" r="11.6" fill="#fff" />
    <path d="M20 12.4v7.8l5.6 3.3" fill="none" stroke={colour} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
  </>;
  return <>
    <rect x="8.4" y="13" width="23.2" height="14" rx="3.2" fill="#fff" />
    <circle cx="20" cy="20" r="3.6" fill={colour} />
  </>;
}

export function FigureGlyph({ name, size = 44 }: { name: GlyphName; size?: number }) {
  const colour = colours[name];
  return <svg className="kpi-glyph" viewBox="0 0 40 40" width={size} height={size} aria-hidden="true" focusable="false">
    <Tile name={name} colour={colour} />
    <Object_ name={name} colour={colour} />
  </svg>;
}
