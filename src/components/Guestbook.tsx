import { useState, useEffect, useRef } from "react";
import { Send, Heart } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useLanguage } from "@/context/LanguageContext";
import { wedding } from "@/config/wedding";
import { onRsvpConfirmed, type RsvpConfirmedDetail } from "@/lib/rsvp-event";
import { glideTo } from "@/lib/smooth-scroll";
import { cn } from "@/lib/utils";
import { Reveal } from "./Reveal";
import { SectionHeading } from "./SectionHeading";
import { ZaloButton } from "./ZaloButton";

type SideType = "bride" | "groom" | "both";

interface MessageItem {
  id: string;
  name: string;
  message: string;
  side: SideType | string;
  created_at: string;
}

const COOLDOWN_KEY = "wedding_guestbook_cooldown";
const COOLDOWN_SECONDS = 60;

// Let the RSVP form finish closing before scrolling (the sheet locks and restores the page
// position on iOS), but never wait longer than this.
const MAX_CLOSE_WAIT_MS = 900;
// Time for the phone keyboard to slide away after sending a wish.
const KEYBOARD_CLOSE_MS = 350;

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
 * Adds the wishes guests left in the RSVP form (it used to have a note field) to the guestbook.
 * A guest who already wrote in the guestbook, or sent the form twice, is only shown once.
 */
