import Button from "@/components/Button";

export const INSTAGRAM_HREF = "https://www.instagram.com/pokepatch.cards/";
export const INSTAGRAM_HANDLE = "@pokepatch.cards";
export const INSTAGRAM_LABEL = "Instagram";
export const INSTAGRAM_TEXT_CLASS =
  "text-ink/90 underline decoration-ink/30 underline-offset-4 transition hover:text-ink hover:decoration-ink/60";

export function InstagramIcon({ className }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
    </svg>
  );
}

export function InstagramLink({ className = "", children, ...props }) {
  return (
    <a
      href={INSTAGRAM_HREF}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      {...props}
    >
      {children}
    </a>
  );
}

/** Pill CTA that opens the Instagram profile — icon + label in the shared Button style. */
export function InstagramButton({
  variant = "secondary",
  className = "",
  children = "DM us on Instagram",
  ...props
}) {
  return (
    <Button
      href={INSTAGRAM_HREF}
      target="_blank"
      rel="noopener noreferrer"
      variant={variant}
      className={className}
      {...props}
    >
      <span className="inline-flex items-center justify-center gap-2">
        <InstagramIcon className="h-4 w-4 shrink-0" />
        <span>{children}</span>
      </span>
    </Button>
  );
}

export default function SocialLinks({ className = "" }) {
  return (
    <ul
      className={`flex flex-col items-center gap-1.5 text-sm sm:flex-row sm:flex-wrap sm:justify-center sm:gap-x-5 sm:gap-y-1 ${className}`}
    >
      <li>
        <InstagramLink className="inline-flex items-center gap-1.5 transition hover:text-ink [&_span:last-child]:hover:text-ink">
          <InstagramIcon className="h-3.5 w-3.5 shrink-0 text-ink/80" />
          <span className="text-ink/50">{INSTAGRAM_LABEL}: </span>
          <span className="text-ink/90">{INSTAGRAM_HANDLE}</span>
        </InstagramLink>
      </li>
    </ul>
  );
}
