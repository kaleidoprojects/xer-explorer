/** Kal's own icon (the favicon of Kal's web app), for the chat that Kal answers. */
export function KalIcon({ size = 18 }: { size?: number }) {
  return <img className="kal-icon" src="/brand/kal-icon.svg" alt="" width={size} height={size} aria-hidden="true" />;
}
