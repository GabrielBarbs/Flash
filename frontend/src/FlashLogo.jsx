import logoUrl from "./assets/flash-barreiros.webp";
import whiteLogoUrl from "./assets/flash-barreiros-white.webp";

export function FlashMark({ className }) {
  return (
    <img
      className={className}
      src={logoUrl}
      alt="Flash Barreiros"
      role="img"
    />
  );
}

export function FlashLogo({ className }) {
  return (
    <img
      className={className}
      src={logoUrl}
      alt="Flash Barreiros - Mais que internet"
      role="img"
    />
  );
}


export function FlashLogoWhite({ className }) {
  return (
    <img
      className={className}
      src={whiteLogoUrl}
      alt="Flash Barreiros"
      role="img"
    />
  );
}
