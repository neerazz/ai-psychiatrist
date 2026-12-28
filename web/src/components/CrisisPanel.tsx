export function CrisisPanel({ tier }: { tier: number }) {
  if (tier < 3) return null;
  return (
    <section className="crisis-panel" role="alert" aria-live="assertive">
      <strong>Immediate support</strong>
      <p>
        For immediate danger, call local emergency services now. In the US or Canada, call/text <a href="tel:988">988</a> now. Move near a trusted
        person and tell them you need help staying safe.
      </p>
      <small>Mind Space cannot contact help or monitor your safety.</small>
    </section>
  );
}