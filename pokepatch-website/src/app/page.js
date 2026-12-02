import Button from "@/components/Button";
import Hero from "@/components/marketing/Hero";
import MarketingSectionHeading from "@/components/marketing/MarketingSectionHeading";
import ScrollReveal from "@/components/marketing/ScrollReveal";
import ServiceCard from "@/components/ServiceCard";
import ServiceModifiersCard from "@/components/ServiceModifiersCard";
import FaqItem from "@/components/FaqItem";
import FeaturedRestorations from "@/components/FeaturedRestorations";
import HomeStructuredData from "@/components/HomeStructuredData";
import QueueCount from "@/components/QueueCount";
import QueueSpeedGuide from "@/components/QueueSpeedGuide";
import {
  INSTAGRAM_HANDLE,
  INSTAGRAM_HREF,
  InstagramButton,
} from "@/components/SocialLinks";
import {
  marketingExtras,
  marketingHighValue,
  marketingServices,
  QUOTE_SERVICES,
  SERVICE_KEYS,
  WHITENING_FAQ_ID,
  WHITENING_FAQ_PARAGRAPHS,
  WHITENING_FAQ_QUESTION,
  servicePriceDisplay,
} from "@/lib/servicePricing";
import { queueSpeedFaqEntries } from "@/lib/queueSpeed";
import { psaReadyFaqEntry } from "@/lib/psaReady";

const steps = [
  {
    title: "Request a quote",
    text: "Send photos of your cards and tell us what you'd like fixed. No commitment yet.",
  },
  {
    title: "Get your quote",
    text: "We look over the photos and reply — usually within 1 day — with options and pricing.",
  },
  {
    title: "Send your cards",
    text: "Drop them off in North San Jose, or mail them in from anywhere in the US.",
  },
  {
    title: "Cards come home",
    text: "We restore them, share before-and-after photos, and return them the way they came.",
  },
];

const services = marketingServices();
const extras = marketingExtras();
const highValue = marketingHighValue();
const minorWhitening = QUOTE_SERVICES.find(
  (service) => service.key === SERVICE_KEYS.WHITENING
);
const majorWhitening = QUOTE_SERVICES.find(
  (service) => service.key === SERVICE_KEYS.WHITENING_MAJOR
);
const whiteningPricingSentence = `${minorWhitening.title} is ${servicePriceDisplay(
  minorWhitening
)} per card and ${majorWhitening.title} is ${servicePriceDisplay(
  majorWhitening
)} per card.`;

const faqs = [
  {
    question: "How do I send in my cards?",
    answer:
      "Request a quote with photos, then drop off in North San Jose or mail them in from anywhere in the US. We'll reply with options and next steps.",
  },
  {
    id: "contact",
    question: "How can I contact you?",
    answer: `DM us on Instagram at ${INSTAGRAM_HANDLE}. Ask anything before you request a quote, or check in on cards we're working on.`,
    link: { href: INSTAGRAM_HREF, label: `Message ${INSTAGRAM_HANDLE}` },
  },
  {
    question: "What kinds of cards do you restore?",
    answer:
      "Trading cards of all kinds — Pokémon, One Piece, Sports, Magic, Yugioh, and more. If you're unsure, send a photo through the quote form and we'll let you know!",
  },
  {
    question: "How soon can I get a quote?",
    answer: "We usually reply within 1 day.",
  },
  {
    question: "How long does restoration take?",
    answer:
      "The restoration work itself can take anywhere from a few hours to a month or more, depending on the damage, number of cards, and restoration type. That doesn't include time waiting in the queue before we start.",
  },
  ...queueSpeedFaqEntries(),
  psaReadyFaqEntry(),
  {
    id: WHITENING_FAQ_ID,
    question: WHITENING_FAQ_QUESTION,
    answer: [...WHITENING_FAQ_PARAGRAPHS, whiteningPricingSentence].join(
      "\n\n"
    ),
  },
  {
    question: "Is shipping covered?",
    answer:
      "Shipping is $12. Cards are carefully re-packaged: a hard top loader is included, or a PSA-ready Ultra Pro semi-rigid holder if you chose that $2 upgrade.",
  },
  {
    question: "Do you offer before-and-after photos?",
    answer:
      "Yes! We document every restoration and share before-and-after photos. Check out our Gallery page for examples.",
  },
  {
    question: "How are high-value fees calculated?",
    answer:
      "We set each card's market price from the average of the last 3 recently sold eBay listings for a raw near mint copy. Cards valued $200–$499 add a 4% high-value handling fee; cards $500 and up add 8%. Cards under $200 have no high-value fee.",
  },
];

