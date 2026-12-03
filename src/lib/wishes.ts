export interface Wish {
  id: string;
  name: string;
  message: string;
  side: string;
  created_at: string;
}

interface RsvpNote {
  id: string;
  name: string;
  note: string | null;
  side: string;
  created_at: string;
}

/** "NGUYỄN  Hồng Long" -> "nguyen hong long", so one guest typed two ways still matches. */
const nameKey = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * All wishes, newest first: the guestbook plus the notes guests left in the RSVP form (it used to
 * have a note field). A guest who already wrote in the guestbook, or sent the form twice, is only
 * shown once. Used by both the invitation and /admin so they always match.
 */
export function mergeRsvpNotes(messages: Wish[], rsvps: RsvpNote[]): Wish[] {
  const seen = new Set(messages.map((m) => nameKey(m.name)));
  const extra: Wish[] = [];
  for (const { id, name, note, side, created_at } of rsvps) {
    const key = nameKey(name);
    if (!note?.trim() || seen.has(key)) continue;
    seen.add(key);
    extra.push({ id: `rsvp-${id}`, name, message: note, side, created_at });
  }
  return [...messages, ...extra].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
}
