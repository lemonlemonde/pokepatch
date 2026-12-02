import SectionHeading from "@/components/SectionHeading";
import QuoteForm from "@/components/QuoteForm";
import {
  INSTAGRAM_HANDLE,
  INSTAGRAM_TEXT_CLASS,
  InstagramIcon,
  InstagramLink,
} from "@/components/SocialLinks";

export const metadata = {
  title: "Get Free Quote",
  description:
    "Send photos of your damaged trading cards and get a restoration quote within 1 day. Local Bay Area drop-off or nationwide mail-in. Choose queue speed and an optional PSA-ready Ultra Pro holder ($2 per card).",
};

export default function QuotePage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6 sm:py-12 md:py-16">
      <SectionHeading
        as="h1"
        note="Quote"
        subtitle="Send photos of your cards and tell us what you'd like fixed. We usually reply within 1 day. Queue speed and PSA-ready sleeve are chosen separately on each card."
      >
        Get a free quote
      </SectionHeading>

      <p className="-mt-4 mb-8 flex items-start gap-2 text-sm leading-relaxed text-ink/55 sm:-mt-5 sm:mb-10 md:-mt-7 md:mb-12">
        <InstagramIcon className="mt-1 h-3.5 w-3.5 shrink-0 text-ink/70" />
        <span>
          Rather ask a question first? DM{" "}
          <InstagramLink className={INSTAGRAM_TEXT_CLASS}>
            {INSTAGRAM_HANDLE}
          </InstagramLink>{" "}
          on Instagram.
        </span>
      </p>

      <QuoteForm />
    </div>
  );
}