export default function Home() {
  return (
    <div className="overflow-x-clip pb-12 sm:pb-16">
      <HomeStructuredData faqs={faqs} />
      <Hero />

      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <section className="marketing-section">
          <QueueCount />
        </section>

        <section className="marketing-section">
          <MarketingSectionHeading note="Gallery">
            Lately on the bench
          </MarketingSectionHeading>
          <ScrollReveal>
            <FeaturedRestorations />
          </ScrollReveal>
        </section>

        <section className="marketing-section">
          <MarketingSectionHeading note="Getting started">
            How it works
          </MarketingSectionHeading>
          <ol className="grid gap-12 sm:grid-cols-2 sm:gap-x-8 sm:gap-y-14 lg:grid-cols-4 lg:gap-10">
            {steps.map((step, index) => (
              <ScrollReveal
                key={step.title}
                as="li"
                variant="dramatic"
                className="border-l border-ink/15 pl-5 sm:pl-6"
              >
                <span
                  className="block font-mono text-4xl font-light leading-none tracking-tight text-ink/[0.14] sm:text-5xl"
                  aria-hidden="true"
                >
                  0{index + 1}
                </span>
                <h3 className="mt-5 text-base font-medium text-ink sm:mt-6">
                  {step.title}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-ink/60">
                  {step.text}
                </p>
              </ScrollReveal>
            ))}
          </ol>
        </section>

        <section className="marketing-section !py-6 sm:!py-8 md:!py-10">
          <ScrollReveal>
            <div className="flex flex-col items-center justify-between gap-5 border-y border-ink/10 py-8 sm:flex-row sm:py-10">
              <div className="max-w-xl text-center sm:text-left">
                <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink/40 sm:text-[11px]">
                  Start a quote
                </p>
                <p className="mt-2 text-lg font-medium tracking-tight text-ink sm:text-xl">
                  Ready to send your cards in?
                </p>
              </div>
              <Button
                href="/quote"
                className="w-full min-h-12 shrink-0 text-center font-mono text-xs uppercase tracking-[0.18em] sm:w-auto"
              >
                Get Free Quote
              </Button>
            </div>
          </ScrollReveal>
        </section>

        <section className="marketing-section">
          <MarketingSectionHeading note="Pricing">
            What we fix
          </MarketingSectionHeading>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 sm:auto-rows-fr">
            {services.map((service) => (
              <ScrollReveal key={service.title} className="h-full">
                <ServiceCard {...service} />
              </ScrollReveal>
            ))}
          </div>
          <ScrollReveal className="mt-4">
            <ServiceModifiersCard panels={[highValue]} />
          </ScrollReveal>
          <ScrollReveal className="mt-10 sm:mt-12" variant="dramatic">
            <div className="mb-4 flex items-center gap-4 sm:mb-5">
              <p className="shrink-0 font-mono text-[10px] uppercase tracking-[0.22em] text-ink/40 sm:text-[11px] sm:tracking-[0.28em]">
                Extras
              </p>
              <div className="h-px min-w-0 flex-1 bg-ink/10" aria-hidden="true" />
            </div>
            <ServiceModifiersCard panels={extras} />
          </ScrollReveal>
        </section>

        <section className="marketing-section">
          <MarketingSectionHeading note="Queue">
            Want it sooner?
          </MarketingSectionHeading>
          <ScrollReveal>
            <QueueSpeedGuide />
          </ScrollReveal>
        </section>

        <section id="faq" className="marketing-section scroll-mt-28">
          <MarketingSectionHeading note="FAQ">
            Good to know
          </MarketingSectionHeading>
          <div>
            {faqs.map((faq) => (
              <ScrollReveal key={faq.question}>
                <FaqItem {...faq} />
              </ScrollReveal>
            ))}
            <hr className="border-t border-ink/10" />
          </div>
        </section>

        <section className="marketing-section">
          <ScrollReveal variant="dramatic">
            <div className="rounded-lg border border-ink/10 px-5 py-12 text-center sm:px-10 sm:py-16 md:px-16 md:py-20">
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink/40 sm:text-[11px] sm:tracking-[0.3em]">
                Start a quote
              </p>
              <h2 className="mx-auto mt-5 max-w-2xl text-[1.85rem] font-medium leading-tight tracking-[-0.03em] text-ink sm:mt-6 sm:text-4xl md:text-5xl lg:text-6xl">
                Ready to revive your cards?
              </h2>
              <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-ink/60 md:text-base">
                Send a few photos — we&apos;ll get back to you within 1 day.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:mt-10 sm:flex-row">
                <Button
                  href="/quote"
                  className="w-full min-h-12 text-center font-mono text-xs uppercase tracking-[0.18em] sm:w-auto"
                >
                  Get Free Quote
                </Button>
                <InstagramButton className="w-full min-h-12 text-center font-mono text-xs uppercase tracking-[0.18em] sm:w-auto" />
              </div>
            </div>
          </ScrollReveal>
        </section>
      </div>
    </div>
  );
}
