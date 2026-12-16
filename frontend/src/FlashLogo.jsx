const BRIGHT_GREEN = "#2eb82e";
const DARK_GREEN = "#0d4a1c";
const TAGLINE_GREEN = "#14532d";

function LogoIcon() {
  return (
    <>
      <line x1="30" y1="138" x2="138" y2="30" stroke={BRIGHT_GREEN} strokeWidth="46" strokeLinecap="round" />
      <line x1="84" y1="203" x2="140" y2="147" stroke={BRIGHT_GREEN} strokeWidth="42" strokeLinecap="round" />
      <circle cx="147" cy="272" r="30" fill={BRIGHT_GREEN} />
    </>
  );
}

export function FlashMark({ className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 190 330"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Flash Barreiros"
    >
      <LogoIcon />
    </svg>
  );
}

export function FlashLogo({ className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 750 330"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Flash Barreiros - Mais que internet"
    >
      <LogoIcon />
      <text
        x="222"
        y="170"
        fill={DARK_GREEN}
        fontFamily="Inter, Arial, sans-serif"
        fontSize="138"
        fontWeight="800"
        textLength="520"
        lengthAdjust="spacingAndGlyphs"
      >
        FLASH
      </text>
      <text
        x="222"
        y="262"
        fill={BRIGHT_GREEN}
        fontFamily="Inter, Arial, sans-serif"
        fontSize="88"
        fontWeight="700"
        textLength="524"
        lengthAdjust="spacingAndGlyphs"
      >
        BARREIROS
      </text>
      <text
        x="486"
        y="314"
        fill={TAGLINE_GREEN}
        fontFamily="Inter, Arial, sans-serif"
        fontSize="50"
        fontWeight="600"
        fontStyle="italic"
        textAnchor="middle"
        textLength="470"
        lengthAdjust="spacingAndGlyphs"
      >
        Mais que internet
      </text>
    </svg>
  );
}
