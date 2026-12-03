/** Sent by the RSVP form once a guest has confirmed; the guestbook picks it up. */
export interface RsvpConfirmedDetail {
  name: string;
  attendance: "yes" | "no";
  side: "both" | "bride" | "groom";
}

const RSVP_CONFIRMED = "wedding:rsvp-confirmed";

export function announceRsvpConfirmed(detail: RsvpConfirmedDetail) {
  window.dispatchEvent(new CustomEvent<RsvpConfirmedDetail>(RSVP_CONFIRMED, { detail }));
}

export function onRsvpConfirmed(handler: (detail: RsvpConfirmedDetail) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<RsvpConfirmedDetail>).detail);
  window.addEventListener(RSVP_CONFIRMED, listener);
  return () => window.removeEventListener(RSVP_CONFIRMED, listener);
}
