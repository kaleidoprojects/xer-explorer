// Names under the graph's nodes: how they wrap, and which of them are shown.
//
// A name is wider than the icon it belongs to, so in a crowded graph names land on top of each
// other and on top of neighbouring icons. Rather than let that happen, each name is drawn in the
// fullest form that touches nothing else: in full, cut to two lines, cut to one line, or not at
// all. As many items as possible are named first, then names are filled out where there is room.
// Zooming in makes room; hovering an item always gives its full name.

/** A name wraps at this many times its font size, whatever size it is drawn at. */
export const WRAP_EM = 8.4;
const LINE_HEIGHT = 1.25; // matches the graph stylesheet
const MEASURE_PX = 100;

let ctx: CanvasRenderingContext2D | null | undefined;
/** Width of a piece of text, in multiples of its font size. */
function widthEm(text: string): number {
  if (ctx === undefined) ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * 0.56; // no canvas: a fair average for Poppins
  ctx.font = `500 ${MEASURE_PX}px Poppins, system-ui, sans-serif`;
  return ctx.measureText(text).width / MEASURE_PX;
}

export interface WrappedName {
  /** The name with its line breaks put in, ready to draw. */
  text: string;
  /** Width of the longest line, in multiples of the font size. */
  widthEm: number;
  lines: number;
}

/** Break a name into lines no wider than WRAP_EM. Past `maxLines` it is cut short with an ellipsis. */
export function wrapName(name: string, maxLines = Infinity): WrappedName {
  const lines: string[] = [];
  for (const paragraph of name.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (line && widthEm(longer) > WRAP_EM) {
        lines.push(line);
        line = word;
      } else {
        line = longer;
      }
    }
    if (line) lines.push(line);
  }
  if (lines.length > maxLines) {
    // Fill the last line as far as it will go, cutting within a word if need be, but not
    // leaving a stub of one or two letters.
    let last = lines.slice(maxLines - 1).join(' ');
    while (last.length > 1 && widthEm(`${last}…`) > WRAP_EM) last = last.slice(0, -1);
    while (/\s+\S{1,2}$/.test(last)) last = last.replace(/\s+\S{1,2}$/, '');
    last = last.replace(/[\s,;:(–-]+$/, '');
    lines.length = maxLines;
    lines[maxLines - 1] = `${last}…`;
  }
  return { text: lines.join('\n'), widthEm: Math.max(0, ...lines.map(widthEm)), lines: lines.length };
}

/** Height of a wrapped name, in multiples of its font size. */
export const heightEm = (name: WrappedName) => name.lines * LINE_HEIGHT;

export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface NameCandidate {
  id: string;
  /** Higher is named first. */
  priority: number;
  icon: Box;
  /** The space the name takes in each of its forms, fullest first. */
  forms: Box[];
  /** The form showing now, or -1 if the name is hidden. A name in place stays unless it really collides. */
  current: number;
  /** An item the reader has picked out: give it its fullest name before making room for the others. */
  first: boolean;
}

const overlaps = (a: Box, b: Box, gap: number) => a.x1 < b.x2 + gap && b.x1 < a.x2 + gap && a.y1 < b.y2 + gap && b.y1 < a.y2 + gap;

/**
 * Choose a form for each name: the index into `forms`, with -1 meaning the name is not shown.
 * A name may touch neither another item's icon nor another name. Boxes are in screen pixels;
 * `gap` is the clear space kept between names; `fullest` is the fullest form allowed, except
 * that an item the reader has picked out may go fuller where that stays inside `canvas`.
 */
export function chooseNames(candidates: NameCandidate[], fullest = 0, canvas?: Box, gap = 3): Map<string, number> {
  const ordered = [...candidates].sort((a, b) => b.priority - a.priority);
  const placed = new Map<string, Box>();
  const chosen = new Map<string, number>(candidates.map((c) => [c.id, -1]));

  const fits = (c: NameCandidate, form: number) => {
    const box = c.forms[form];
    if (form < fullest && canvas && (box.x1 < canvas.x1 || box.y1 < canvas.y1 || box.x2 > canvas.x2 || box.y2 > canvas.y2)) return false;
    // A name already showing in this form is held to a looser test, so names do not flicker as the graph sways.
    const clear = form === c.current ? 1 : gap;
    for (const other of candidates) if (other.id !== c.id && overlaps(box, other.icon, 1)) return false;
    for (const [id, taken] of placed) if (id !== c.id && overlaps(box, taken, clear)) return false;
    return true;
  };
  const fill = (c: NameCandidate, from: number, upTo: number) => {
    for (let form = from; form < upTo; form++) {
      if (!fits(c, form)) continue;
      placed.set(c.id, c.forms[form]);
      chosen.set(c.id, form);
      return;
    }
  };

  // 1. The items the reader has picked out, as fully as they will go: in full if that fits, however far out the zoom.
  for (const c of ordered) if (c.first) fill(c, 0, c.forms.length);
  // 2. As many of the rest as possible, in the shortest form.
  for (const c of ordered) {
    const shortest = c.forms.length - 1;
    if (chosen.get(c.id) === -1 && shortest >= fullest && fits(c, shortest)) {
      placed.set(c.id, c.forms[shortest]);
      chosen.set(c.id, shortest);
    }
  }
  // 3. Where there is room, fuller names, the most important first.
  for (const c of ordered) {
    const now = chosen.get(c.id)!;
    if (now > fullest) fill(c, fullest, now);
  }
  return chosen;
}
