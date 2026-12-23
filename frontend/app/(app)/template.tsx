/** Remounts on every navigation, so each page eases in. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-in h-full">{children}</div>;
}