function mergeRsvpNotes(messages: MessageItem[], notes: MessageItem[]) {
  const seen = new Set(messages.map((m) => nameKey(m.name)));
  const extra = notes.filter((n) => {
    const key = nameKey(n.name);
    if (!n.message.trim() || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [...messages, ...extra].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
}

export function Guestbook() {
  const { lang } = useLanguage();
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [visibleCount, setVisibleCount] = useState(6);

  // Form states
  const [name, setName] = useState("");
  const [side, setSide] = useState<SideType>("both");
  const [message, setMessage] = useState("");
  const [honeypot, setHoneypot] = useState("");

  // Guest who has just confirmed attendance on this visit
  const [confirmedGuest, setConfirmedGuest] = useState<RsvpConfirmedDetail | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const thanks = useRef<HTMLDivElement>(null);

  // Wish this guest has just sent, to scroll to and highlight
  const [sentId, setSentId] = useState<string | null>(null);

  useEffect(() => {
    if (!sentId) return;
    const timer = window.setTimeout(
      () => glideTo(() => document.getElementById(`wish-${sentId}`), { block: "center" }),
      KEYBOARD_CLOSE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [sentId]);

  // After the RSVP form: fill in what the guest already told us and bring them here.
  useEffect(() => {
    let timer = 0;
    const unsubscribe = onRsvpConfirmed((detail) => {
      setConfirmedGuest(detail);
      setName(detail.name);
      setSide(detail.side);
      window.clearTimeout(timer);
      const closingSince = Date.now();
      const scrollOnceClosed = () => {
        const closing = document.querySelector('[role="dialog"]');
        if (closing && Date.now() - closingSince < MAX_CLOSE_WAIT_MS) {
          timer = window.setTimeout(scrollOnceClosed, 30);
          return;
        }
        thanks.current?.focus({ preventScroll: true });
        glideTo(() => content.current);
      };
      timer = window.setTimeout(scrollOnceClosed, 120);
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  // Fetch messages from Supabase
  useEffect(() => {
    async function fetchMessages() {
      try {
        const [guestbook, rsvps] = await Promise.all([
          supabase
            .from("guestbook_messages")
            .select("*")
            .order("created_at", { ascending: false }),
          supabase
            .from("rsvps")
            .select("id, name, note, side, created_at")
            .not("note", "is", null)
            .order("created_at", { ascending: false }),
        ]);

        if (guestbook.error) {
          console.error("Error fetching guestbook messages:", guestbook.error);
        }
        if (rsvps.error) {
          console.error("Error fetching RSVP notes:", rsvps.error);
        }
        const notes = (rsvps.data ?? []).map((r) => ({
          id: `rsvp-${r.id}`,
          name: r.name,
          message: r.note ?? "",
          side: r.side,
          created_at: r.created_at,
        }));
        setMessages(mergeRsvpNotes((guestbook.data ?? []) as MessageItem[], notes));
      } catch (err) {
        console.error("Error fetching guestbook:", err);
      } finally {
        setLoading(false);
      }
    }

    fetchMessages();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Honeypot check (bot detection)
    if (honeypot) {
      toast.error("Invalid submission");
      return;
    }

    const trimmedName = name.trim();
    const trimmedMsg = message.trim();

    if (!trimmedName || !trimmedMsg) {
      toast.error(
        lang === "vi"
          ? "Vui lòng nhập tên và lời chúc của bạn!"
          : "Please enter your name and heartfelt message!",
      );
      return;
    }

    // Cooldown check (60s)
    const lastSubmit = localStorage.getItem(COOLDOWN_KEY);
    if (lastSubmit) {
      const diff = Math.floor((Date.now() - parseInt(lastSubmit, 10)) / 1000);
      if (diff < COOLDOWN_SECONDS) {
        const remaining = COOLDOWN_SECONDS - diff;
        toast.error(
          lang === "vi"
            ? `Vui lòng đợi ${remaining}s trước khi gửi lời chúc tiếp theo.`
            : `Please wait ${remaining}s before sending another message.`,
        );
        return;
      }
    }

    setSubmitting(true);

    try {
      const newMsg = {
        name: trimmedName,
        message: trimmedMsg,
        side,
      };

      const { data, error } = await supabase
        .from("guestbook_messages")
        .insert([newMsg])
        .select()
        .single();

      if (error) {
        console.error("Supabase insert error:", error);
        toast.error(
          lang === "vi"
            ? "Không thể gửi lời chúc. Vui lòng thử lại sau ít phút!"
            : "Could not send message. Please try again later!",
        );
      } else {
        // Optimistic UI prepend
        const insertedItem: MessageItem = data
          ? (data as MessageItem)
          : {
              id: Date.now().toString(),
              name: trimmedName,
              message: trimmedMsg,
              side,
              created_at: new Date().toISOString(),
            };

        setMessages((prev) => [insertedItem, ...prev]);
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        setSentId(insertedItem.id);
        setName("");
        setMessage("");
        setSide("both");
        localStorage.setItem(COOLDOWN_KEY, Date.now().toString());

        toast.success(
          lang === "vi"
            ? "Cảm ơn bạn rất nhiều vì lời chúc ấm áp!"
            : "Thank you warmly for your sweet wishes!",
        );
      }
    } catch (err) {
      console.error("Failed to submit message:", err);
      toast.error(
        lang === "vi"
          ? "Đã có lỗi xảy ra khi gửi lời chúc."
          : "An error occurred while sending your message.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const sideLabel = (s: string) => {
    if (s === "bride") return lang === "vi" ? `Nhà gái (${wedding.couple.bride.shortName})` : "Bride's side";
    if (s === "groom") return lang === "vi" ? `Nhà trai (${wedding.couple.groom.shortName})` : "Groom's side";
    return lang === "vi" ? "Cả hai" : "Both";
  };

  return (
    <section id="guestbook" className="bg-cream px-6 py-20 sm:py-28 scroll-mt-16">
      <div ref={content} className="mx-auto max-w-4xl">
        <SectionHeading
          title={lang === "vi" ? "Sổ lưu bút chúc phúc" : "Words of Love"}
          desc={
            lang === "vi"
              ? "Gửi những lời chúc tốt đẹp và tình cảm yêu thương nhất đến cô dâu & chú rể."
              : "Send your warm blessings and best wishes to the bride and groom."
          }
        />

        {confirmedGuest && (
          <div ref={thanks} tabIndex={-1} className="mt-8 text-center outline-none">
            <p className="font-serif text-xl text-[#451020] sm:text-2xl">
              {lang === "vi"
                ? `Cảm ơn ${confirmedGuest.name} đã xác nhận!`
                : `Thank you for your reply, ${confirmedGuest.name}!`}
            </p>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              {confirmedGuest.attendance === "yes"
                ? lang === "vi"
                  ? "Bạn để lại vài lời chúc cho cô dâu & chú rể nhé."
                  : "Please leave a few words for the bride and groom."
                : lang === "vi"
                  ? "Rất tiếc vì bạn không thể đến. Bạn để lại vài lời chúc cho cô dâu & chú rể nhé."
                  : "We are sorry you cannot make it. Please leave a few words for the bride and groom."}
            </p>
          </div>
        )}

        {/* Guestbook Form */}
        <Reveal className="mt-12 rounded-xl border border-maroon/20 bg-cream-deep/70 p-6 sm:p-8 shadow-2xs">
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Honeypot field for bot protection */}
            <input
              type="text"
              name="honeypot"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              className="hidden"
              tabIndex={-1}
              autoComplete="off"
            />

            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label className="block text-xs uppercase tracking-[0.14em] text-walnut/70 font-medium">
                  {lang === "vi" ? "Tên của bạn *" : "Your Name *"}
                </label>
                <input
                  type="text"
                  maxLength={60}
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={lang === "vi" ? "Nhập tên hoặc biệt danh..." : "Your name..."}
                  className="mt-2 w-full rounded-md border border-[#2d081d]/20 bg-white/90 px-4 py-2.5 text-base sm:text-sm text-[#3d271d] placeholder:text-[#3d271d]/40 focus:border-[#451020] focus:outline-none focus:ring-1 focus:ring-[#451020]"
                />
              </div>

              <div>
                <label className="block text-xs uppercase tracking-[0.14em] text-[#3d271d]/75 font-display font-medium">
                  {lang === "vi" ? "Bạn là khách của *" : "You are a guest of *"}
                </label>
                <div className="mt-2 flex gap-2">
                  {(["both", "groom", "bride"] as SideType[]).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSide(val)}
                      className={cn(
                        "flex-1 rounded-md border py-2 text-xs font-medium transition-all duration-200 font-serif",
                        side === val
                          ? "border-[#451020] bg-[#451020] text-[#faf6f0] shadow-xs"
                          : "border-[#2d081d]/20 bg-white/80 text-[#3d271d]/80 hover:border-[#451020]/50 hover:text-[#451020]",
                      )}
                    >
                      {val === "both"
                        ? lang === "vi"
                          ? "Cả hai"
                          : "Both"
                        : val === "bride"
                          ? wedding.couple.bride.shortName
                          : wedding.couple.groom.shortName}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs uppercase tracking-[0.14em] text-[#3d271d]/75 font-display font-medium">
                  {lang === "vi" ? "Lời chúc *" : "Your Message *"}
                </label>
                <span className="text-[0.6875rem] text-[#3d271d]/60">
                  {message.length}/500
                </span>
              </div>
              <textarea
                rows={3}
                maxLength={500}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={
                  lang === "vi"
                    ? "Gửi lời chúc trăm năm hạnh phúc đến cặp đôi..."
                    : "Write your heartfelt wishes for the couple..."
                }
                className="mt-2 w-full resize-none rounded-md border border-[#2d081d]/20 bg-white/90 px-4 py-2.5 text-base sm:text-sm text-[#3d271d] placeholder:text-[#3d271d]/40 focus:border-[#451020] focus:outline-none focus:ring-1 focus:ring-[#451020]"
              />
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#451020] px-7 py-3 text-xs sm:text-sm font-semibold uppercase tracking-[0.14em] text-[#faf6f0] shadow-md transition-all hover:bg-[#5c1a2e] hover:shadow-lg disabled:opacity-60 hover:scale-[1.01] font-serif"
              >
                <Send className="size-4" />
                <span>
                  {submitting
                    ? lang === "vi"
                      ? "Đang gửi..."
                      : "Sending..."
                    : lang === "vi"
                      ? "Gửi lời chúc"
                      : "Send Wishes"}
                </span>
              </button>
            </div>
          </form>
        </Reveal>

        {confirmedGuest && (
          <div className="mt-6 space-y-3 rounded-xl border border-maroon/20 bg-cream-deep/70 p-5 text-center">
            <p className="text-sm text-ink-muted">
              {lang === "vi"
                ? "Bạn muốn báo thêm cho gia đình? Nhắn Zalo cho hai mẹ:"
                : "Anything to tell the families? Message the mothers on Zalo:"}
            </p>
            <div className="mx-auto grid max-w-lg grid-cols-1 gap-2 sm:grid-cols-2">
              <ZaloButton person="groomMother" className="w-full px-4 sm:py-2.5" />
              <ZaloButton person="brideMother" className="w-full px-4 sm:py-2.5" />
            </div>
          </div>
        )}

        {/* Message List */}
        {!loading && messages.length > 0 && (
          <div className="mt-14 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {messages.slice(0, visibleCount).map((item) => (
                <Reveal
                  key={item.id}
                  id={`wish-${item.id}`}
                  className={cn(
                    "flex flex-col justify-between rounded-lg border border-[#2d081d]/15 bg-white/90 p-5 shadow-xs transition-colors hover:border-[#451020]/35",
                    item.id === sentId && "wish-sent",
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="font-serif text-lg font-medium text-[#2d081d]">
                        {item.name}
                      </h4>
                      <span className="shrink-0 rounded-full bg-[#451020]/10 px-2.5 py-0.5 text-[0.6875rem] font-medium font-serif text-[#451020]">
                        {sideLabel(item.side)}
                      </span>
                    </div>
                    <p className="mt-2.5 text-xs sm:text-sm leading-relaxed text-[#3d271d]/85 whitespace-pre-line">
                      "{item.message}"
                    </p>
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t border-[#2d081d]/12 pt-3 text-[0.6875rem] text-[#3d271d]/60 font-serif">
                    <span>
                      {new Date(item.created_at).toLocaleDateString(
                        lang === "vi" ? "vi-VN" : "en-US",
                        {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        },
                      )}
                    </span>
                    <Heart className="size-3.5 text-[#451020]/70 fill-[#451020]/25" />
                  </div>
                </Reveal>
              ))}
            </div>

            {/* Load More Button */}
            {messages.length > visibleCount && (
              <div className="mt-8 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 6)}
                  className="inline-flex rounded-full border border-[#2d081d]/30 px-6 py-2.5 text-xs uppercase tracking-[0.14em] font-semibold text-[#2d081d] transition-colors hover:bg-[#451020] hover:text-[#faf6f0] hover:border-[#451020] font-serif"
                >
                  {lang === "vi" ? "Xem thêm lời chúc" : "Load more wishes"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
