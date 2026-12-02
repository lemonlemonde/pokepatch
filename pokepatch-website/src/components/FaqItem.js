"use client";

import { useEffect, useState } from "react";
import { ExpandPanel, REVEAL_EASE } from "@/components/ExpandReveal";

function AnswerBody({ answer }) {
  const paragraphs = String(answer ?? "")
    .split(/\n\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  if (paragraphs.length <= 1) {
    return answer ? <div>{answer}</div> : null;
  }

  return (
    <div className="space-y-3">
      {paragraphs.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </div>
  );
}

function FaqAnswer({ items, answer }) {
  const hasItems = Boolean(items?.length);
  if (!answer && !hasItems) return null;

  return (
    <div className="space-y-4">
      {answer ? <AnswerBody answer={answer} /> : null}
      {hasItems ? (
        <dl className="space-y-3">
          {items.map((item) => (
            <div key={item.label} className="flex flex-col gap-0.5">
              <dt className="font-medium text-ink">{item.label}</dt>
              <dd>{item.text}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

export default function FaqItem({ id, question, answer, items, link }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!id) return undefined;

    function openIfHashMatches() {
      if (window.location.hash === `#${id}`) {
        setOpen(true);
      }
    }

    openIfHashMatches();
    window.addEventListener("hashchange", openIfHashMatches);
    return () => window.removeEventListener("hashchange", openIfHashMatches);
  }, [id]);

  return (
    <div id={id} className="scroll-mt-28 border-t border-ink/10">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex min-h-12 w-full cursor-pointer items-start justify-between gap-3 py-4 pr-1 text-left sm:items-baseline sm:gap-6 sm:py-5"
      >
        <span className="text-[15px] font-medium leading-snug text-ink/90 transition-colors hover:text-ink sm:text-base">
          {question}
        </span>
        <span
          aria-hidden="true"
          className={`mt-0.5 shrink-0 font-mono text-sm text-ink/40 transition-transform duration-300 ${REVEAL_EASE} ${
            open ? "rotate-45" : ""
          }`}
        >
          +
        </span>
      </button>
      <ExpandPanel
        open={open}
        innerClassName="max-w-2xl pb-6 text-sm leading-relaxed text-ink/60"
      >
        <FaqAnswer items={items} answer={answer} />
        {link?.href ? (
          <p className="mt-3">
            <a
              href={link.href}
              {...(link.href.startsWith("http")
                ? { target: "_blank", rel: "noopener noreferrer" }
                : {})}
              className="text-ink/90 underline decoration-ink/30 underline-offset-4 transition hover:text-ink hover:decoration-ink/60"
            >
              {link.label ?? link.href}
            </a>
          </p>
        ) : null}
      </ExpandPanel>
    </div>
  );
}
